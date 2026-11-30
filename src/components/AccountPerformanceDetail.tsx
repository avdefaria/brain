import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ArrowLeft, ExternalLink, FileSpreadsheet, Loader2, Megaphone, ShoppingBag } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { PrivacyToggle, PrivateText } from "@/components/PrivateText";
import { PeriodFilter, usePeriodState } from "@/components/PeriodFilter";
import {
  DeltaBadge,
  StaleBadge,
  brl,
  channelBadges,
  sellsOnShopee,
  formatDateTime,
  periodLabel,
  plainPct,
  ratio,
  todayTone,
  toneTextClass,
  type Tone,
} from "@/components/PerformanceView";
import { buildDailyPoints, computePerformance, formatBrDate, latestDate, type DayPoint } from "@/lib/performance-real";
import {
  getAccountPerformanceDetail,
  getPerformanceData,
  type AdItem,
  type ProductMetric,
} from "@/lib/performance.functions";

interface AccountPerformanceDetailProps {
  acc: {
    id: string;
    name: string;
    clientName: string;
    client_id?: string | null;
    status?: string | null;
    squads?: { id: string; name: string; color?: string | null }[];
    channels?: string[];
  };
}

const int = new Intl.NumberFormat("pt-BR");
const compactBrl = (v: number) => {
  if (v < 1000) return `R$ ${Math.round(v)}`;
  const k = v / 1000;
  return `R$ ${k.toLocaleString("pt-BR", { maximumFractionDigits: k < 10 ? 1 : 0 })} mil`;
};

const SOURCE_LABEL: Record<string, string> = {
  card: "Cards do produto",
  affiliate: "Afiliados",
  live: "Lives",
  video: "Vídeos",
};

