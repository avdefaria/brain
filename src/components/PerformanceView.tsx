import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, FileSpreadsheet, Loader2, Megaphone, RefreshCw, ShoppingBag, TrendingDown, TrendingUp, X } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { PrivateText } from "@/components/PrivateText";
import { PeriodFilter, usePeriodState, type PeriodState } from "@/components/PeriodFilter";
import { cn } from "@/lib/utils";
import { getPerformanceData } from "@/lib/performance.functions";
import { syncShopeeSpreadsheets } from "@/lib/shopee-sync.functions";
import { getMyModuleAccess } from "@/lib/module-access.functions";
import {
  ATTENTION_DROP,
  computePerformance,
  formatBrDate,
  latestDate,
  type RealPerformance,
} from "@/lib/performance-real";

export const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
export const pct = (v: number, digits = 1) =>
  `${v >= 0 ? "+" : "-"}${Math.abs(v * 100).toFixed(digits).replace(".", ",")}%`;
export const ratio = (v: number) => v.toFixed(1).replace(".", ",");
export const plainPct = (v: number) => `${(v * 100).toFixed(1).replace(".", ",")}%`;

// Último dia contra o anterior: só destacamos os extremos.
// Verde: já superou o dia anterior. Vermelho: queda de mais de 50%. Cinza: no meio.
export const TODAY_DROP_ALERT = 0.5;
export type Tone = "up" | "down" | "neutral";
export function todayTone(todayVsYesterday: number): Tone {
  if (todayVsYesterday >= 1) return "up";
  if (todayVsYesterday < 1 - TODAY_DROP_ALERT) return "down";
  return "neutral";
}
export const toneTextClass = (tone: Tone) =>
  tone === "up" ? "text-[var(--success)]" : tone === "down" ? "text-[var(--danger)]" : "text-[var(--ink-3)]";

// Canais reais do cliente (cadastro). Sem canal cadastrado e com dados importados, os dados
// são da Shopee; sem canal e sem dados, mostra "Sem canal" em vez de supor um.
export function channelBadges(channels: string[] | undefined, hasShopeeData: boolean): string[] {
  const list = [...(channels ?? [])];
  if (hasShopeeData && !list.some((c) => /shopee/i.test(c))) list.push("Shopee");
  return list.length > 0 ? list : ["Sem canal"];
}

// Sem canal cadastrado, não dá para afirmar que não vende na Shopee: trata como possível.
export function sellsOnShopee(channels: string[] | undefined): boolean {
  return !channels || channels.length === 0 || channels.some((c) => /shopee/i.test(c));
}

// Dados mais velhos que isto (dias, contando do último dia importado) ganham aviso.
const STALE_AFTER_DAYS = 3;

export function periodLabel(state: PeriodState, perf?: RealPerformance | null): string {
  if (state.preset === "today") return "Último dia";
  if (state.preset === "7d") return "7 dias";
  if (state.preset === "30d") return "30 dias";
  const r = perf?.range ?? state.custom;
  return r ? `${formatBrDate(r.start).slice(0, 5)} a ${formatBrDate(r.end).slice(0, 5)}` : "Período";
}

export function todayInSaoPauloIso(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now); // AAAA-MM-DD
  return parts;
}

interface PerformanceViewProps {
  accounts: any[];
}

