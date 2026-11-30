import { describe, expect, test } from "bun:test";
import { buildChurnReport, buildOverdueReport, type OverdueRow } from "../src/lib/edith.server";

const row = (over: Partial<OverdueRow> & { due_date: string; amount: number }): OverdueRow => ({
  id: crypto.randomUUID(),
  installment_number: 1,
  description: null,
  client_id: "c1",
  clients: { name: "Cliente A", status: "ativo" },
  contracts: { contract_number: "CT-1" },
  ...over,
});

describe("buildOverdueReport", () => {
  const today = "2026-11-26";

  test("soma por cliente, ordena por valor e faixa de atraso", () => {
    const r = buildOverdueReport(
      [
        row({ due_date: "2026-11-20", amount: 1000 }), // 6 dias
        row({ due_date: "2026-10-01", amount: 500 }), // 56 dias
        row({ due_date: "2026-08-01", amount: 200, client_id: "c2", clients: { name: "Cliente B", status: "ativo" } }), // 117 dias
      ],
      today,
    );
    expect(r.totals).toEqual({ amount: 1700, installments: 3, clients: 2 });
    expect(r.clients[0]?.client_name).toBe("Cliente A");
    expect(r.clients[0]?.total_overdue).toBe(1500);
    expect(r.clients[0]?.max_days_overdue).toBe(56);
    expect(r.clients[0]?.oldest_due_date).toBe("2026-10-01");
    expect(r.aging["1-15"]).toEqual({ installments: 1, amount: 1000 });
    expect(r.aging["31-60"]).toEqual({ installments: 1, amount: 500 });
    expect(r.aging["61+"]).toEqual({ installments: 1, amount: 200 });
  });

  test("vencimento hoje não é atraso", () => {
    const r = buildOverdueReport([row({ due_date: today, amount: 900 })], today);
    expect(r.totals.installments).toBe(0);
  });

  test("filtros por cliente e dias mínimos", () => {
    const rows = [
      row({ due_date: "2026-11-20", amount: 100 }),
      row({ due_date: "2026-08-01", amount: 300 }),
      row({ due_date: "2026-08-01", amount: 50, client_id: "c2", clients: { name: "Cliente B", status: "ativo" } }),
    ];
    expect(buildOverdueReport(rows, today, { client_name: "cliente a" }).totals.amount).toBe(400);
    expect(buildOverdueReport(rows, today, { min_days_overdue: 30 }).totals.amount).toBe(350);
  });

  test("não arredonda errado com centavos", () => {
    const r = buildOverdueReport(
      [row({ due_date: "2026-11-01", amount: 0.1 }), row({ due_date: "2026-11-01", amount: 0.2 })],
      today,
    );
    expect(r.totals.amount).toBe(0.3);
  });
});

describe("buildChurnReport", () => {
  const today = "2026-11-26";
  const client = (over: Record<string, unknown>) => ({
    id: "x",
    name: "X",
    status: "ativo",
    risk_level: "low",
    health_score: 90,
    start_date: "2026-01-01",
    cancelled_at: null,
    notice_date: null,
    expected_exit_date: null,
    revenue_at_risk: null,
    churn_reasons: null,
    ...over,
  });

  test("separa churnado, aviso prévio, em risco e saudável", () => {
    const r = buildChurnReport(
      [
        client({ id: "a", name: "Saudável" }),
        client({ id: "b", name: "Perdido", status: "inativo", cancelled_at: "2026-07-01T00:00:00Z", churn_reasons: { name: "Preço" }, risk_level: "high" }),
        client({ id: "c", name: "Aviso", notice_date: "2026-11-10", expected_exit_date: "2026-12-10" }),
        client({ id: "d", name: "Risco", health_score: 40 }),
        client({ id: "e", name: "RiscoAlto", risk_level: "high", health_score: 90 }),
      ] as any,
      [
        { client_id: "a", monthly_value: 1000, mrr_months: 1, status: "active" },
        { client_id: "b", monthly_value: 2000, mrr_months: 1, status: "cancelled" },
        { client_id: "c", monthly_value: 500, mrr_months: 2, status: "active" },
        { client_id: "d", monthly_value: 300, mrr_months: 1, status: "active" },
      ],
      today,
    );
    expect(r.summary.clients_in_base).toBe(4);
    expect(r.summary.churned_clients).toBe(1);
    expect(r.summary.mrr_lost).toBe(2000);
    expect(r.summary.mrr_in_base).toBe(2300);
    expect(r.in_notice[0]?.days_until_exit).toBe(14);
    expect(r.in_notice[0]?.mrr).toBe(1000);
    expect(r.at_risk.map((c) => c.client_name)).toEqual(["Risco", "RiscoAlto"]);
    expect(r.churn_by_reason["Preço"]).toEqual({ clients: 1, mrr_lost: 2000 });
    expect(r.churned[0]?.tenure_months).toBeCloseTo(6, 0);
  });

  test("churn sem motivo cai em bucket explícito", () => {
    const r = buildChurnReport([client({ id: "b", status: "inativo" })] as any, [], today);
    expect(r.churn_by_reason["(sem motivo registrado)"]?.clients).toBe(1);
    expect(r.churned[0]?.tenure_months).toBeNull();
  });
});