export function AccountPerformanceDetail({ acc }: AccountPerformanceDetailProps) {
  const accountId = String(acc.id);
  const fetchData = useServerFn(getPerformanceData);
  const fetchDetail = useServerFn(getAccountPerformanceDetail);
  const { data, isLoading } = useQuery({ queryKey: ["performance-data"], queryFn: () => fetchData() });
  const { data: detail } = useQuery({
    queryKey: ["performance-detail", accountId],
    queryFn: () => fetchDetail({ data: accountId }),
  });
  const [period, setPeriod] = usePeriodState();
  const [source, setSource] = useState("card");

  const daily = useMemo(() => data?.daily[accountId] ?? [], [data, accountId]);
  const perf = useMemo(
    () =>
      data
        ? computePerformance(daily, data.summaries[accountId] ?? [], data.adsPeriods[accountId] ?? [], period.preset, period.custom)
        : null,
    [data, daily, accountId, period],
  );
  const points = useMemo(() => (perf ? buildDailyPoints(daily, perf) : []), [daily, perf]);
  const latest = useMemo(() => latestDate(daily), [daily]);
  const hasPrevSeries = points.some((p) => p.prevSales != null);

  // Ranking de produtos do período mais próximo do escolhido, na origem selecionada (pago).
  const productSources = useMemo(() => {
    const set = new Set((detail?.products ?? []).filter((p) => p.basis === "paid" && (p.sales ?? 0) > 0).map((p) => p.source));
    return ["card", "affiliate", "live", "video"].filter((s) => set.has(s));
  }, [detail]);
  const products = useMemo<{ rows: ProductMetric[]; start: string; end: string } | null>(() => {
    if (!perf || !detail) return null;
    const overlapping = detail.products.filter(
      (p) => p.basis === "paid" && p.source === source && p.period_start <= perf.range.end && p.period_end >= perf.range.start,
    );
    if (overlapping.length === 0) return null;
    const last = overlapping.reduce((m, p) => (p.period_end > m.period_end ? p : m), overlapping[0]!);
    const rows = overlapping
      .filter((p) => p.period_start === last.period_start && p.period_end === last.period_end)
      .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
    return { rows, start: last.period_start, end: last.period_end };
  }, [detail, perf, source]);

  const adRows = useMemo<AdItem[]>(() => {
    if (!perf?.ads || !detail) return [];
    const { periodStart, periodEnd } = perf.ads;
    return detail.adItems
      .filter((a) => a.period_start >= periodStart && a.period_end <= periodEnd)
      .sort((a, b) => (b.spend ?? 0) - (a.spend ?? 0))
      .slice(0, 15);
  }, [detail, perf]);

  const rawRows = useMemo(() => [...points].reverse().slice(0, 10), [points]);
  const defaultCustom = latest ? { start: `${latest.slice(0, 7)}-01`, end: latest } : null;

  return (
    <div className="space-y-6 p-8 font-body animate-in fade-in duration-500">
      {/* Cabeçalho */}
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="flex items-start gap-4">
          <Link
            to="/projects/deliverables"
            search={{ view: "performance" }}
            className="mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--line-1)] bg-[var(--surface-1)] !text-[var(--ink-3)] transition-colors hover:!text-[var(--violet-500)]"
            aria-label="Voltar para Gestão de Entregas"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div className="min-w-0">
            <p className="brain-eyebrow">
              <PrivateText>{acc.clientName}</PrivateText>
            </p>
            <h1 className="mt-0.5 font-title text-2xl font-bold text-[var(--ink-1)]">
              <PrivateText>{acc.name}</PrivateText>
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {channelBadges(acc.channels, !!perf).map((c) => (
                <span key={c} className="inline-flex items-center gap-1 rounded bg-[var(--surface-3)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ink-2)]">
                  <ShoppingBag className="h-3 w-3" />
                  {c}
                </span>
              ))}
              {acc.squads?.map((s) => (
                <span
                  key={s.id}
                  className="rounded px-1.5 py-0.5 text-[8px] font-bold text-white shadow-sm"
                  style={{ backgroundColor: s.color || "var(--violet-500)" }}
                >
                  {s.name}
                </span>
              ))}
              {perf?.attention && (
                <span className="rounded-full bg-[var(--danger-tint)] px-2 py-0.5 text-[10px] font-bold text-[var(--danger)]">
                  Atenção
                </span>
              )}
              {perf && <StaleBadge asOf={perf.asOf} />}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 self-start">
          <PrivacyToggle className="h-9 w-9 rounded-full" />
          {acc.client_id && (
            <Link
              to="/clients/$clientId"
              params={{ clientId: String(acc.client_id) }}
              className="inline-flex h-9 items-center gap-2 rounded-full border border-[var(--line-2)] bg-[var(--surface-1)] px-4 text-xs font-bold !text-[var(--ink-1)] transition-colors hover:bg-[var(--surface-3)]"
            >
              Ver cliente
              <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>
      </div>

      <PeriodFilter value={period} onChange={setPeriod} defaultCustom={defaultCustom} />

      {isLoading ? (
        <div className="flex h-48 items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-[var(--violet-500)]" />
        </div>
      ) : !perf ? (
        <div className="rounded-xl border border-dashed border-[var(--line-1)] bg-[var(--surface-1)] p-10 text-center">
          <FileSpreadsheet className="mx-auto mb-3 h-8 w-8 text-[var(--ink-3)]" />
          {sellsOnShopee(acc.channels) ? (
            <>
              <p className="text-sm font-bold text-[var(--ink-1)]">Sem planilhas importadas para esta conta</p>
              <p className="mt-1 text-xs text-[var(--ink-3)]">
                Coloque as planilhas do Seller Center na pasta do cliente no Drive e atualize.
              </p>
            </>
          ) : (
            <>
              <p className="text-sm font-bold text-[var(--ink-1)]">Sem dados para {acc.channels?.join(", ")}</p>
              <p className="mt-1 text-xs text-[var(--ink-3)]">A importação de resultados só existe para a Shopee por enquanto.</p>
            </>
          )}
        </div>
      ) : (
        <>
          <p className="text-xs text-[var(--ink-3)]">
            Período: {formatBrDate(perf.range.start)} a {formatBrDate(perf.range.end)} ({perf.days}{" "}
            {perf.days === 1 ? "dia" : "dias"}) · números principais são de <strong>pedidos pagos</strong>
          </p>

          {/* Indicadores */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6">
            <Kpi
              label={`Vendas pagas · ${periodLabel(period, perf)}`}
              value={brl.format(perf.paid)}
              {...(perf.growth != null ? { delta: perf.growth } : {})}
              sub={perf.growth != null ? "vs período anterior" : "sem comparação com o período anterior"}
            />
            <Kpi label="GMV total (feito)" value={brl.format(perf.placed)} sub="inclui cancelados e não pagos" />
            <Kpi
              label={`Dia ${formatBrDate(perf.range.end).slice(0, 5)}`}
              value={brl.format(perf.lastDayPaid)}
              sub={perf.lastDayVsPrev == null ? "sem dia anterior" : `${plainPct(perf.lastDayVsPrev)} do dia anterior`}
              {...(perf.lastDayVsPrev != null ? { subTone: todayTone(perf.lastDayVsPrev) } : {})}
            />
            <Kpi label="Pedidos pagos" value={int.format(perf.ordersPaid)} sub={`${int.format(perf.visitors)} visitantes`} />
            <Kpi label="Ticket médio" value={brl.format(perf.avgTicketPaid)} sub="por pedido pago" />
            <Kpi
              label="Cancelamentos"
              value={perf.cancelRate != null ? plainPct(perf.cancelRate) : "—"}
              sub="dos pedidos feitos"
            />
          </div>

          {/* Gráfico */}
          <Card className="border-[var(--line-1)] bg-[var(--surface-1)] shadow-sm">
            <CardContent className="p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-[var(--ink-1)]">Vendas pagas por dia</h2>
                  <p className="text-xs text-[var(--ink-3)]">
                    {hasPrevSeries ? "contra o período anterior de mesmo tamanho" : "sem período anterior com dados para comparar"}
                  </p>
                </div>
                <div className="flex items-center gap-4 text-[11px] text-[var(--ink-3)]">
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[var(--violet-400)]" /> Período
                  </span>
                  {hasPrevSeries && (
                    <span className="flex items-center gap-1.5">
                      <span className="h-0.5 w-4 bg-[var(--ink-4)]" /> Período anterior
                    </span>
                  )}
                </div>
              </div>
              <SalesChart data={points} />
            </CardContent>
          </Card>

          {/* Produtos + Ads */}
          <div className="grid grid-cols-1 gap-6">
            <Card className="border-[var(--line-1)] bg-[var(--surface-1)] shadow-sm">
              <CardContent className="p-6">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-[var(--ink-1)]">Mais vendidos</h2>
                    {products && (
                      <p className="text-xs text-[var(--ink-3)]">
                        Os 5 melhores de {formatBrDate(products.start)} a {formatBrDate(products.end)} (planilha), vendas pagas
                      </p>
                    )}
                  </div>
                  {productSources.length > 1 && (
                    <div className="inline-flex rounded-full border border-[var(--line-1)] p-0.5">
                      {productSources.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setSource(s)}
                          className={cn(
                            "rounded-full px-3 py-1 text-[11px] font-bold",
                            source === s ? "bg-[var(--violet-500)] text-white" : "text-[var(--ink-3)]",
                          )}
                        >
                          {SOURCE_LABEL[s] ?? s}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                {!products ? (
                  <p className="text-sm text-[var(--ink-3)]">Não há ranking de produtos para este período.</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow className="border-[var(--line-1)] hover:bg-transparent">
                        <TableHead className="text-[10px] font-bold uppercase text-[var(--ink-3)]">Produto</TableHead>
                        <TableHead className="text-right text-[10px] font-bold uppercase text-[var(--ink-3)]">Unid.</TableHead>
                        <TableHead className="text-right text-[10px] font-bold uppercase text-[var(--ink-3)]">Vendas pagas</TableHead>
                        <TableHead className="text-right text-[10px] font-bold uppercase text-[var(--ink-3)]">% do total</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {products.rows.map((p) => (
                        <TableRow key={`${p.source}-${p.item_id}`} className="border-[var(--line-1)] hover:bg-[var(--surface-2)]">
                          <TableCell>
                            <p className="text-sm font-medium text-[var(--ink-1)]">{p.product_name ?? p.item_id}</p>
                            <p className="text-[10px] text-[var(--ink-3)]">{p.item_id}</p>
                          </TableCell>
                          <TableCell className="text-right text-sm tabular text-[var(--ink-2)]">{int.format(p.units ?? 0)}</TableCell>
                          <TableCell className="text-right text-sm font-semibold tabular text-[var(--ink-1)]">
                            {brl.format(p.sales ?? 0)}
                          </TableCell>
                          <TableCell className="text-right text-sm tabular text-[var(--ink-3)]">
                            {p.sales_share != null ? plainPct(p.sales_share / 100) : "—"}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>

            <Card className="border-[var(--line-1)] bg-[var(--surface-1)] shadow-sm">
              <CardContent className="p-6">
                <h2 className="mb-4 flex items-center gap-2 text-base font-bold text-[var(--ink-1)]">
                  <Megaphone className="h-4 w-4 text-[var(--violet-300)]" />
                  Ads
                </h2>
                {!perf.ads ? (
                  <p className="text-sm text-[var(--ink-3)]">
                    {perf.adsHint
                      ? `Há um relatório de Ads de ${formatBrDate(perf.adsHint.start)} a ${formatBrDate(perf.adsHint.end)}, mas ele é um total do período inteiro e não pode ser dividido por dia. Escolha "Período" com essas datas para ver os números.`
                      : "Nenhum relatório de anúncios para este período."}
                  </p>
                ) : (
                  <>
                    <div className="mb-2 grid grid-cols-2 gap-3 sm:grid-cols-5">
                      <AdsStat label="Investimento" value={brl.format(perf.ads.spend)} />
                      <AdsStat label="Receita Ads" value={brl.format(perf.ads.revenue)} />
                      <AdsStat label="ROAS" value={`${ratio(perf.ads.roas)}x`} />
                      <AdsStat label="ACOS" value={plainPct(perf.ads.acos)} />
                      <AdsStat label="TACOS" value={perf.ads.tacos != null ? plainPct(perf.ads.tacos) : "—"} />
                    </div>
                    <p className="mb-4 text-[11px] text-[var(--ink-3)]">
                      Relatório de {formatBrDate(perf.ads.periodStart)} a {formatBrDate(perf.ads.periodEnd)} ·{" "}
                      {perf.ads.revenueBasis === "paid"
                        ? "receita e ROAS em vendas pagas (cruzando o Excel com o gasto do relatório de anúncios)"
                        : "receita e ROAS no GMV do relatório de anúncios (pedidos feitos)"}
                    </p>
                    <p className="mb-2 text-[11px] text-[var(--ink-3)]">
                      Maiores investimentos por anúncio · a receita por anúncio é o GMV do relatório da Shopee
                    </p>
                    <Table>
                      <TableHeader>
                        <TableRow className="border-[var(--line-1)] hover:bg-transparent">
                          <TableHead className="text-[10px] font-bold uppercase text-[var(--ink-3)]">Anúncio</TableHead>
                          <TableHead className="text-right text-[10px] font-bold uppercase text-[var(--ink-3)]">Investimento</TableHead>
                          <TableHead className="text-right text-[10px] font-bold uppercase text-[var(--ink-3)]">GMV</TableHead>
                          <TableHead className="text-right text-[10px] font-bold uppercase text-[var(--ink-3)]">ROAS</TableHead>
                          <TableHead className="text-right text-[10px] font-bold uppercase text-[var(--ink-3)]">ACOS</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {adRows.map((a, i) => (
                          <TableRow key={`${a.product_id ?? "campanha"}-${i}`} className="border-[var(--line-1)] hover:bg-[var(--surface-2)]">
                            <TableCell>
                              <p className="max-w-[420px] truncate text-sm font-medium text-[var(--ink-1)]">{a.ad_name ?? "—"}</p>
                              <p className="text-[10px] text-[var(--ink-3)]">
                                {a.product_id ?? "campanha da loja"} · {a.status ?? ""}
                              </p>
                            </TableCell>
                            <TableCell className="text-right text-sm tabular text-[var(--ink-2)]">{brl.format(a.spend ?? 0)}</TableCell>
                            <TableCell className="text-right text-sm tabular text-[var(--ink-2)]">{brl.format(a.gmv ?? 0)}</TableCell>
                            <TableCell className="text-right text-sm font-semibold tabular text-[var(--ink-1)]">
                              {a.roas != null ? `${ratio(a.roas)}x` : "—"}
                            </TableCell>
                            <TableCell className="text-right text-sm tabular text-[var(--ink-2)]">
                              {a.acos != null ? plainPct(a.acos / 100) : "—"}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Dados brutos */}
          <Card className="border-[var(--line-1)] bg-[var(--surface-1)] shadow-sm">
            <CardContent className="p-6">
              <div className="mb-4">
                <h2 className="text-base font-bold text-[var(--ink-1)]">Dados brutos por dia</h2>
                <p className="text-xs text-[var(--ink-3)]">Últimos {rawRows.length} dias do período</p>
              </div>
              <Table>
                <TableHeader>
                  <TableRow className="border-[var(--line-1)] hover:bg-transparent">
                    <TableHead className="text-[10px] font-bold uppercase text-[var(--ink-3)]">Data</TableHead>
                    <TableHead className="text-right text-[10px] font-bold uppercase text-[var(--ink-3)]">Pedidos pagos</TableHead>
                    <TableHead className="text-right text-[10px] font-bold uppercase text-[var(--ink-3)]">Vendas pagas</TableHead>
                    <TableHead className="text-right text-[10px] font-bold uppercase text-[var(--ink-3)]">Ticket médio</TableHead>
                    <TableHead className="text-right text-[10px] font-bold uppercase text-[var(--ink-3)]">GMV (feito)</TableHead>
                    <TableHead className="text-right text-[10px] font-bold uppercase text-[var(--ink-3)]">Visitantes</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rawRows.map((r) => (
                    <TableRow key={r.date} className="border-[var(--line-1)] hover:bg-[var(--surface-2)]">
                      <TableCell className="text-sm text-[var(--ink-2)]">{r.fullLabel}</TableCell>
                      <TableCell className="text-right text-sm tabular text-[var(--ink-2)]">{int.format(r.orders)}</TableCell>
                      <TableCell className="text-right text-sm font-semibold tabular text-[var(--ink-1)]">{brl.format(r.sales)}</TableCell>
                      <TableCell className="text-right text-sm tabular text-[var(--ink-2)]">
                        {brl.format(r.orders > 0 ? r.sales / r.orders : 0)}
                      </TableCell>
                      <TableCell className="text-right text-sm tabular text-[var(--ink-3)]">{brl.format(r.placedSales)}</TableCell>
                      <TableCell className="text-right text-sm tabular text-[var(--ink-3)]">{int.format(r.visitors)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {/* Histórico de importações */}
          {detail && detail.imports.length > 0 && (
            <Card className="border-[var(--line-1)] bg-[var(--surface-1)] shadow-sm">
              <CardContent className="p-6">
                <h2 className="mb-3 flex items-center gap-2 text-base font-bold text-[var(--ink-1)]">
                  <FileSpreadsheet className="h-4 w-4 text-[var(--violet-300)]" />
                  Planilhas importadas
                </h2>
                <ul className="divide-y divide-[var(--line-1)]">
                  {detail.imports.map((i, n) => (
                    <li key={n} className="flex items-start justify-between gap-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-[var(--ink-1)]">{i.file_name}</p>
                        <p className="truncate text-[10px] text-[var(--ink-3)]">
                          {i.kind === "ads" ? "Anúncios" : "Vendas"}
                          {i.period_start && i.period_end ? ` · ${formatBrDate(i.period_start)} a ${formatBrDate(i.period_end)}` : ""}
                          {i.message && i.status !== "ok" ? ` · ${i.message}` : ""}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[10px] font-bold",
                            i.status === "ok" ? "bg-[var(--success-tint)] text-[var(--success)]" : "bg-[var(--danger-tint)] text-[var(--danger)]",
                          )}
                        >
                          {i.status === "ok" ? "ok" : "erro"}
                        </span>
                        <p className="mt-0.5 text-[10px] text-[var(--ink-3)]">{formatDateTime(i.imported_at)}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function Kpi({
  label,
  value,
  sub,
  delta,
  subTone,
}: {
  label: string;
  value: string;
  sub?: string;
  delta?: number;
  subTone?: Tone;
}) {
  return (
    <div className="rounded-xl border border-[var(--line-1)] bg-[var(--surface-1)] p-4 shadow-sm">
      <p className="brain-eyebrow">{label}</p>
      <p className="mt-2 text-xl font-bold tabular text-[var(--ink-1)]">{value}</p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {delta !== undefined && <DeltaBadge value={delta} />}
        {sub && <span className={cn("text-[11px]", subTone ? toneTextClass(subTone) : "text-[var(--ink-3)]")}>{sub}</span>}
      </div>
    </div>
  );
}

function AdsStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-[var(--surface-2)] p-3">
      <p className="text-[9px] font-bold uppercase text-[var(--ink-3)]">{label}</p>
      <p className="mt-1 truncate text-sm font-bold tabular text-[var(--ink-1)]">{value}</p>
    </div>
  );
}

function SalesChart({ data }: { data: DayPoint[] }) {
  // Recharts mede o contêiner no navegador; evita aviso/erro na renderização no servidor.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  if (!mounted) return <div className="h-[280px]" />;

  return (
    <div className="h-[280px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="gmvFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" style={{ stopColor: "var(--violet-400)", stopOpacity: 0.35 }} />
              <stop offset="100%" style={{ stopColor: "var(--violet-400)", stopOpacity: 0 }} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="var(--line-1)" vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fill: "var(--ink-3)", fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            interval="preserveStartEnd"
            minTickGap={24}
          />
          <YAxis
            tick={{ fill: "var(--ink-3)", fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            width={88}
            tickFormatter={(v: number) => compactBrl(v)}
          />
          <Tooltip
            cursor={{ stroke: "var(--line-3)" }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const point = payload[0]?.payload as DayPoint | undefined;
              if (!point) return null;
              return (
                <div className="min-w-[190px] rounded-lg border border-[var(--line-2)] bg-[var(--surface-2)] p-3 text-xs shadow-lg">
                  <p className="mb-1 font-bold text-[var(--ink-1)]">{point.fullLabel}</p>
                  <p className="text-[var(--violet-300)]">Vendas pagas: {brl.format(point.sales)}</p>
                  <p className="text-[var(--ink-2)]">GMV (feito): {brl.format(point.placedSales)}</p>
                  {point.prevSales != null && (
                    <p className="text-[var(--ink-3)]">Período anterior: {brl.format(point.prevSales)}</p>
                  )}
                  <p className="mt-1 border-t border-[var(--line-1)] pt-1 text-[var(--ink-2)]">
                    {int.format(point.orders)} pedidos pagos
                  </p>
                </div>
              );
            }}
          />
          <Area type="monotone" dataKey="sales" stroke="var(--violet-400)" strokeWidth={2} fill="url(#gmvFill)" />
          <Line
            type="monotone"
            dataKey="prevSales"
            stroke="var(--ink-4)"
            strokeWidth={1.5}
            strokeDasharray="4 4"
            dot={false}
            connectNulls={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