export function PerformanceView({ accounts }: PerformanceViewProps) {
  const fetchData = useServerFn(getPerformanceData);
  const { data, isLoading, error } = useQuery({
    queryKey: ["performance-data"],
    queryFn: () => fetchData(),
  });
  const [period, setPeriod] = usePeriodState();

  // Botão Atualizar: traz as planilhas novas do Drive. O servidor confere a permissão;
  // aqui só escondemos o botão de quem não é admin.
  const queryClient = useQueryClient();
  const fetchAccess = useServerFn(getMyModuleAccess);
  const { data: access } = useQuery({ queryKey: ["my-module-access"], queryFn: () => fetchAccess() });
  const syncFn = useServerFn(syncShopeeSpreadsheets);
  const [syncResult, setSyncResult] = useState<Awaited<ReturnType<typeof syncShopeeSpreadsheets>> | null>(null);
  const sync = useMutation({
    mutationFn: () => syncFn(),
    onSuccess: (r) => {
      setSyncResult(r);
      queryClient.invalidateQueries({ queryKey: ["performance-data"] });
      queryClient.invalidateQueries({ queryKey: ["performance-detail"] });
      if (r.found === 0) toast.info("Nenhuma planilha nova no Drive.");
      else if (r.errors + r.pending === 0) toast.success(`${r.ok} ${r.ok === 1 ? "planilha importada" : "planilhas importadas"}.`);
      else toast.warning(`${r.ok} importada(s), ${r.errors + r.pending} com problema. Veja os detalhes abaixo.`);
    },
    onError: (e: any) => toast.error(e?.message || "Não consegui atualizar as planilhas."),
  });

  const rows = useMemo(() => {
    if (!data) return [];
    return accounts
      .filter((acc) => !acc.isInternal)
      .map((acc) => {
        const id = String(acc.id);
        const perf = computePerformance(
          data.daily[id] ?? [],
          data.summaries[id] ?? [],
          data.adsPeriods[id] ?? [],
          period.preset,
          period.custom,
        );
        return { acc, perf };
      })
      .sort((a, b) => (b.perf?.paid ?? -1) - (a.perf?.paid ?? -1));
  }, [accounts, data, period]);

  // Sugestão para o "Período": o mês do dia mais recente que existe nas planilhas.
  const defaultCustom = useMemo(() => {
    if (!data) return null;
    const latest = Object.values(data.daily)
      .map((d) => latestDate(d))
      .filter((d): d is string => !!d)
      .sort()
      .pop();
    return latest ? { start: `${latest.slice(0, 7)}-01`, end: latest } : null;
  }, [data]);

  const withData = rows.filter((r) => r.perf);
  const totals = useMemo(() => {
    const perfs = withData.map((r) => r.perf!);
    const sum = (pick: (p: RealPerformance) => number) => perfs.reduce((s, p) => s + pick(p), 0);
    const comparable = perfs.filter((p) => p.prevPaid != null);
    const prevPaid = comparable.reduce((s, p) => s + (p.prevPaid ?? 0), 0);
    const comparablePaid = comparable.reduce((s, p) => s + p.paid, 0);
    const withPrevDay = perfs.filter((p) => p.lastDayPrev != null);
    const lastDayPrev = withPrevDay.reduce((s, p) => s + (p.lastDayPrev ?? 0), 0);
    const lastDayPaidComparable = withPrevDay.reduce((s, p) => s + p.lastDayPaid, 0);
    const adsPerfs = perfs.filter((p) => p.ads);
    const adsSpend = adsPerfs.reduce((s, p) => s + p.ads!.spend, 0);
    const adsRevenue = adsPerfs.reduce((s, p) => s + p.ads!.revenue, 0);
    const ranges = new Set(perfs.map((p) => `${p.range.start}|${p.range.end}`));
    return {
      paid: sum((p) => p.paid),
      placed: sum((p) => p.placed),
      growth: comparable.length > 0 && prevPaid > 0 ? comparablePaid / prevPaid - 1 : null,
      comparableCount: comparable.length,
      lastDayPaid: sum((p) => p.lastDayPaid),
      lastDayVsPrev: lastDayPrev > 0 ? lastDayPaidComparable / lastDayPrev : null,
      orders: sum((p) => p.ordersPaid),
      adsSpend,
      adsRevenue,
      adsCount: adsPerfs.length,
      attention: perfs.filter((p) => p.attention).length,
      sameRange: ranges.size === 1 ? perfs[0]?.range : null,
    };
  }, [withData]);

  const rangeText = totals.sameRange
    ? `${formatBrDate(totals.sameRange.start)} a ${formatBrDate(totals.sameRange.end)}`
    : period.preset === "custom"
      ? "período escolhido"
      : "até o último dia de cada conta";

  if (isLoading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-[var(--violet-500)]" />
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className="rounded-xl border border-[var(--danger)]/30 bg-[var(--danger-tint)] p-4 text-sm text-[var(--ink-1)]">
        Não consegui carregar os dados de performance.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PeriodFilter value={period} onChange={setPeriod} defaultCustom={defaultCustom} />
        <div className="flex items-center gap-3">
          <p className="flex items-center gap-1.5 text-[11px] text-[var(--ink-3)]">
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Planilhas do Seller Center
            {data.lastImportAt ? ` · atualizado em ${formatDateTime(data.lastImportAt)}` : " · nenhuma importada ainda"}
          </p>
          {access?.isAdmin && (
            <button
              type="button"
              onClick={() => sync.mutate()}
              disabled={sync.isPending}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line-2)] bg-[var(--surface-1)] px-3 text-[11px] font-bold text-[var(--ink-1)] transition-colors hover:bg-[var(--surface-3)] disabled:opacity-60"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", sync.isPending && "animate-spin")} />
              {sync.isPending ? "Atualizando…" : "Atualizar"}
            </button>
          )}
        </div>
      </div>

      {syncResult && (
        <div className="rounded-xl border border-[var(--line-1)] bg-[var(--surface-1)] p-4">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-bold text-[var(--ink-1)]">
              {syncResult.found === 0
                ? "Nenhuma planilha nova no Drive"
                : `${syncResult.found} ${syncResult.found === 1 ? "arquivo" : "arquivos"} lido${syncResult.found === 1 ? "" : "s"}: ${syncResult.ok} importado${syncResult.ok === 1 ? "" : "s"}${syncResult.errors + syncResult.pending > 0 ? `, ${syncResult.errors + syncResult.pending} com problema` : ""}`}
            </p>
            <button type="button" onClick={() => setSyncResult(null)} aria-label="Fechar" className="text-[var(--ink-3)] hover:text-[var(--ink-1)]">
              <X className="h-4 w-4" />
            </button>
          </div>
          <ul className="space-y-1">
            {syncResult.results.map((r, i) => (
              <li key={i} className="flex items-start gap-2 text-[11px]">
                <span className={cn("mt-0.5 shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-bold", r.status === "ok" ? "bg-[var(--success-tint)] text-[var(--success)]" : "bg-[var(--danger-tint)] text-[var(--danger)]")}>
                  {r.status === "ok" ? "ok" : r.transient ? "tentar de novo" : "erro"}
                </span>
                <span className="text-[var(--ink-2)]">
                  <strong>{r.folder_name || "—"}</strong> · {r.file_name} — {r.message}
                  {r.warnings.length > 0 ? ` (${r.warnings.join(" ")})` : ""}
                </span>
              </li>
            ))}
            {syncResult.warnings.map((w, i) => (
              <li key={`w${i}`} className="text-[11px] text-[var(--warning)]">{w}</li>
            ))}
          </ul>
        </div>
      )}

      {withData.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--line-1)] bg-[var(--surface-1)] p-8 text-center">
          <FileSpreadsheet className="mx-auto mb-3 h-8 w-8 text-[var(--ink-3)]" />
          <p className="text-sm font-bold text-[var(--ink-1)]">Ainda não há planilhas importadas</p>
          <p className="mt-1 text-xs text-[var(--ink-3)]">
            Coloque as planilhas do Seller Center na pasta de cada cliente no Drive para os números aparecerem aqui.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6">
          <TotalTile
            label={`Vendas pagas · ${periodLabel(period, totals.sameRange ? withData[0]!.perf : null)}`}
            value={brl.format(totals.paid)}
            delta={totals.growth ?? undefined}
            sub={totals.growth == null ? "sem comparação com o período anterior" : `vs período anterior · ${rangeText}`}
          />
          <TotalTile label="GMV total (pedidos feitos)" value={brl.format(totals.placed)} sub="inclui o que foi cancelado ou não pago" />
          <TotalTile
            label="Último dia"
            value={brl.format(totals.lastDayPaid)}
            sub={totals.lastDayVsPrev == null ? "sem dia anterior para comparar" : `${plainPct(totals.lastDayVsPrev)} do dia anterior`}
            subTone={totals.lastDayVsPrev == null ? undefined : todayTone(totals.lastDayVsPrev)}
          />
          <TotalTile
            label="Investimento Ads"
            value={totals.adsCount > 0 ? brl.format(totals.adsSpend) : "—"}
            sub={
              totals.adsCount > 0
                ? `ROAS ${ratio(totals.adsSpend > 0 ? totals.adsRevenue / totals.adsSpend : 0)}x · ACOS ${plainPct(totals.adsRevenue > 0 ? totals.adsSpend / totals.adsRevenue : 0)}`
                : "sem relatório de anúncios neste período"
            }
          />
          <TotalTile label="Contas com dados" value={`${withData.length} de ${rows.length}`} sub={`${totals.orders.toLocaleString("pt-BR")} pedidos pagos`} />
          <TotalTile
            label="Em atenção"
            value={String(totals.attention)}
            sub={`queda de ${Math.abs(ATTENTION_DROP * 100)}% ou mais`}
            valueClassName={totals.attention > 0 ? "text-[var(--danger)]" : undefined}
          />
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
        {rows.length === 0 && (
          <div className="col-span-full rounded-xl border border-dashed border-[var(--line-1)] bg-[var(--surface-1)] py-12 text-center text-[var(--ink-3)]">
            Nenhuma conta encontrada com esses filtros
          </div>
        )}
        {rows.map(({ acc, perf }, index) => (
          <PerformanceCard key={acc.id} acc={acc} perf={perf} rank={index + 1} period={period} />
        ))}
      </div>
    </div>
  );
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function StaleBadge({ asOf }: { asOf: string }) {
  const days = Math.round(
    (Date.parse(`${todayInSaoPauloIso()}T00:00:00Z`) - Date.parse(`${asOf}T00:00:00Z`)) / 86_400_000,
  );
  return (
    <span className={cn("text-[10px] font-medium", days > STALE_AFTER_DAYS ? "text-[var(--warning)]" : "text-[var(--ink-3)]")}>
      dados até {formatBrDate(asOf)}
      {days > STALE_AFTER_DAYS ? ` · ${days} dias atrás` : ""}
    </span>
  );
}

