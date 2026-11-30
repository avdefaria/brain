// Importação das planilhas da Shopee para o banco (roda só no servidor, com a service role).
// Fluxo: ler o arquivo -> achar a conta pelo nome da pasta -> conferir que a planilha é
// daquela loja -> gravar (substituindo o mesmo período, nunca somando) -> registrar o
// resultado em data_imports. Nada é adivinhado: na dúvida, recusa e explica.
import {
  ShopeeParseError,
  detectKindFromName,
  parseShopeeFile,
  type AdsParsed,
  type ParsedShopeeFile,
  type ShopStatsParsed,
} from "./shopee-parse";

export type ImportStatus = "ok" | "erro" | "ignorado";

export type ImportResult = {
  file_name: string;
  folder_name: string;
  status: ImportStatus;
  kind: "shop_stats" | "ads" | "desconhecido";
  message: string;
  account_name: string | null;
  period_start: string | null;
  period_end: string | null;
  rows: number;
  warnings: string[];
  // Erro passageiro (banco/rede): vale tentar de novo depois, sem arquivar o arquivo.
  transient?: boolean;
};

type AccountRow = {
  id: string;
  account_name: string | null;
  shopee_username: string | null;
  shopee_shop_id: string | null;
};
type ClientRow = { id: string; name: string; accounts: AccountRow[] };

