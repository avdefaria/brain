// Cálculo dos indicadores de Gestão de Entregas > Performance a partir dos dados
// importados das planilhas da Shopee (substitui os números simulados). Funções puras:
// entram as linhas do banco, saem os indicadores — por isso são testáveis sem rede.
//
// Regras de negócio:
//  - O número principal é o PAGO (o que interessa ao cliente). O GMV total ("pedido
//    feito") aparece junto, como secundário.
//  - Os dados vêm de planilhas, então "hoje" é o ÚLTIMO DIA IMPORTADO de cada conta
//    ("dados até dd/mm/aaaa"). Os filtros Hoje / 7 dias / 30 dias são contados para
//    trás a partir dele; "Período" é um intervalo escolhido à mão.
//  - A comparação é com o período imediatamente anterior, de mesmo tamanho, e só
//    existe se todos os dias dele têm dado. Senão é null (a tela mostra "sem
//    comparação", nunca um número inventado).
//  - Ads só entram quando um relatório de anúncios cabe INTEIRO dentro do período
//    (o relatório é um total do período, não dá para fatiar por dia).

export type PeriodPreset = "today" | "7d" | "30d" | "custom";
export type Range = { start: string; end: string };

export type DailyIn = {
  metric_date: string;
  basis: "placed" | "paid";
  sales: number | null;
  orders: number | null;
  visitors: number | null;
  cancelled_orders: number | null;
};

export type SummaryIn = {
  period_start: string;
  period_end: string;
  basis: "placed" | "paid";
  sales: number | null;
  sales_ads: number | null;
};

// Um relatório de anúncios já somado (um registro por período).
export type AdsPeriodIn = {
  period_start: string;
  period_end: string;
  spend: number;
  gmv: number;
  items: number;
};

export type RealAds = {
  periodStart: string;
  periodEnd: string;
  spend: number;
  revenue: number;
  // 'paid' = vendas pagas via anúncios (do Excel); 'placed' = GMV do relatório de anúncios.
  revenueBasis: "paid" | "placed";
  roas: number;
  acos: number;
  tacos: number | null;
  items: number;
};

export type RealPerformance = {
  asOf: string;
  range: Range;
  days: number;
  paid: number;
  placed: number;
  prevPaid: number | null;
  growth: number | null;
  lastDayPaid: number;
  lastDayPrev: number | null;
  lastDayVsPrev: number | null;
  ordersPaid: number;
  ordersPlaced: number;
  avgTicketPaid: number;
  cancelRate: number | null;
  visitors: number;
  ads: RealAds | null;
  // Há relatório de Ads que encosta no período mas não cabe inteiro nele (não dá para fatiar).
  adsHint: Range | null;
  attention: boolean;
};

export const ATTENTION_DROP = -0.2;

