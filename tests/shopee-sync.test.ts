import { describe, expect, test } from "bun:test";
import { runSync, type SyncDeps } from "../src/lib/shopee-sync.server";
import type { ImportResult } from "../src/lib/shopee-import.server";

const result = (over: Partial<ImportResult>): ImportResult => ({
  file_name: "a.xlsx", folder_name: "LOJA", status: "ok", kind: "shop_stats", message: "ok",
  account_name: "LOJA", period_start: "2026-10-01", period_end: "2026-10-31", rows: 10, warnings: [], ...over,
});

function fakes(opts: {
  files: { id: string; name: string; folder: string }[];
  importer: (name: string) => ImportResult | Promise<ImportResult>;
  moveFails?: boolean;
  getFails?: string;
}) {
  const calls: { action: string; params?: Record<string, string> }[] = [];
  const deps: SyncDeps = {
    async callScript(action, params) {
      calls.push({ action, ...(params ? { params } : {}) });
      if (action === "list") return { files: opts.files };
      if (action === "get") {
        if (opts.getFails && params?.id === opts.getFails) throw new Error("Drive fora do ar");
        return { name: "x", base64: Buffer.from("conteudo").toString("base64") };
      }
      if (opts.moveFails) throw new Error("sem permissão");
      return { ok: true };
    },
    async importFile({ fileName }) {
      return opts.importer(fileName);
    },
  };
  return { deps, calls };
}

describe("runSync (botão Atualizar)", () => {
  test("importa, arquiva os que deram certo em 'processados' e os recusados em 'erros'", async () => {
    const { deps, calls } = fakes({
      files: [
        { id: "1", name: "bom.xlsx", folder: "VEMVEM" },
        { id: "2", name: "ruim.csv", folder: "VEMVEM" },
      ],
      importer: (n) => (n === "bom.xlsx" ? result({}) : result({ status: "erro", message: "pasta errada" })),
    });
    const r = await runSync(deps);
    expect(r).toMatchObject({ found: 2, ok: 1, errors: 1, pending: 0 });
    const moves = calls.filter((c) => c.action === "move").map((c) => `${c.params!.id}->${c.params!.to}`);
    expect(moves).toEqual(["1->processados", "2->erros"]);
  });

  test("sem arquivos novos: nada a fazer", async () => {
    const { deps, calls } = fakes({ files: [], importer: () => result({}) });
    const r = await runSync(deps);
    expect(r).toMatchObject({ found: 0, ok: 0, errors: 0 });
    expect(calls.map((c) => c.action)).toEqual(["list"]);
  });

  test("erro passageiro do banco não arquiva: o arquivo fica para a próxima vez", async () => {
    const { deps, calls } = fakes({
      files: [{ id: "1", name: "a.xlsx", folder: "VEMVEM" }],
      importer: () => result({ status: "erro", message: "Falha ao gravar no banco", transient: true }),
    });
    const r = await runSync(deps);
    expect(r).toMatchObject({ ok: 0, errors: 0, pending: 1 });
    expect(calls.some((c) => c.action === "move")).toBe(false);
  });

  test("falha ao baixar um arquivo não derruba os outros", async () => {
    const { deps } = fakes({
      files: [
        { id: "1", name: "a.xlsx", folder: "A" },
        { id: "2", name: "b.xlsx", folder: "B" },
      ],
      getFails: "1",
      importer: () => result({}),
    });
    const r = await runSync(deps);
    expect(r).toMatchObject({ found: 2, ok: 1, pending: 1 });
    expect(r.results[0]!.message).toContain("Drive fora do ar");
  });

  test("não conseguir mover vira aviso (o dado já foi gravado e reimportar não duplica)", async () => {
    const { deps } = fakes({ files: [{ id: "1", name: "a.xlsx", folder: "A" }], importer: () => result({}), moveFails: true });
    const r = await runSync(deps);
    expect(r.ok).toBe(1);
    expect(r.warnings[0]).toContain("não consegui movê-lo");
  });

  test("resposta estranha do Drive é recusada com erro claro", async () => {
    const deps: SyncDeps = { callScript: async () => ({ algo: 1 }), importFile: async () => result({}) };
    await expect(runSync(deps)).rejects.toThrow(/inesperado/);
  });
});