export function normalizeFolderName(v: string): string {
  return v
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export type AccountResolution =
  | { ok: true; clientName: string; account: AccountRow }
  | { ok: false; message: string };

// Pura: acha a conta a partir do nome da pasta (= nome do cliente no Brain).
export function resolveAccountByFolder(folderName: string, clients: ClientRow[]): AccountResolution {
  const wanted = normalizeFolderName(folderName);
  if (!wanted) return { ok: false, message: "O arquivo não está dentro de uma pasta de cliente." };
  const matches = clients.filter((c) => normalizeFolderName(c.name) === wanted);
  if (matches.length === 0) {
    return {
      ok: false,
      message: `A pasta "${folderName}" não corresponde a nenhum cliente do Brain. O nome da pasta precisa ser igual ao do cliente.`,
    };
  }
  if (matches.length > 1) {
    return { ok: false, message: `Existe mais de um cliente chamado "${folderName}" no Brain; não sei qual usar.` };
  }
  const client = matches[0]!;
  if (client.accounts.length === 0) {
    return { ok: false, message: `O cliente "${client.name}" não tem nenhuma conta cadastrada.` };
  }
  if (client.accounts.length > 1) {
    const exact = client.accounts.filter((a) => normalizeFolderName(a.account_name ?? "") === wanted);
    if (exact.length === 1) return { ok: true, clientName: client.name, account: exact[0]! };
    return { ok: false, message: `O cliente "${client.name}" tem mais de uma conta; não sei em qual gravar.` };
  }
  return { ok: true, clientName: client.name, account: client.accounts[0]! };
}

export type ShopCheck =
  | { ok: true; bind: { shopee_username?: string; shopee_shop_id?: string } }
  | { ok: false; message: string };

// Pura: a planilha é mesmo da loja ligada a esta conta? Na primeira vez, grava o vínculo.
export function checkShopMatchesAccount(
  parsed: { username: string | null; shop_id?: string | null },
  account: Pick<AccountRow, "shopee_username" | "shopee_shop_id">,
  clientName: string,
): ShopCheck {
  const bind: { shopee_username?: string; shopee_shop_id?: string } = {};
  const user = parsed.username?.toLowerCase() ?? null;

  if (account.shopee_username) {
    if (!user) {
      return {
        ok: false,
        message: `Não consegui conferir de qual loja é este arquivo (esperava "${account.shopee_username}" no nome). Use o nome original baixado do Seller Center.`,
      };
    }
    if (user !== account.shopee_username.toLowerCase()) {
      return {
        ok: false,
        message: `Esta planilha é da loja "${user}", mas a pasta "${clientName}" está ligada à loja "${account.shopee_username}". Arquivo na pasta errada?`,
      };
    }
  } else if (user) {
    bind.shopee_username = user;
  }

  const shopId = parsed.shop_id ?? null;
  if (shopId) {
    if (account.shopee_shop_id) {
      if (account.shopee_shop_id !== shopId) {
        return {
          ok: false,
          message: `O ID da loja no arquivo (${shopId}) não é o da loja ligada a "${clientName}" (${account.shopee_shop_id}).`,
        };
      }
    } else bind.shopee_shop_id = shopId;
  }
  return { ok: true, bind };
}

// ---------------------------------------------------------------------------
// Acesso ao banco (PostgREST direto, como os outros endpoints do servidor)
// ---------------------------------------------------------------------------
type Db = { url: string; key: string };

async function rest(db: Db, path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${db.url}/rest/v1${path}`, {
    ...init,
    headers: { apikey: db.key, authorization: `Bearer ${db.key}`, "content-type": "application/json", ...(init?.headers ?? {}) },
  });
}

async function restOk(db: Db, path: string, init?: RequestInit): Promise<Response> {
  const res = await rest(db, path, init);
  if (!res.ok) {
    const body: any = await res.json().catch(() => null);
    throw new Error(body?.message ?? `Banco recusou (${res.status}) em ${path.split("?")[0]}`);
  }
  return res;
}

async function insertChunks(db: Db, table: string, rows: Record<string, unknown>[], query = "", prefer = "return=minimal") {
  for (let i = 0; i < rows.length; i += 500) {
    await restOk(db, `/${table}${query}`, {
      method: "POST",
      headers: { Prefer: prefer },
      body: JSON.stringify(rows.slice(i, i + 500)),
    });
  }
}

const notThisImport = (importId: string) => `or=(import_id.is.null,import_id.neq.${importId})`;

async function writeShopStats(db: Db, accountId: string, importId: string, p: ShopStatsParsed): Promise<number> {
  const merge = "return=minimal,resolution=merge-duplicates";
  const tag = { account_id: accountId, import_id: importId };

  await insertChunks(
    db,
    "shop_daily_metrics",
    p.daily.map((d) => ({ ...d, ...tag })),
    "?on_conflict=account_id,metric_date,basis",
    merge,
  );
  await insertChunks(
    db,
    "shop_period_summaries",
    p.summaries.map((s) => ({ ...s, ...tag, period_start: p.period_start, period_end: p.period_end })),
    "?on_conflict=account_id,period_start,period_end,basis",
    merge,
  );
  await insertChunks(
    db,
    "shop_product_metrics",
    p.products.map((x) => ({ ...x, ...tag, period_start: p.period_start, period_end: p.period_end })),
    "?on_conflict=account_id,period_start,period_end,basis,source,item_id",
    merge,
  );
  // Produtos que saíram do ranking desde a última importação do mesmo período.
  for (const basis of new Set(p.products.map((x) => x.basis))) {
    await restOk(
      db,
      `/shop_product_metrics?account_id=eq.${accountId}&period_start=eq.${p.period_start}&period_end=eq.${p.period_end}&basis=eq.${basis}&${notThisImport(importId)}`,
      { method: "DELETE" },
    );
  }
  return p.daily.length + p.summaries.length + p.products.length;
}

async function writeAds(db: Db, accountId: string, importId: string, p: AdsParsed): Promise<number> {
  await insertChunks(
    db,
    "shopee_ads_items",
    p.items.map((i) => ({ ...i, account_id: accountId, import_id: importId, period_start: p.period_start, period_end: p.period_end })),
  );
  // Só depois de gravar o novo é que apaga o do mesmo período: se algo falhar, o antigo continua.
  await restOk(
    db,
    `/shopee_ads_items?account_id=eq.${accountId}&period_start=eq.${p.period_start}&period_end=eq.${p.period_end}&${notThisImport(importId)}`,
    { method: "DELETE" },
  );
  return p.items.length;
}

async function overlapWarnings(db: Db, accountId: string, kind: string, start: string, end: string): Promise<string[]> {
  const res = await rest(
    db,
    `/data_imports?select=period_start,period_end&account_id=eq.${accountId}&kind=eq.${kind}&status=eq.ok&period_start=lte.${end}&period_end=gte.${start}`,
  );
  if (!res.ok) return [];
  const rows = (await res.json()) as { period_start: string; period_end: string }[];
  const others = rows.filter((r) => !(r.period_start === start && r.period_end === end));
  if (others.length === 0) return [];
  const list = others.map((r) => `${r.period_start.split("-").reverse().join("/")} a ${r.period_end.split("-").reverse().join("/")}`).join("; ");
  return [`Este período se sobrepõe a outro já importado (${list}). Confira para não contar duas vezes.`];
}

async function findOtherOwner(
  db: Db,
  accountId: string,
  username: string | null,
  shopId: string | null,
): Promise<{ by: string; clientName: string } | null> {
  const checks: { by: string; filter: string }[] = [];
  if (username) checks.push({ by: username, filter: `shopee_username=eq.${encodeURIComponent(username.toLowerCase())}` });
  if (shopId) checks.push({ by: `ID ${shopId}`, filter: `shopee_shop_id=eq.${encodeURIComponent(shopId)}` });
  for (const c of checks) {
    const res = await rest(db, `/accounts?select=id,clients(name)&${c.filter}&id=neq.${accountId}&limit=1`);
    if (!res.ok) continue;
    const rows = (await res.json()) as { id: string; clients: { name: string } | null }[];
    if (rows[0]) return { by: c.by, clientName: rows[0].clients?.name ?? "outro cliente" };
  }
  return null;
}

// ---------------------------------------------------------------------------

export async function importShopeeFile(args: {
  supabaseUrl: string;
  serviceRoleKey: string;
  folderName: string;
  fileName: string;
  bytes: Uint8Array;
}): Promise<ImportResult> {
  const db: Db = { url: args.supabaseUrl, key: args.serviceRoleKey };
  const base: ImportResult = {
    file_name: args.fileName,
    folder_name: args.folderName,
    status: "erro",
    kind: detectKindFromName(args.fileName) ?? "desconhecido",
    message: "",
    account_name: null,
    period_start: null,
    period_end: null,
    rows: 0,
    warnings: [],
  };

  const logImport = async (r: ImportResult, accountId: string | null, existingId?: string) => {
    const row = {
      account_id: accountId,
      kind: r.kind,
      file_name: r.file_name,
      folder_name: r.folder_name,
      period_start: r.period_start,
      period_end: r.period_end,
      status: r.status,
      message: [r.message, ...r.warnings].filter(Boolean).join(" | ") || null,
      rows_imported: r.rows,
    };
    try {
      if (existingId) {
        await restOk(db, `/data_imports?id=eq.${existingId}`, { method: "PATCH", body: JSON.stringify(row) });
        return existingId;
      }
      const res = await restOk(db, "/data_imports", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(row) });
      return ((await res.json()) as { id: string }[])[0]!.id;
    } catch (e) {
      console.error("[shopee-import] não consegui registrar em data_imports:", e);
      return existingId ?? "";
    }
  };
  const fail = async (message: string, accountId: string | null = null, transient = false): Promise<ImportResult> => {
    const r = { ...base, status: "erro" as const, message, ...(transient ? { transient: true } : {}) };
    await logImport(r, accountId);
    return r;
  };

  if (base.kind === "desconhecido") {
    return fail("Tipo de arquivo não reconhecido. Esperado: o Excel \"shop-stats\" ou o CSV de anúncios do Seller Center.");
  }

  let parsed: ParsedShopeeFile;
  try {
    parsed = parseShopeeFile(args.fileName, args.bytes);
  } catch (e) {
    if (e instanceof ShopeeParseError) return fail(e.message);
    console.error("[shopee-import] erro inesperado ao ler o arquivo:", e);
    return fail("Não consegui ler o arquivo.");
  }
  base.period_start = parsed.period_start;
  base.period_end = parsed.period_end;

  // Conta pela pasta.
  const cres = await rest(db, "/clients?select=id,name,accounts(id,account_name,shopee_username,shopee_shop_id)&limit=5000");
  if (!cres.ok) return fail("Não consegui consultar os clientes do Brain.", null, true);
  const resolved = resolveAccountByFolder(args.folderName, (await cres.json()) as ClientRow[]);
  if (!resolved.ok) return fail(resolved.message);
  const { account, clientName } = resolved;
  base.account_name = clientName;

  // A planilha é desta loja?
  const check = checkShopMatchesAccount(
    { username: parsed.username, shop_id: parsed.kind === "ads" ? parsed.shop_id : null },
    account,
    clientName,
  );
  if (!check.ok) return fail(check.message, account.id);

  // A mesma loja não pode estar em dois clientes: se este usuário/ID já pertence a outra
  // conta, o arquivo caiu na pasta errada (ou o vínculo antigo está errado — decisão humana).
  const owner = await findOtherOwner(db, account.id, parsed.username, parsed.kind === "ads" ? parsed.shop_id : null);
  if (owner) {
    return fail(
      `Esta loja (${owner.by}) já está ligada a "${owner.clientName}", não a "${clientName}". O arquivo foi para a pasta errada?`,
      account.id,
    );
  }

  const importId = await logImport({ ...base, status: "ok", message: "Processando…" }, account.id);
  try {
    if (Object.keys(check.bind).length > 0) {
      await restOk(db, `/accounts?id=eq.${account.id}`, { method: "PATCH", body: JSON.stringify(check.bind) });
      base.warnings.push(
        `Loja Shopee vinculada a "${clientName}": ${check.bind.shopee_username ?? account.shopee_username ?? ""}${check.bind.shopee_shop_id ? ` (ID ${check.bind.shopee_shop_id})` : ""}.`,
      );
    }
    base.warnings.push(...(await overlapWarnings(db, account.id, parsed.kind, parsed.period_start, parsed.period_end)));
    const rows =
      parsed.kind === "shop_stats"
        ? await writeShopStats(db, account.id, importId, parsed)
        : await writeAds(db, account.id, importId, parsed);
    const done: ImportResult = {
      ...base,
      status: "ok",
      rows,
      message:
        parsed.kind === "shop_stats"
          ? `${new Set(parsed.daily.map((d) => d.metric_date)).size} dias de vendas, ${parsed.products.length} linhas de produtos.`
          : `${parsed.items.length} anúncios.`,
    };
    await logImport(done, account.id, importId);
    return done;
  } catch (e) {
    console.error("[shopee-import] falha ao gravar:", e);
    const failed: ImportResult = { ...base, status: "erro", message: `Falha ao gravar no banco: ${(e as Error).message}`, transient: true };
    await logImport(failed, account.id, importId);
    return failed;
  }
}