describe("buildRealPerformanceReport (dados reais das planilhas)", () => {
  const { buildRealPerformanceReport } = require("../src/lib/edith.server");
  const accounts = [
    { id: "a1", account_name: "Loja Um", status: "active", clients: { name: "Cliente A" } },
    { id: "a2", account_name: "Loja Dois", status: "active", clients: { name: "Cliente A" } },
    { id: "a3", account_name: "Loja Três", status: "inactive", clients: { name: "Cliente B" } },
  ];
  // a1: 14 dias de 1 a 14/10; a2: 14 dias com vendas menores; a3: sem planilha.
  const rows = (id: string, valor: number) => {
    const out: any[] = [];
    for (let i = 1; i <= 14; i++) {
      const date = `2026-10-${String(i).padStart(2, "0")}`;
      out.push({ metric_date: date, basis: "paid", sales: valor, orders: 10, visitors: 100, cancelled_orders: 0 });
      out.push({ metric_date: date, basis: "placed", sales: valor * 1.2, orders: 12, visitors: 100, cancelled_orders: 2 });
    }
    return out;
  };
  const data = {
    daily: { a1: rows("a1", 1000), a2: rows("a2", 500) },
    summaries: {},
    adsPeriods: {},
  };

  test("é dado real, sem aviso de simulado, e diz que conta sem planilha não tem número", () => {
    const r = buildRealPerformanceReport(accounts, data, "summary", {});
    expect(r.data_is_test).toBe(false);
    expect(JSON.stringify(r)).not.toContain("simulado");
    expect(r.accounts_without_data).toEqual(["Loja Três"]);
    expect(r.summary.accounts_with_data).toBe(2);
    expect(r.data_notice).toContain("NUNCA invente");
  });

  test("totais batem com a soma das contas; pago é o principal", () => {
    const r = buildRealPerformanceReport(accounts, data, "by_account", { period: "7d" });
    const soma = r.accounts.reduce((s: number, a: any) => s + a.sales_paid, 0);
    expect(r.summary.sales_paid).toBe(soma);
    expect(r.summary.sales_paid).toBe(7 * 1000 + 7 * 500);
    expect(r.summary.gmv_total).toBe(r2(7 * 1200 + 7 * 600));
    expect(r.accounts[0].account_name).toBe("Loja Um"); // ordenado por vendas pagas
    expect(r.accounts[0].data_until).toBe("2026-10-14");
  });

  test("sem período anterior com dados: growth é null, não zero nem inventado", () => {
    const r = buildRealPerformanceReport(accounts, data, "by_account", { period: "30d" });
    expect(r.summary.growth).toBeNull();
    expect(r.accounts[0].growth).toBeNull();
    expect(r.accounts[0].ads).toBeNull();
  });

  test("clientes inativos ficam de fora por padrão e voltam com include_inactive", () => {
    const comInativo = [...accounts, { id: "a4", account_name: "Loja Quatro", status: "inactive", clients: { name: "Cliente C", status: "inativo" } }];
    const r = buildRealPerformanceReport(comInativo, data, "summary", {});
    expect(r.summary.accounts_selected).toBe(3);
    expect(r.accounts_without_data).not.toContain("Loja Quatro");
    const todos = buildRealPerformanceReport(comInativo, data, "summary", { include_inactive: true });
    expect(todos.summary.accounts_selected).toBe(4);
    expect(todos.accounts_without_data).toContain("Loja Quatro");
  });

  test("período à mão exige as duas datas", () => {
    const r = buildRealPerformanceReport(accounts, data, "by_account", { period: "custom", start_date: "2026-10-01", end_date: "2026-10-03" });
    expect(r.accounts[0].sales_paid).toBe(3000);
  });

  test("filtros e detalhe de uma conta só", () => {
    const r = buildRealPerformanceReport(accounts, data, "by_account", { client_name: "cliente a", account_name: "loja dois", include_detail: true, period: "7d" });
    expect(r.accounts.length).toBe(1);
    expect(r.accounts[0].detail.daily_paid.length).toBe(7);
  });

  test("detalhe de várias contas é recusado (resposta enorme)", () => {
    const r = buildRealPerformanceReport(accounts, data, "by_account", { include_detail: true });
    expect(r.accounts.every((a: any) => a.detail === undefined)).toBe(true);
    expect(r.detail_note).toContain("account_name");
    expect(JSON.stringify(r).length).toBeLessThan(8000);
  });
});

function r2(n: number) {
  return Math.round(n * 100) / 100;
}

