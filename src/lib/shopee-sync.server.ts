// Sincronização das planilhas da Shopee que estão no Google Drive.
// O Brain NÃO tem acesso ao Drive: quem tem é um script do Google (Apps Script) que roda
// na conta do Alan e responde a quatro pedidos simples, sempre com uma senha:
//   list -> arquivos novos nas pastas de cliente (fora das subpastas processados/erros)
//   get  -> o conteúdo de um arquivo (base64)
//   move -> manda o arquivo para a subpasta "processados" ou "erros" do cliente
// Aqui só orquestramos: pedir a lista, baixar, importar e arquivar. A importação em si
// (conferir a loja, gravar sem somar) é a de shopee-import.server.ts.
import { importShopeeFile, type ImportResult } from "./shopee-import.server";

export type DriveFile = { id: string; name: string; folder: string };

export type SyncDeps = {
  callScript: (action: "list" | "get" | "move", params?: Record<string, string>) => Promise<any>;
  importFile: (a: { folderName: string; fileName: string; bytes: Uint8Array }) => Promise<ImportResult>;
};

export type SyncSummary = {
  found: number;
  ok: number;
  errors: number;
  pending: number; // erro passageiro: o arquivo continua na pasta para a próxima tentativa
  results: ImportResult[];
  warnings: string[];
};

function base64ToBytes(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, "base64"));
}

const failResult = (f: DriveFile, message: string, transient = false): ImportResult => ({
  file_name: f.name,
  folder_name: f.folder,
  status: "erro",
  kind: "desconhecido",
  message,
  account_name: null,
  period_start: null,
  period_end: null,
  rows: 0,
  warnings: [],
  transient,
});

export async function runSync(deps: SyncDeps): Promise<SyncSummary> {
  const list = await deps.callScript("list");
  if (!list || !Array.isArray(list.files)) throw new Error("O Google Drive respondeu algo inesperado.");
  const files = list.files as DriveFile[];

  const results: ImportResult[] = [];
  const warnings: string[] = [];
  for (const f of files) {
    let result: ImportResult;
    try {
      const got = await deps.callScript("get", { id: f.id });
      if (!got || typeof got.base64 !== "string") throw new Error("não consegui baixar o arquivo do Drive");
      result = await deps.importFile({ folderName: f.folder, fileName: f.name, bytes: base64ToBytes(got.base64) });
    } catch (e) {
      // Falha de rede/Drive: o arquivo fica onde está e entra na próxima atualização.
      results.push(failResult(f, `Não consegui processar agora: ${(e as Error).message}`, true));
      continue;
    }
    results.push(result);

    // Erro passageiro (ex.: banco fora do ar) não arquiva: senão o arquivo "sumiria" da fila.
    if (result.status === "erro" && result.transient) continue;
    try {
      await deps.callScript("move", { id: f.id, to: result.status === "ok" ? "processados" : "erros" });
    } catch (e) {
      warnings.push(`"${f.name}" foi lido, mas não consegui movê-lo no Drive (${(e as Error).message}). Ele pode ser lido de novo; isso não duplica dados.`);
    }
  }

  return {
    found: files.length,
    ok: results.filter((r) => r.status === "ok").length,
    errors: results.filter((r) => r.status === "erro" && !r.transient).length,
    pending: results.filter((r) => r.status === "erro" && r.transient).length,
    results,
    warnings,
  };
}

// Dependências reais: chama o Apps Script publicado e importa no banco de produção.
export function realDeps(env: {
  scriptUrl: string;
  scriptKey: string;
  supabaseUrl: string;
  serviceRoleKey: string;
}): SyncDeps {
  return {
    async callScript(action, params = {}) {
      const url = new URL(env.scriptUrl);
      url.searchParams.set("action", action);
      url.searchParams.set("key", env.scriptKey);
      for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
      const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(120_000) });
      const text = await res.text();
      let body: any;
      try {
        body = JSON.parse(text);
      } catch {
        throw new Error("o script do Google não respondeu como esperado (confira a publicação e o acesso)");
      }
      if (!res.ok || body?.error) throw new Error(body?.error ?? `o script do Google respondeu ${res.status}`);
      return body;
    },
    importFile: (a) =>
      importShopeeFile({ supabaseUrl: env.supabaseUrl, serviceRoleKey: env.serviceRoleKey, ...a }),
  };
}
