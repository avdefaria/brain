import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import type { PeriodPreset, Range } from "@/lib/performance-real";

export type PeriodState = { preset: PeriodPreset; custom: Range | null };

const STORAGE_KEY = "brain:performance-period";
const DEFAULT_STATE: PeriodState = { preset: "30d", custom: null };

const OPTIONS: { value: PeriodPreset; label: string }[] = [
  { value: "today", label: "Hoje" },
  { value: "7d", label: "7 dias" },
  { value: "30d", label: "30 dias" },
  { value: "custom", label: "Período" },
];

// Lembra a escolha neste navegador; se o armazenamento falhar, segue sem lembrar.
export function usePeriodState(): [PeriodState, (next: PeriodState) => void] {
  const [state, setState] = useState<PeriodState>(DEFAULT_STATE);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as PeriodState;
      if (OPTIONS.some((o) => o.value === parsed.preset)) setState({ preset: parsed.preset, custom: parsed.custom ?? null });
    } catch {
      /* sem armazenamento: usa o padrão */
    }
  }, []);

  const update = (next: PeriodState) => {
    setState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* ignora */
    }
  };
  return [state, update];
}

export function PeriodFilter({
  value,
  onChange,
  defaultCustom,
}: {
  value: PeriodState;
  onChange: (next: PeriodState) => void;
  // Sugestão para o "Período" quando ainda não há datas: normalmente o mês do último dado.
  defaultCustom?: Range | null;
}) {
  const select = (preset: PeriodPreset) => {
    if (preset === "custom") onChange({ preset, custom: value.custom ?? defaultCustom ?? null });
    else onChange({ preset, custom: value.custom });
  };
  const setDate = (field: "start" | "end", date: string) => {
    const base = value.custom ?? defaultCustom ?? { start: date, end: date };
    onChange({ preset: "custom", custom: { ...base, [field]: date } });
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="inline-flex rounded-full border border-[var(--line-1)] bg-[var(--surface-1)] p-1">
        {OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() => select(o.value)}
            className={cn(
              "rounded-full px-4 py-1.5 text-xs font-bold transition-colors",
              value.preset === o.value
                ? "bg-[var(--violet-500)] text-white"
                : "text-[var(--ink-3)] hover:text-[var(--ink-1)]",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
      {value.preset === "custom" && (
        <div className="flex items-center gap-2 text-xs text-[var(--ink-3)]">
          <input
            type="date"
            value={value.custom?.start ?? ""}
            onChange={(e) => e.target.value && setDate("start", e.target.value)}
            className="h-9 rounded-full border border-[var(--line-1)] bg-[var(--surface-1)] px-3 text-xs text-[var(--ink-1)]"
            aria-label="Data inicial"
          />
          <span>até</span>
          <input
            type="date"
            value={value.custom?.end ?? ""}
            onChange={(e) => e.target.value && setDate("end", e.target.value)}
            className="h-9 rounded-full border border-[var(--line-1)] bg-[var(--surface-1)] px-3 text-xs text-[var(--ink-1)]"
            aria-label="Data final"
          />
        </div>
      )}
    </div>
  );
}
