import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { getClientDeletionImpact, deleteClient } from "@/lib/clients.functions";

// Exclusão definitiva de cliente: mostra o que será apagado junto e só libera
// o botão depois de digitar o nome do cliente. Quem já usa esta janela:
// detalhe do cliente e menu de ações da lista.
export function DeleteClientDialog({
  clientId,
  clientName,
  open,
  onOpenChange,
  onDeleted,
}: {
  clientId: string;
  clientName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void;
}) {
  const queryClient = useQueryClient();
  const fetchImpact = useServerFn(getClientDeletionImpact);
  const deleteFn = useServerFn(deleteClient);
  const [confirm, setConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);

  const { data: impact } = useQuery({
    queryKey: ["client-deletion-impact", clientId],
    queryFn: () => fetchImpact({ data: clientId }),
    enabled: open,
  });

  const nameMatches = confirm.trim().toLowerCase() === clientName.trim().toLowerCase();

  const handleDelete = async () => {
    setDeleting(true);
    try {
      const res = await deleteFn({ data: { id: clientId, confirmName: confirm } });
      toast.success(`Cliente "${res.name}" excluído`);
      queryClient.invalidateQueries();
      setConfirm("");
      onOpenChange(false);
      onDeleted();
    } catch (e: any) {
      toast.error(e?.message || "Erro ao excluir cliente");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (deleting) return;
        if (!o) setConfirm("");
        onOpenChange(o);
      }}
    >
      <DialogContent className="sm:max-w-md rounded-2xl border-[var(--line-1)]">
        <DialogHeader>
          <DialogTitle className="font-title font-bold text-[var(--danger)]">Excluir cliente definitivamente</DialogTitle>
          <DialogDescription className="text-xs text-[var(--ink-3)]">
            Isso não pode ser desfeito. Tudo o que está ligado a "{clientName}" será apagado junto.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          {(impact?.items?.length ?? 0) > 0 ? (
            <ul className="text-sm text-[var(--ink-1)] space-y-1">
              {impact!.items.map((i) => (
                <li key={i.label} className="flex justify-between border-b border-[var(--surface-2)] pb-1">
                  <span>{i.label}</span>
                  <span className="font-bold">{i.count}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-[var(--ink-3)]">Nenhum registro ligado a este cliente.</p>
          )}
          {(impact?.paidReceivables ?? 0) > 0 && (
            <p className="text-xs font-bold text-[var(--danger)]">
              Atenção: {impact!.paidReceivables} recebível(is) já pago(s) serão apagados e o histórico financeiro some.
            </p>
          )}
          <Label className="text-xs font-bold text-[var(--ink-3)] uppercase">Digite o nome do cliente para confirmar</Label>
          <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={clientName} className="border-[var(--line-1)] rounded-xl" />
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" className="rounded-full border-[var(--line-1)] text-[var(--ink-3)]" onClick={() => onOpenChange(false)} disabled={deleting}>Cancelar</Button>
          <Button
            className="rounded-full bg-[var(--danger)] hover:bg-[var(--danger)]/90 text-white"
            onClick={handleDelete}
            disabled={deleting || !nameMatches || !impact?.canDelete}
          >
            {deleting ? "Excluindo..." : "Excluir definitivamente"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
