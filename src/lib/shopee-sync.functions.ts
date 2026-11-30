import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Botão "Atualizar" da Gestão de Entregas: busca no Google Drive as planilhas novas das
// pastas de cliente e importa. Só admin ou líder; o servidor confere, não só a tela.
export const syncShopeeSpreadsheets = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const supabase = context.supabase as any;
    const { data: roleRow } = await supabase.from("user_roles").select("role").eq("user_id", context.userId).maybeSingle();
    const role = (roleRow as any)?.role;
    if (role !== "admin" && role !== "leader") {
      throw new Error("Apenas administradores e líderes podem atualizar as planilhas.");
    }

    const scriptUrl = process.env["GOOGLE_SYNC_URL"];
    const scriptKey = process.env["GOOGLE_SYNC_KEY"];
    const supabaseUrl = process.env["SUPABASE_URL"];
    const serviceRoleKey = process.env["SUPABASE_SERVICE_ROLE_KEY"];
    if (!scriptUrl || !scriptKey) {
      throw new Error("A ligação com o Google Drive ainda não foi configurada neste servidor (GOOGLE_SYNC_URL e GOOGLE_SYNC_KEY).");
    }
    if (!supabaseUrl || !serviceRoleKey) throw new Error("Integração não configurada.");

    const { runSync, realDeps } = await import("./shopee-sync.server");
    return runSync(realDeps({ scriptUrl, scriptKey, supabaseUrl, serviceRoleKey }));
  });
