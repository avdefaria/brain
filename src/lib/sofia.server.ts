import { z } from "zod";
import { isRateLimited } from "./rate-limit.server";

// Endpoint dedicado pra Sofia (agente de suporte no WhatsApp, rodando numa VPS
// externa) criar tarefas no Brain. Não usa createServerFn/RPC do TanStack Start
// porque o id de função é interno e instável — uma integração externa precisa
// de uma URL e contrato estáveis. Autenticado com SOFIA_API_KEY (segredo só
// dela, nunca a service role key), que só dá acesso a "criar tarefa" — se
// vazar, o estrago fica limitado a isso.
export const SOFIA_CREATE_TASK_PATH = "/api/sofia/create-task";

const sofiaTaskSchema = z.object({
  client_name: z.string().trim().min(1, "client_name é obrigatório."),
  account_name: z.string().trim().min(1).nullable().optional(),
  sku_reference: z.string().trim().nullable().optional(),
  title: z.string().trim().min(1, "title é obrigatório.").max(200),
  description: z.string().trim().max(2000).nullable().optional(),
  // Opcional: se a Sofia não conseguir identificar o responsável, a tarefa
  // é criada mesmo assim (sem travar a solicitação do cliente) e os admins
  // são notificados dentro do Brain pra alguém assumir.
  assignee_name: z.string().trim().min(1).nullable().optional(),
  // Prazo opcional, só a data (AAAA-MM-DD). Gravado como meia-noite UTC,
  // igual ao seletor de data do Brain.
  deadline: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "deadline deve ser AAAA-MM-DD.")
    .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), "deadline inválido.")
    .nullable()
    .optional(),
});

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export async function handleSofiaCreateTask(request: Request): Promise<Response> {
  if (request.method !== "POST") {
    return json({ error: "Method not allowed." }, 405);
  }

  const expectedKey = process.env["SOFIA_API_KEY"];
  if (!expectedKey) {
    console.error("[sofia] SOFIA_API_KEY não configurada no ambiente.");
    return json({ error: "Integração não configurada." }, 500);
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token || !timingSafeEqual(token, expectedKey)) {
    return json({ error: "Não autorizado." }, 401);
  }

  // Defesa em profundidade: mesmo com a chave certa, limita o dano caso ela
  // vaze um dia — não é pra tráfego legítimo nunca chegar perto disso.
  if (isRateLimited("sofia", 60, 60_000)) {
    return json({ error: "Muitas requisições. Tente novamente em instantes." }, 429);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return json({ error: "JSON inválido." }, 400);
  }

  const parsed = sofiaTaskSchema.safeParse(rawBody);
  if (!parsed.success) {
    return json({ error: "Dados inválidos.", details: parsed.error.flatten() }, 400);
  }

  const supabaseUrl = process.env["SUPABASE_URL"];
  const serviceRoleKey = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("[sofia] SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY não configuradas no ambiente.");
    return json({ error: "Integração não configurada." }, 500);
  }

  // Chamada direta via fetch, não supabase-js: o cliente supabase-js (mesmo
  // com a service role key correta, confirmado byte a byte) devolvia
  // "permission denied for function" nessa chamada específica em produção —
  // causa não identificada no wrapper de fetch do client.server.ts. fetch
  // puro com só o header apikey foi testado manualmente contra o projeto
  // real e funciona de forma consistente, então contorna o problema.
  let rpcResponse: Response;
  try {
    rpcResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/create_sofia_task`, {
      method: "POST",
      headers: {
        apikey: serviceRoleKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        p_client_name: parsed.data.client_name,
        p_account_name: parsed.data.account_name ?? null,
        p_sku_reference: parsed.data.sku_reference ?? null,
        p_title: parsed.data.title,
        p_description: parsed.data.description ?? null,
        p_assignee_name: parsed.data.assignee_name ?? null,
        p_deadline: parsed.data.deadline ?? null,
      }),
    });
  } catch (err) {
    console.error("[sofia] Falha de rede ao chamar o Supabase:", err);
    return json({ error: "Erro ao conectar ao banco." }, 502);
  }

  if (!rpcResponse.ok) {
    const errBody: unknown = await rpcResponse.json().catch(() => null);
    const message =
      (errBody as { message?: string } | null)?.message ?? "Erro ao criar tarefa.";
    // Erros de negócio (cliente/responsável não encontrado) — não é falha do
    // servidor, é a Sofia precisando confirmar melhor com o cliente.
    return json({ error: message }, 422);
  }

  const taskId = await rpcResponse.json();
  return json({ task_id: taskId }, 200);
}


// ---------------------------------------------------------------------------
// Consulta (somente leitura) de tarefas, pra Sofia conferir o que já tratou
// antes de confirmar qualquer coisa. Mesma SOFIA_API_KEY (só dá "criar" e
// "consultar tarefa"). O escopo por grupo é aplicado pelo plugin da Sofia
// (manda task_ids só do grupo de origem); aqui o filtro é genérico.
// ---------------------------------------------------------------------------
export const SOFIA_LOOKUP_TASKS_PATH = "/api/sofia/lookup-tasks";

const sofiaLookupSchema = z.object({
  task_id: z.string().uuid().optional(),
  task_ids: z.array(z.string().uuid()).max(200).optional(),
  sku: z.string().trim().min(1).max(100).optional(),
  client_name: z.string().trim().min(1).max(200).optional(),
  query: z.string().trim().min(1).max(100).optional(),
  limit: z.number().int().min(1).max(25).optional(),
});

// Valores vão pra query do PostgREST: tira os caracteres que mudariam o filtro.
function pgValue(v: string): string {
  return v.replace(/[*,()%\\"&#+]/g, "").trim();
}

export async function handleSofiaLookupTasks(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const expectedKey = process.env["SOFIA_API_KEY"];
  if (!expectedKey) {
    console.error("[sofia] SOFIA_API_KEY não configurada no ambiente.");
    return json({ error: "Integração não configurada." }, 500);
  }
  const authHeader = request.headers.get("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token || !timingSafeEqual(token, expectedKey)) {
    return json({ error: "Não autorizado." }, 401);
  }
  if (isRateLimited("sofia", 60, 60_000)) {
    return json({ error: "Muitas requisições. Tente novamente em instantes." }, 429);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return json({ error: "JSON inválido." }, 400);
  }
  const parsed = sofiaLookupSchema.safeParse(rawBody);
  if (!parsed.success) {
    return json({ error: "Dados inválidos.", details: parsed.error.flatten() }, 400);
  }
  const p = parsed.data;
  if (!p.task_id && !p.task_ids && !p.sku && !p.client_name && !p.query) {
    return json({ error: "Informe ao menos um filtro: task_id, sku, client_name ou query." }, 400);
  }
  if (p.task_ids && p.task_ids.length === 0) {
    return json({ tasks: [] }, 200);
  }

  const supabaseUrl = process.env["SUPABASE_URL"];
  const serviceRoleKey = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("[sofia] SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY não configuradas no ambiente.");
    return json({ error: "Integração não configurada." }, 500);
  }

  const filters: string[] = [];
  let clientsEmbed = "clients(name)";
  if (p.task_id) filters.push(`id=eq.${p.task_id}`);
  if (p.task_ids) filters.push(`id=in.(${p.task_ids.join(",")})`);
  if (p.sku) filters.push(`sku_reference=ilike.*${encodeURIComponent(pgValue(p.sku))}*`);
  if (p.client_name) {
    clientsEmbed = "clients!inner(name)";
    filters.push(`clients.name=ilike.${encodeURIComponent(pgValue(p.client_name))}`);
  }
  if (p.query) {
    const q = encodeURIComponent(pgValue(p.query));
    filters.push(`or=(sku_reference.ilike.*${q}*,title.ilike.*${q}*,description.ilike.*${q}*)`);
  }
  const select =
    `id,title,description,stage,priority,deadline,sku_reference,created_at,${clientsEmbed},accounts(account_name),task_assignees(profiles(full_name))`;
  const path = `/tasks?select=${select}&${filters.join("&")}&order=created_at.desc&limit=${p.limit ?? 10}`;

  let res: Response;
  try {
    res = await fetch(`${supabaseUrl}/rest/v1${path}`, {
      headers: { apikey: serviceRoleKey, "content-type": "application/json" },
    });
  } catch (err) {
    console.error("[sofia] Falha de rede ao consultar o Supabase:", err);
    return json({ error: "Erro ao conectar ao banco." }, 502);
  }
  if (!res.ok) {
    console.error("[sofia] lookup-tasks falhou:", res.status, await res.text().catch(() => ""));
    return json({ error: "Erro ao consultar tarefas." }, 502);
  }
  const rows: any[] = await res.json();
  const tasks = rows.map((t) => ({
    id: t.id,
    title: t.title,
    description: typeof t.description === "string" ? t.description.slice(0, 500) : null,
    stage: t.stage,
    priority: t.priority,
    deadline: t.deadline,
    sku_reference: t.sku_reference,
    created_at: t.created_at,
    client_name: t.clients?.name ?? null,
    account_name: t.accounts?.account_name ?? null,
    assignee_names: Array.isArray(t.task_assignees)
      ? t.task_assignees.map((a: any) => a.profiles?.full_name).filter(Boolean)
      : [],
  }));
  return json({ tasks }, 200);
}