const sum = (xs: (number | null | undefined)[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0);

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function diffDays(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** Último dia com venda paga importada (a "data de referência" da conta). */
export function latestDate(daily: DailyIn[]): string | null {
  let max: string | null = null;
  for (const r of daily) if (r.basis === "paid" && (max == null || r.metric_date > max)) max = r.metric_date;
  return max;
}

export function resolveRange(preset: PeriodPreset, asOf: string, custom?: Range | null): Range {
  if (preset === "custom" && custom) {
    return custom.start <= custom.end ? custom : { start: custom.end, end: custom.start };
  }
  if (preset === "today") return { start: asOf, end: asOf };
  if (preset === "7d") return { start: addDays(asOf, -6), end: asOf };
  return { start: addDays(asOf, -29), end: asOf }; // 30d (e custom sem datas)
}

/** Soma só se TODOS os dias do intervalo têm dado; senão null (comparação incompleta engana). */
function completeSum(byDate: Map<string, number>, start: string, end: string): number | null {
  let total = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const v = byDate.get(d);
    if (v == null) return null;
    total += v;
  }
  return total;
}

export function computePerformance(
  daily: DailyIn[],
  summaries: SummaryIn[],
  adsPeriods: AdsPeriodIn[],
  preset: PeriodPreset,
  custom?: Range | null,
): RealPerformance | null {
  const asOf = latestDate(daily);
  if (!asOf) return null;
  const range = resolveRange(preset, asOf, custom);
  const days = diffDays(range.start, range.end) + 1;

  const paidRows = daily.filter((r) => r.basis === "paid");
  const placedRows = daily.filter((r) => r.basis === "placed");
  const inRange = (r: DailyIn) => r.metric_date >= range.start && r.metric_date <= range.end;
  const paidByDate = new Map(paidRows.map((r) => [r.metric_date, r.sales ?? 0]));

  const paid = sum(paidRows.filter(inRange).map((r) => r.sales));
  const placed = sum(placedRows.filter(inRange).map((r) => r.sales));
  const ordersPaid = sum(paidRows.filter(inRange).map((r) => r.orders));
  const ordersPlaced = sum(placedRows.filter(inRange).map((r) => r.orders));
  const cancelled = sum(placedRows.filter(inRange).map((r) => r.cancelled_orders));

  const prevStart = addDays(range.start, -days);
  const prevEnd = addDays(range.start, -1);
  const prevPaid = completeSum(paidByDate, prevStart, prevEnd);
  const growth = prevPaid != null && prevPaid > 0 ? paid / prevPaid - 1 : null;

  const lastDayPaid = paidByDate.get(range.end) ?? 0;
  const lastDayPrev = paidByDate.get(addDays(range.end, -1)) ?? null;

  // Anúncios: relatórios inteiros dentro do período.
  const periods = adsPeriods.filter((a) => a.period_start >= range.start && a.period_end <= range.end);
  let ads: RealAds | null = null;
  if (periods.length > 0) {
    const spend = sum(periods.map((p) => p.spend));
    const gmv = sum(periods.map((p) => p.gmv));
    const paidAds = periods.map(
      (p) => summaries.find((s) => s.basis === "paid" && s.period_start === p.period_start && s.period_end === p.period_end)?.sales_ads ?? null,
    );
    const allPaid = paidAds.every((v) => v != null);
    const revenue = allPaid ? sum(paidAds) : gmv;
    const start = periods.reduce((m, p) => (p.period_start < m ? p.period_start : m), periods[0]!.period_start);
    const end = periods.reduce((m, p) => (p.period_end > m ? p.period_end : m), periods[0]!.period_end);
    const salesInAdsPeriod = sum(paidRows.filter((r) => r.metric_date >= start && r.metric_date <= end).map((r) => r.sales));
    ads = {
      periodStart: start,
      periodEnd: end,
      spend,
      revenue,
      revenueBasis: allPaid ? "paid" : "placed",
      roas: spend > 0 ? revenue / spend : 0,
      acos: revenue > 0 ? spend / revenue : 0,
      tacos: salesInAdsPeriod > 0 ? spend / salesInAdsPeriod : null,
      items: sum(periods.map((p) => p.items)),
    };
  }

  const overlapping = ads
    ? null
    : adsPeriods
        .filter((a) => a.period_start <= range.end && a.period_end >= range.start)
        .sort((a, b) => (a.period_end < b.period_end ? 1 : -1))[0];

  return {
    asOf,
    range,
    days,
    paid,
    placed,
    prevPaid,
    growth,
    lastDayPaid,
    lastDayPrev,
    lastDayVsPrev: lastDayPrev != null && lastDayPrev > 0 ? lastDayPaid / lastDayPrev : null,
    ordersPaid,
    ordersPlaced,
    avgTicketPaid: ordersPaid > 0 ? paid / ordersPaid : 0,
    cancelRate: ordersPlaced > 0 ? cancelled / ordersPlaced : null,
    visitors: sum(paidRows.filter(inRange).map((r) => r.visitors)),
    ads,
    adsHint: overlapping ? { start: overlapping.period_start, end: overlapping.period_end } : null,
    attention: growth != null && growth <= ATTENTION_DROP,
  };
}

export type DayPoint = {
  date: string;
  label: string; // dd/MM
  fullLabel: string; // dd/MM/aaaa
  sales: number; // pago
  placedSales: number;
  prevSales: number | null; // dia equivalente do período anterior (pago), se existir
  orders: number;
  visitors: number;
};

const br = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
export const formatBrDate = br;

export function buildDailyPoints(daily: DailyIn[], perf: RealPerformance): DayPoint[] {
  const paid = new Map(daily.filter((r) => r.basis === "paid").map((r) => [r.metric_date, r]));
  const placed = new Map(daily.filter((r) => r.basis === "placed").map((r) => [r.metric_date, r]));
  const out: DayPoint[] = [];
  for (let d = perf.range.start; d <= perf.range.end; d = addDays(d, 1)) {
    const row = paid.get(d);
    const prev = paid.get(addDays(d, -perf.days));
    out.push({
      date: d,
      label: `${d.slice(8, 10)}/${d.slice(5, 7)}`,
      fullLabel: br(d),
      sales: row?.sales ?? 0,
      placedSales: placed.get(d)?.sales ?? 0,
      prevSales: prev ? (prev.sales ?? 0) : null,
      orders: row?.orders ?? 0,
      visitors: row?.visitors ?? 0,
    });
  }
  return out;
}
