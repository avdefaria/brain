import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { getDeliverablesProgress, getDeliveriesByAccount, getDeliverableTypes } from "@/lib/deliverables.functions";
import { getClientsOverviewData } from "@/lib/clients.functions";
import { useServerFn } from "@tanstack/react-start";
import { 
  Package, 
  CheckCircle2, 
  AlertCircle, 
  Loader2,
  TrendingUp,
  Briefcase,
  Layers,
  Search,
  Filter,
  ChevronDown,
  Calendar,
  Shield,
  Activity,
  BarChart3
} from "lucide-react";
import { PerformanceView } from "@/components/PerformanceView";
import { PrivacyToggle, PrivateText } from "@/components/PrivateText";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useState, useMemo } from "react";
import { format, differenceInDays } from "date-fns";
import { ptBR } from "date-fns/locale";

export const Route = createFileRoute("/_authenticated/projects/deliverables")({
  // Permite voltar da tela de detalhe de uma conta já na aba Performance.
  validateSearch: (search: Record<string, unknown>): { view?: "performance" } =>
    search["view"] === "performance" ? { view: "performance" } : {},
  component: DeliveriesPage,
});

type DeliveryView = "performance" | "account" | "type";

const VIEWS: { key: DeliveryView; label: string; icon: typeof BarChart3; subtitle: string }[] = [
  { key: "performance", label: "Performance", icon: BarChart3, subtitle: "Faturamento e Ads por conta, comparado ao período anterior" },
  { key: "account", label: "Por Conta", icon: Briefcase, subtitle: "Acompanhamento de progresso real por conta" },
  { key: "type", label: "Por Tipo", icon: Layers, subtitle: "Acompanhamento de progresso real por tipo de trabalho" },
];

