import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { AdsPeriodIn, DailyIn, SummaryIn } from "@/lib/performance-real";

// O Supabase devolve no máximo 1000 linhas por consulta; isto lê tudo em páginas.
async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) throw error;
    const rows = (data as T[]) ?? [];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

export type PerformanceData = {
  daily: Record<string, DailyIn[]>;
  summaries: Record<string, SummaryIn[]>;
  adsPeriods: Record<string, AdsPeriodIn[]>;
  lastImportAt: string | null;
};

const num = (v: unknown) => (v == null ? null : Number(v));
function group<T extends { account_id: string }>(rows: T[]): Record<string, T[]> {
  const out: Record<string, T[]> = {};
  for (const r of rows) (out[r.account_id] ??= []).push(r);
  return out;
}

// Dados das planilhas importadas, de todas as contas (a tela calcula os filtros de período
// no navegador, sem nova consulta a cada clique).
export const getPerformanceData = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PerformanceData> => {
    const supabase = context.supabase as any;

    const dailyRaw = await fetchAll<any>((from, to) =>
      supabase
        .from("shop_daily_metrics")
        .select("account_id, metric_date, basis, sales, orders, visitors, cancelled_orders")
        .order("account_id")
        .order("metric_date")
        .order("basis")
        .range(from, to),
    );
    const summariesRaw = await fetchAll<any>((from, to) =>
      supabase
        .from("shop_period_summaries")
        .select("account_id, period_start, period_end, basis, sales, sales_ads")
        .order("account_id")
        .order("period_start")
        .order("basis")
        .range(from, to),
    );
    const adsRaw = await fetchAll<any>((from, to) =>
      supabase
        .from("shopee_ads_items")
        .select("id, account_id, period_start, period_end, spend, gmv")
        .order("id")
        .range(from, to),
    );
    const { data: lastImport } = await supabase
      .from("data_imports")
      .select("imported_at")
      .eq("status", "ok")
      .order("imported_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const adsAgg = new Map<string, { account_id: string } & AdsPeriodIn>();
    for (const a of adsRaw) {
      const key = `${a.account_id}|${a.period_start}|${a.period_end}`;
      const cur = adsAgg.get(key) ?? {
        account_id: a.account_id,
        period_start: a.period_start,
        period_end: a.period_end,
        spend: 0,
        gmv: 0,
        items: 0,
      };
      cur.spend += Number(a.spend ?? 0);
      cur.gmv += Number(a.gmv ?? 0);
      cur.items += 1;
      adsAgg.set(key, cur);
    }

    return {
      daily: group(
        dailyRaw.map((r) => ({
          account_id: r.account_id as string,
          metric_date: r.metric_date as string,
          basis: r.basis as "placed" | "paid",
          sales: num(r.sales),
          orders: num(r.orders),
          visitors: num(r.visitors),
          cancelled_orders: num(r.cancelled_orders),
        })),
      ),
      summaries: group(
        summariesRaw.map((r) => ({
          account_id: r.account_id as string,
          period_start: r.period_start as string,
          period_end: r.period_end as string,
          basis: r.basis as "placed" | "paid",
          sales: num(r.sales),
          sales_ads: num(r.sales_ads),
        })),
      ),
      adsPeriods: group([...adsAgg.values()]),
      lastImportAt: (lastImport as any)?.imported_at ?? null,
    };
  });

export type ProductMetric = {
  period_start: string;
  period_end: string;
  basis: "placed" | "paid";
  source: string;
  rank: number | null;
  item_id: string;
  product_name: string | null;
  sales_share: number | null;
  sales: number | null;
  units: number | null;
  orders: number | null;
};

export type AdItem = {
  period_start: string;
  period_end: string;
  ad_name: string | null;
  status: string | null;
  product_id: string | null;
  spend: number | null;
  gmv: number | null;
  roas: number | null;
  acos: number | null;
  items_sold: number | null;
};

export type ImportLogRow = {
  file_name: string;
  kind: string;
  status: string;
  message: string | null;
  period_start: string | null;
  period_end: string | null;
  imported_at: string;
};

export type AccountDetailData = {
  products: ProductMetric[];
  adItems: AdItem[];
  imports: ImportLogRow[];
};

// Produtos, anúncios e histórico de importações de UMA conta (a página de detalhe).
export const getAccountPerformanceDetail = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((data: string) => z.string().uuid().parse(data))
  .handler(async ({ data: accountId, context }): Promise<AccountDetailData> => {
    const supabase = context.supabase as any;
    const [{ data: products, error: e1 }, { data: adItems, error: e2 }, { data: imports, error: e3 }] = await Promise.all([
      supabase
        .from("shop_product_metrics")
        .select("period_start, period_end, basis, source, rank, item_id, product_name, sales_share, sales, units, orders")
        .eq("account_id", accountId)
        .limit(2000),
      supabase
        .from("shopee_ads_items")
        .select("period_start, period_end, ad_name, status, product_id, spend, gmv, roas, acos, items_sold")
        .eq("account_id", accountId)
        .limit(2000),
      supabase
        .from("data_imports")
        .select("file_name, kind, status, message, period_start, period_end, imported_at")
        .eq("account_id", accountId)
        .order("imported_at", { ascending: false })
        .limit(10),
    ]);
    if (e1) throw e1;
    if (e2) throw e2;
    if (e3) throw e3;
    const n = (v: unknown) => (v == null ? null : Number(v));
    return {
      products: ((products as any[]) ?? []).map((p) => ({
        ...p,
        sales_share: n(p.sales_share),
        sales: n(p.sales),
        units: n(p.units),
        orders: n(p.orders),
      })),
      adItems: ((adItems as any[]) ?? []).map((a) => ({
        ...a,
        spend: n(a.spend),
        gmv: n(a.gmv),
        roas: n(a.roas),
        acos: n(a.acos),
      })),
      imports: (imports as ImportLogRow[]) ?? [],
    };
  });