describe("list_records", () => {
  const { buildListRecordsQuery, READABLE_TABLES } = require("../src/lib/edith.server");
  test("tabelas de segurança não estão na lista", () => {
    for (const t of ["login_attempts", "security_logs", "user_roles", "department_module_access"]) {
      expect(READABLE_TABLES).not.toContain(t);
    }
  });
  test("monta consulta só de igualdade, com limite", () => {
    expect(buildListRecordsQuery({ table: "tasks", filters: { stage: "done", title: "a&b" }, order_by: "created_at", descending: true, limit: 5 })).toBe(
      "/tasks?select=*&limit=5&order=created_at.desc&stage=eq.done&title=eq.a%26b",
    );
  });
  test("coluna maliciosa no filtro é recusada", () => {
    expect(() => buildListRecordsQuery({ table: "tasks", filters: { "id=eq.1&select": "x" } })).toThrow();
  });
  test("sem tabela não consulta nada", () => {
    expect(buildListRecordsQuery({})).toBeNull();
    expect(buildListRecordsQuery({ table: "tasks" })).toContain("limit=30");
  });
});

// ---------------------------------------------------------------------------
// create_client
// ---------------------------------------------------------------------------
import { buildCreateClientPlan } from "../src/lib/edith.server";

const lookups = {
  clients: [{ id: "c1", name: "Loja Existente" }],
  channels: [
    { id: "ch-ml", name: "Mercado Livre" },
    { id: "ch-sh", name: "Shopee" },
    { id: "ch-tt", name: "TikTok Shop" },
  ],
  squads: [{ id: "sq1", name: "Squad Alpha" }],
  profiles: [{ id: "p1", full_name: "Nicolly Souza" }],
};

describe("buildCreateClientPlan", () => {
  const base = { name: "Cliente Novo" } as any;

  test("cliente com o mesmo nome (sem acento/caixa) é duplicado e não cria nada", () => {
    const plan = buildCreateClientPlan({ name: "  loja existente " } as any, lookups, "2026-11-30");
    expect("duplicate" in plan).toBe(true);
  });

  test("nasce onboarding, sem contrato quando não há valor, com conta padrão", () => {
    const plan: any = buildCreateClientPlan(base, lookups, "2026-11-30");
    expect(plan.client.status).toBe("onboarding");
    expect(plan.client.start_date).toBe("2026-11-30");
    expect(plan.contract).toBeNull();
    expect(plan.accounts).toEqual([{ account_name: "Cliente Novo", channel_id: null }]);
  });

  test("apelidos de canal (ML, TikTok) viram o canal real e nomeiam a conta", () => {
    const plan: any = buildCreateClientPlan({ ...base, accounts: ["Shopee", "ML", "TikTok"] }, lookups, "2026-11-30");
    expect(plan.accounts.map((a: any) => a.channel_id)).toEqual(["ch-sh", "ch-ml", "ch-tt"]);
    expect(plan.accounts[1].account_name).toBe("Cliente Novo (Mercado Livre)");
  });

  test("canal desconhecido num objeto vira aviso e conta sem canal", () => {
    const plan: any = buildCreateClientPlan(
      { ...base, accounts: [{ account_name: "Loja X", channel: "Marketplace Inexistente" }] },
      lookups,
      "2026-11-30",
    );
    expect(plan.accounts[0].channel_id).toBeNull();
    expect(plan.warnings.length).toBe(1);
  });

  test("valor do contrato gera contrato recorrente de 12 meses e nenhum recebível", () => {
    const plan: any = buildCreateClientPlan({ ...base, contract_value: 3500, start_date: "2026-12-05" }, lookups, "2026-11-30");
    expect(plan.contract).toMatchObject({ type: "recurring", monthly_value: 3500, mrr_months: 12, start_date: "2026-12-05", renewal_date: "2027-12-05" });
    expect(Object.keys(plan)).not.toContain("receivables");
  });

  test("responsável que é squad vincula; que é pessoa vai para os comentários com aviso", () => {
    const squad: any = buildCreateClientPlan({ ...base, responsible_name: "squad alpha" }, lookups, "2026-11-30");
    expect(squad.squad_id).toBe("sq1");
    const pessoa: any = buildCreateClientPlan({ ...base, responsible_name: "Nicolly Souza" }, lookups, "2026-11-30");
    expect(pessoa.squad_id).toBeNull();
    expect(pessoa.client.extra_comments).toContain("Responsável: Nicolly Souza");
    expect(pessoa.warnings.length).toBe(1);
  });
});

import { createClientParamsSchema } from "../src/lib/edith.server";

describe("createClientParamsSchema (escopo fechado)", () => {
  test("recusa campos fora do escopo: health_score, status, vendas_feitas, recebíveis", () => {
    for (const extra of [{ health_score: 10 }, { status: "ativo" }, { vendas_feitas: true }, { receivables: [] }]) {
      expect(createClientParamsSchema.safeParse({ name: "X", ...extra }).success).toBe(false);
    }
  });
  test("exige nome e data real", () => {
    expect(createClientParamsSchema.safeParse({}).success).toBe(false);
    expect(createClientParamsSchema.safeParse({ name: "X", start_date: "2026-02-31" }).success).toBe(false);
    expect(createClientParamsSchema.safeParse({ name: "X", start_date: "2026-12-01", contract_value: 100 }).success).toBe(true);
  });
});