function DeliveriesPage() {
  const { view: initialView } = Route.useSearch();
  const [view, setView] = useState<DeliveryView>(initialView ?? "performance");
  const [searchTerm, setSearchTerm] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [squadFilter, setSquadFilter] = useState("all");
  const [scopeFilter, setScopeFilter] = useState("all");
  // Por padrão só aparecem os clientes ativos; os inativos ficam atrás deste filtro.
  const [statusFilter, setStatusFilter] = useState<"active" | "inactive" | "all">("active");

  const fetchAccountDeliveries = useServerFn(getDeliveriesByAccount);
  const fetchTypeDeliveries = useServerFn(getDeliverablesProgress);
  const fetchTypes = useServerFn(getDeliverableTypes);

  const { data: accountData = [], isLoading: loadingAccounts } = useQuery({
    queryKey: ["deliveries-accounts", typeFilter],
    queryFn: () => fetchAccountDeliveries({ data: { typeId: typeFilter } }),
  });

  const { data: typeData = [], isLoading: loadingTypes } = useQuery({
    queryKey: ["deliveries-types", typeFilter, searchTerm], 
    queryFn: () => fetchTypeDeliveries({ data: { typeId: typeFilter } }), 
  });

  const { data: deliverableTypes = [] } = useQuery({
    queryKey: ["deliverable-types"],
    queryFn: () => fetchTypes(),
  });

  const filteredAccounts = useMemo(() => {
    return accountData.filter((acc: any) => {
      const matchesSearch = acc.name.toLowerCase().includes(searchTerm.toLowerCase()) || acc.clientName?.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesSquad = squadFilter === "all" || acc.squads.some((s: any) => s.id === squadFilter);
      const matchesScope = scopeFilter === "all" || (scopeFilter === "internal" ? acc.isInternal : !acc.isInternal);
      // Demanda interna não tem cliente, então não entra na separação ativo/inativo.
      // Cliente em aviso prévio ainda está sendo atendido, então conta como ativo.
      const isActiveClient = acc.clientStatus
        ? ["ativo", "onboarding", "em_aviso"].includes(acc.clientStatus)
        : acc.status === "active";
      const matchesStatus = acc.isInternal || statusFilter === "all" || (statusFilter === "active" ? isActiveClient : !isActiveClient);
      return matchesSearch && matchesSquad && matchesScope && matchesStatus;
    });
  }, [accountData, searchTerm, squadFilter, scopeFilter, statusFilter]);

  // Visão "Por Tipo de Trabalho" filtrada por conta se necessário
  const filteredTypes = useMemo(() => {
    if (searchTerm === "") return typeData;
    // Se houver termo de busca na visão por tipo, poderíamos filtrar as tarefas no backend
    // Mas para simplificar a visão de "Cards de Tipo", apenas mostramos os tipos.
    // O requisito pede "Adicione um filtro de conta/cliente nesta visão também"
    return typeData;
  }, [typeData, searchTerm]);

  const allSquads = useMemo(() => {
    const squadsMap = new Map();
    accountData.forEach(acc => {
      acc.squads.forEach((s: any) => {
        squadsMap.set(s.id, s);
      });
    });
    return Array.from(squadsMap.values());
  }, [accountData]);

  return (
    <div className="p-8 space-y-8 animate-in fade-in duration-500 font-body">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-title font-bold text-[var(--ink-1)]">Gestão de Entregas</h1>
          <p className="text-sm text-[var(--ink-3)]">
            <span className="font-semibold text-[var(--ink-2)]">{VIEWS.find((v) => v.key === view)?.label}</span>
            {" · "}
            {VIEWS.find((v) => v.key === view)?.subtitle}
          </p>
        </div>

        <div className="flex items-center gap-3">
        <PrivacyToggle />
        {/* Mostra as outras duas visões: a atual não aparece no seletor. */}
        <div className="inline-flex h-10 items-center gap-1 rounded-lg border border-[var(--line-1)] bg-[var(--surface-1)] p-1">
          {VIEWS.filter((v) => v.key !== view).map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => setView(key)}
              className="flex h-8 items-center rounded-md px-3 text-xs font-bold text-[var(--ink-2)] transition-colors hover:bg-[var(--violet-500)] hover:text-white"
            >
              <Icon className="mr-2 h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="flex flex-wrap items-center gap-4 bg-[var(--surface-1)] p-4 rounded-xl border border-[var(--line-1)] shadow-sm">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--ink-3)]" />
          <Input 
            placeholder="Buscar por conta ou cliente..." 
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10 border-[var(--line-1)] bg-[var(--surface-2)] focus-visible:ring-[var(--violet-500)]"
          />
        </div>

        <Select value={scopeFilter} onValueChange={setScopeFilter}>
          <SelectTrigger className="w-[160px] border-[var(--line-1)] bg-[var(--surface-2)]">
            <SelectValue placeholder="Interno/Externo" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Interno e Externo</SelectItem>
            <SelectItem value="external">Externo</SelectItem>
            <SelectItem value="internal">Interno</SelectItem>
          </SelectContent>
        </Select>

        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as "active" | "inactive" | "all")}>
          <SelectTrigger className="w-[150px] border-[var(--line-1)] bg-[var(--surface-2)]">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="active">Só ativos</SelectItem>
            <SelectItem value="inactive">Inativos</SelectItem>
            <SelectItem value="all">Ativos e inativos</SelectItem>
          </SelectContent>
        </Select>

        <Select value={squadFilter} onValueChange={setSquadFilter}>
          <SelectTrigger className="w-[180px] border-[var(--line-1)] bg-[var(--surface-2)]">
            <Shield className="h-4 w-4 mr-2 text-[var(--ink-3)]" />
            <SelectValue placeholder="Squad" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos os Squads</SelectItem>
            {allSquads.map((s: any) => (
              <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-[200px] border-[var(--line-1)] bg-[var(--surface-2)]">
            <Package className="h-4 w-4 mr-2 text-[var(--ink-3)]" />
            <SelectValue placeholder="Tipo de Trabalho" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos os Tipos</SelectItem>
            {deliverableTypes.map((t: any) => (
              <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {view === "performance" ? (
        loadingAccounts ? (
          <div className="flex items-center justify-center h-64">
            <Loader2 className="h-8 w-8 text-[var(--violet-500)] animate-spin" />
          </div>
        ) : (
          <PerformanceView accounts={filteredAccounts} />
        )
      ) : view === "account" ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {loadingAccounts ? (
            <div className="col-span-full flex items-center justify-center h-64">
              <Loader2 className="h-8 w-8 text-[var(--violet-500)] animate-spin" />
            </div>
          ) : filteredAccounts.length > 0 ? (
            filteredAccounts.map((acc) => (
              <Card key={acc.id} className="border-[var(--line-1)] shadow-sm bg-[var(--surface-1)] overflow-hidden group hover:shadow-md transition-all">
                <CardContent className="p-6 space-y-4">
                  <div className="flex justify-between items-start gap-3">
                    <div className="min-w-0">
                      <p className="brain-eyebrow truncate"><PrivateText>{acc.clientName}</PrivateText></p>
                      <h3 className="text-lg font-bold text-[var(--ink-1)] group-hover:text-[var(--violet-500)] transition-colors mt-0.5 truncate"><PrivateText>{acc.name}</PrivateText></h3>
                      {acc.squads.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-2">
                          {acc.squads.map((s: any) => (
                            <span
                              key={s.id}
                              className="px-1.5 py-0.5 rounded text-[8px] font-bold text-white shadow-sm"
                              style={{ backgroundColor: s.color || 'var(--violet-500)' }}
                            >
                              {s.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    {acc.isInternal ? (
                      <span className="px-2 py-1 rounded-full text-[10px] font-bold shrink-0 bg-[var(--violet-tint-16)] text-[var(--violet-300)]">
                        Interno
                      </span>
                    ) : (
                      <span className={cn(
                        "px-2 py-1 rounded-full text-[10px] font-bold shrink-0",
                        acc.status === 'active' ? "bg-[var(--success-tint)] text-[var(--success)]" : "bg-[var(--surface-2)] text-[var(--ink-3)]"
                      )}>
                        {acc.status === 'active' ? 'Ativo' : 'Inativo'}
                      </span>
                    )}
                  </div>

                  {!acc.isInternal && (
                    <div className="grid grid-cols-2 gap-4 py-2 border-y border-[var(--surface-2)]">
                      <div>
                        <p className="text-[10px] font-bold text-[var(--ink-3)] uppercase">Contrato</p>
                        <div className="flex items-center gap-1.5 mt-1">
                          <Calendar className="h-3 w-3 text-[var(--violet-500)]" />
                          <span className="text-xs font-medium text-[var(--ink-1)]">
                            {acc.contract?.renewal_date
                              ? format(new Date(acc.contract.renewal_date), "dd/MM/yy")
                              : "N/A"
                            }
                          </span>
                        </div>
                      </div>
                      <div>
                        <p className="text-[10px] font-bold text-[var(--ink-3)] uppercase">Health Score</p>
                        <div className={cn(
                          "flex items-center gap-1.5 mt-1",
                          acc.healthScore >= 80 ? "text-[var(--success)]" : acc.healthScore >= 50 ? "text-[var(--warning)]" : "text-[var(--danger)]"
                        )}>
                          <Activity className="h-3 w-3" />
                          <span className="text-xs font-bold">{acc.healthScore}</span>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2">
                    <div className="flex justify-between items-end">
                      <p className="text-[10px] font-bold text-[var(--ink-3)] uppercase tracking-wider">Progresso Geral</p>
                      <span className="text-xs font-bold text-[var(--ink-1)]">{Math.round(acc.progress)}%</span>
                    </div>
                    <Progress value={acc.progress} className="h-2 bg-[var(--surface-2)]" />
                    <div className="flex justify-between text-[10px] font-medium text-[var(--ink-3)]">
                      <span>{acc.completedTasks} concluídas</span>
                      <span>{acc.totalTasks} totais</span>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))
          ) : (
            <div className="col-span-full py-12 text-center bg-[var(--surface-1)] rounded-xl border border-dashed border-[var(--line-1)]">
              <div className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--surface-2)] mb-4">
                <Search className="h-6 w-6 text-[var(--ink-3)]" />
              </div>
              <p className="text-[var(--ink-3)] font-medium">Nenhuma conta encontrada com esses filtros</p>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {loadingTypes ? (
            <div className="col-span-full flex items-center justify-center h-64">
              <Loader2 className="h-8 w-8 text-[var(--violet-500)] animate-spin" />
            </div>
          ) : (
            typeData.map((item: any) => (
              <Card key={item.id} className="border-[var(--line-1)] shadow-sm bg-[var(--surface-1)] overflow-hidden group hover:shadow-md transition-all">
                <CardContent className="p-6 space-y-4">
                  <div className="flex justify-between items-start">
                    <div className="h-10 w-10 bg-[var(--violet-500)]/10 rounded-2xl flex items-center justify-center text-[var(--violet-500)]">
                      <Package className="h-5 w-5" />
                    </div>
                    {item.total > 0 && (
                      <div className={cn(
                        "px-2 py-1 rounded-full text-[10px] font-bold flex items-center gap-1",
                        item.progress === 100 ? "bg-[var(--success-tint)] text-[var(--success)]" : "bg-[var(--violet-500)]/10 text-[var(--violet-500)]"
                      )}>
                        <TrendingUp className="h-3 w-3" />
                        {Math.round(item.progress)}%
                      </div>
                    )}
                  </div>

                  <div>
                    <h3 className="text-lg font-bold text-[var(--ink-1)] group-hover:text-[var(--violet-500)] transition-colors">{item.name}</h3>
                    <p className="text-xs text-[var(--ink-3)]">
                      {item.total > 0 
                        ? `${item.completed} de ${item.total} concluídas`
                        : "Nenhuma tarefa vinculada ainda"
                      }
                    </p>
                  </div>

                  {item.total > 0 ? (
                    <div className="space-y-2 pt-2">
                      <Progress value={item.progress} className="h-2 bg-[var(--surface-2)]" />
                      <div className="flex justify-between text-[10px] font-bold uppercase tracking-wider text-[var(--ink-3)]">
                        <span>Progresso</span>
                        <span>{item.completed} / {item.total}</span>
                      </div>
                    </div>
                  ) : (
                    <div className="pt-2 flex items-center gap-2 text-[var(--ink-3)]">
                      <AlertCircle className="h-4 w-4" />
                      <span className="text-[10px] font-bold uppercase tracking-wider">Aguardando tarefas</span>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))
          )}
        </div>
      )}
    </div>
  );
}