function TotalTile({
  label,
  value,
  sub,
  subTone,
  delta,
  valueClassName,
}: {
  label: string;
  value: string;
  sub?: string;
  subTone?: Tone | undefined;
  delta?: number | undefined;
  valueClassName?: string | undefined;
}) {
  return (
    <div className="rounded-xl border border-[var(--line-1)] bg-[var(--surface-1)] p-4 shadow-sm">
      <p className="brain-eyebrow">{label}</p>
      <p className={cn("mt-2 text-xl font-bold tabular text-[var(--ink-1)]", valueClassName)}>{value}</p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {delta !== undefined && <DeltaBadge value={delta} />}
        {sub && <span className={cn("text-[11px]", subTone ? toneTextClass(subTone) : "text-[var(--ink-3)]")}>{sub}</span>}
      </div>
    </div>
  );
}

export function DeltaBadge({ value }: { value: number }) {
  const up = value >= 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold tabular",
        up ? "bg-[var(--success-tint)] text-[var(--success)]" : "bg-[var(--danger-tint)] text-[var(--danger)]",
      )}
    >
      <Icon className="h-3 w-3" />
      {pct(value)}
    </span>
  );
}

function PerformanceCard({
  acc,
  perf,
  rank,
  period,
}: {
  acc: any;
  perf: RealPerformance | null;
  rank: number;
  period: PeriodState;
}) {
  const body = (
    <Card
      className={cn(
        "group h-full overflow-hidden border bg-[var(--surface-1)] shadow-sm transition-all hover:shadow-md",
        perf?.attention ? "border-[var(--danger)]/40" : "border-[var(--line-1)]",
        !perf && "opacity-70",
      )}
    >
      <CardContent className="space-y-4 p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="brain-eyebrow truncate">
              <span className="mr-2 text-[var(--violet-300)]">{String(rank).padStart(2, "0")}</span>
              <PrivateText>{acc.clientName}</PrivateText>
            </p>
            <h3 className="mt-0.5 truncate text-lg font-bold text-[var(--ink-1)] transition-colors group-hover:text-[var(--violet-500)]">
              <PrivateText>{acc.name}</PrivateText>
            </h3>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {channelBadges(acc.channels, !!perf).map((c) => (
                <span key={c} className="inline-flex items-center gap-1 rounded bg-[var(--surface-3)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ink-2)]">
                  <ShoppingBag className="h-3 w-3" />
                  {c}
                </span>
              ))}
              {acc.squads?.map((s: any) => (
                <span
                  key={s.id}
                  className="rounded px-1.5 py-0.5 text-[8px] font-bold text-white shadow-sm"
                  style={{ backgroundColor: s.color || "var(--violet-500)" }}
                >
                  {s.name}
                </span>
              ))}
            </div>
          </div>
          {perf && (
            <div className="flex shrink-0 flex-col items-end gap-1.5">
              {perf.growth != null ? (
                <DeltaBadge value={perf.growth} />
              ) : (
                <span className="rounded-full bg-[var(--surface-3)] px-2 py-0.5 text-[10px] font-medium text-[var(--ink-3)]">
                  sem comparação
                </span>
              )}
              {perf.attention && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--danger-tint)] px-2 py-0.5 text-[10px] font-bold text-[var(--danger)]">
                  <AlertTriangle className="h-3 w-3" />
                  Atenção
                </span>
              )}
            </div>
          )}
        </div>

        {!perf ? (
          <div className="rounded-lg border border-dashed border-[var(--line-1)] p-4 text-center">
            {sellsOnShopee(acc.channels) ? (
              <>
                <p className="text-sm font-bold text-[var(--ink-2)]">Sem planilhas importadas</p>
                <p className="mt-1 text-[11px] text-[var(--ink-3)]">
                  Coloque as planilhas do Seller Center na pasta deste cliente no Drive.
                </p>
              </>
            ) : (
              <>
                <p className="text-sm font-bold text-[var(--ink-2)]">Sem dados para {acc.channels.join(", ")}</p>
                <p className="mt-1 text-[11px] text-[var(--ink-3)]">
                  A importação de resultados só existe para a Shopee por enquanto.
                </p>
              </>
            )}
          </div>
        ) : (
          <>
            <div className="flex items-end justify-between gap-4 border-y border-[var(--surface-2)] py-3">
              <div>
                <p className="text-[10px] font-bold uppercase text-[var(--ink-3)]">
                  Vendas pagas · {periodLabel(period, perf)}
                </p>
                <p className="mt-1 text-2xl font-bold tabular text-[var(--ink-1)]">{brl.format(perf.paid)}</p>
                <p className="mt-0.5 text-[10px] tabular text-[var(--ink-3)]">GMV total {brl.format(perf.placed)}</p>
              </div>
              <div className="text-right">
                <p className="text-[10px] font-bold uppercase text-[var(--ink-3)]">{formatBrDate(perf.range.end).slice(0, 5)}</p>
                <p className="mt-1 text-lg font-bold tabular text-[var(--ink-1)]">{brl.format(perf.lastDayPaid)}</p>
                <p
                  className={cn(
                    "text-[10px] font-medium tabular",
                    perf.lastDayVsPrev == null ? "text-[var(--ink-3)]" : toneTextClass(todayTone(perf.lastDayVsPrev)),
                  )}
                >
                  {perf.lastDayVsPrev == null ? "sem dia anterior" : `${plainPct(perf.lastDayVsPrev)} do dia anterior`}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <MiniStat label="Pedidos pagos" value={perf.ordersPaid.toLocaleString("pt-BR")} />
              <MiniStat label="Ticket médio" value={brl.format(perf.avgTicketPaid)} />
              <MiniStat label="Período anterior" value={perf.prevPaid != null ? brl.format(perf.prevPaid) : "—"} />
            </div>

            <div className="rounded-lg bg-[var(--surface-2)] p-3">
              <p className="mb-2 flex items-center gap-1.5 text-[10px] font-bold uppercase text-[var(--ink-3)]">
                <Megaphone className="h-3 w-3" />
                Ads
              </p>
              {perf.ads ? (
                <div className="grid grid-cols-4 gap-2">
                  <MiniStat label="Invest." value={brl.format(perf.ads.spend)} />
                  <MiniStat label="ROAS" value={`${ratio(perf.ads.roas)}x`} />
                  <MiniStat label="ACOS" value={plainPct(perf.ads.acos)} />
                  <MiniStat label="TACOS" value={perf.ads.tacos != null ? plainPct(perf.ads.tacos) : "—"} />
                </div>
              ) : (
                <p className="text-[11px] text-[var(--ink-3)]">
                  {perf.adsHint
                    ? `Relatório de Ads de ${formatBrDate(perf.adsHint.start)} a ${formatBrDate(perf.adsHint.end)} não cabe neste período — escolha "Período" com essas datas para ver.`
                    : "Sem relatório de anúncios dentro deste período."}
                </p>
              )}
            </div>
            <StaleBadge asOf={perf.asOf} />
          </>
        )}
      </CardContent>
    </Card>
  );

  return (
    <Link to="/projects/performance/$accountId" params={{ accountId: String(acc.id) }} className="block !text-inherit">
      {body}
    </Link>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-[9px] font-bold uppercase text-[var(--ink-3)]" title={label}>
        {label}
      </p>
      <p className="mt-0.5 truncate text-xs font-semibold tabular text-[var(--ink-1)]">{value}</p>
    </div>
  );
}

