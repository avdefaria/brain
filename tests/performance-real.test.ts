import { describe, expect, test } from "bun:test";
import {
  addDays,
  buildDailyPoints,
  computePerformance,
  diffDays,
  latestDate,
  resolveRange,
  type DailyIn,
} from "../src/lib/performance-real";

// 60 dias de 2026-09-02 a 2026-10-31: pago = 100/dia em setembro e 200/dia em outubro.
function series(): DailyIn[] {
  const rows: DailyIn[] = [];
  for (let d = "2026-09-02"; d <= "2026-10-31"; d = addDays(d, 1)) {
    const v = d >= "2026-10-01" ? 200 : 100;
    rows.push({ metric_date: d, basis: "paid", sales: v, orders: 10, visitors: 100, cancelled_orders: 0 });
    rows.push({ metric_date: d, basis: "placed", sales: v * 1.1, orders: 11, visitors: 100, cancelled_orders: 1 });
  }
  return rows;
}

describe("períodos", () => {
  test("último dia com dado pago e os atalhos contam para trás dele", () => {
    const daily = series();
    expect(latestDate(daily)).toBe("2026-10-31");
    expect(resolveRange("today", "2026-10-31")).toEqual({ start: "2026-10-31", end: "2026-10-31" });
    expect(resolveRange("7d", "2026-10-31")).toEqual({ start: "2026-10-25", end: "2026-10-31" });
    expect(resolveRange("30d", "2026-10-31")).toEqual({ start: "2026-10-02", end: "2026-10-31" });
    expect(diffDays("2026-10-02", "2026-10-31")).toBe(29);
  });
  test("período à mão aceita as datas invertidas", () => {
    expect(resolveRange("custom", "2026-10-31", { start: "2026-10-10", end: "2026-10-05" })).toEqual({
      start: "2026-10-05",
      end: "2026-10-10",
    });
  });
  test("sem dado pago não há desempenho", () => {
    expect(computePerformance([], [], [], "30d")).toBeNull();
  });
});

describe("computePerformance", () => {
  const daily = series();

  test("hoje: último dia contra o dia anterior", () => {
    const p = computePerformance(daily, [], [], "today")!;
    expect(p.paid).toBe(200);
    expect(p.lastDayPaid).toBe(200);
    expect(p.lastDayVsPrev).toBe(1);
    expect(p.placed).toBeCloseTo(220, 5);
  });

  test("7 dias contra os 7 anteriores (completos)", () => {
    const p = computePerformance(daily, [], [], "7d")!;
    expect(p.paid).toBe(1400);
    expect(p.prevPaid).toBe(1400);
    expect(p.growth).toBe(0);
  });

  test("29 dias de outubro contra os 29 anteriores (setembro): dobrou (+100%)", () => {
    const p = computePerformance(daily, [], [], "custom", { start: "2026-10-01", end: "2026-10-29" })!;
    expect(p.paid).toBe(5800);
    expect(p.prevPaid).toBe(2900);
    expect(p.growth).toBe(1);
    expect(p.attention).toBe(false);
  });

  test("período anterior incompleto: sem comparação (null), nunca um número inventado", () => {
    const p = computePerformance(daily, [], [], "custom", { start: "2026-09-02", end: "2026-10-31" })!;
    expect(p.prevPaid).toBeNull();
    expect(p.growth).toBeNull();
    expect(p.attention).toBe(false);
  });

  test("queda forte marca a conta em atenção", () => {
    const queda = series().map((r) => (r.metric_date >= "2026-10-25" ? { ...r, sales: 50 } : r));
    const p = computePerformance(queda, [], [], "7d")!;
    expect(p.growth!).toBeLessThanOrEqual(-0.2);
    expect(p.attention).toBe(true);
  });

  test("pedidos, ticket médio e cancelamento", () => {
    const p = computePerformance(daily, [], [], "7d")!;
    expect(p.ordersPaid).toBe(70);
    expect(p.avgTicketPaid).toBe(20);
    expect(p.cancelRate).toBeCloseTo(7 / 77, 5);
  });

  test("Ads só entram se o relatório cabe inteiro no período; receita paga vem do Excel", () => {
    const ads = [{ period_start: "2026-10-01", period_end: "2026-10-31", spend: 600, gmv: 6000, items: 9 }];
    const resumo = [{ period_start: "2026-10-01", period_end: "2026-10-31", basis: "paid" as const, sales: 6200, sales_ads: 5400 }];
    const fora = computePerformance(daily, resumo, ads, "7d")!;
    expect(fora.ads).toBeNull();
    expect(fora.adsHint).toEqual({ start: "2026-10-01", end: "2026-10-31" });
    const dentro = computePerformance(daily, resumo, ads, "custom", { start: "2026-09-25", end: "2026-10-31" })!;
    expect(dentro.ads).toMatchObject({ spend: 600, revenue: 5400, revenueBasis: "paid", items: 9 });
    expect(dentro.ads!.roas).toBe(9);
    expect(dentro.ads!.acos).toBeCloseTo(600 / 5400, 5);
    expect(dentro.ads!.tacos).toBeCloseTo(600 / 6200, 5);
  });

  test("sem resumo pago, a receita de Ads cai para o GMV do relatório e avisa a base", () => {
    const ads = [{ period_start: "2026-10-01", period_end: "2026-10-31", spend: 600, gmv: 6600, items: 9 }];
    const p = computePerformance(daily, [], ads, "custom", { start: "2026-10-01", end: "2026-10-31" })!;
    expect(p.ads).toMatchObject({ revenue: 6600, revenueBasis: "placed" });
  });

  test("pontos do gráfico: um por dia e o equivalente do período anterior", () => {
    const p = computePerformance(daily, [], [], "7d")!;
    const pts = buildDailyPoints(daily, p);
    expect(pts.length).toBe(7);
    expect(pts[0]).toMatchObject({ date: "2026-10-25", fullLabel: "25/10/2026", label: "25/10", sales: 200, prevSales: 200 });
  });
});
