-- Dados de desempenho da Shopee importados de planilhas (Seller Center), enquanto a API
-- oficial não está liberada. Escrita só pelo servidor (service role); leitura para quem
-- está logado. Cada importação substitui o mesmo período da mesma conta (não soma).

ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS shopee_username text;
ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS shopee_shop_id text;

-- Registro de cada arquivo processado (alimenta "Atualizado em…" e as mensagens de erro).
CREATE TABLE IF NOT EXISTS public.data_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid REFERENCES public.accounts(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('shop_stats', 'ads', 'desconhecido')),
  file_name text NOT NULL,
  folder_name text,
  period_start date,
  period_end date,
  status text NOT NULL CHECK (status IN ('ok', 'erro', 'ignorado')),
  message text,
  rows_imported integer NOT NULL DEFAULT 0,
  imported_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS data_imports_account_idx ON public.data_imports (account_id, imported_at DESC);

-- Vendas e tráfego dia a dia. basis: 'placed' = pedido feito (GMV), 'paid' = produto pago.
CREATE TABLE IF NOT EXISTS public.shop_daily_metrics (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  metric_date date NOT NULL,
  basis text NOT NULL CHECK (basis IN ('placed', 'paid')),
  sales numeric,
  sales_before_discounts numeric,
  orders integer,
  sales_per_order numeric,
  product_clicks integer,
  visitors integer,
  conversion_rate numeric,
  cancelled_orders integer,
  cancelled_sales numeric,
  refunded_orders integer,
  refunded_sales numeric,
  buyers integer,
  new_buyers integer,
  existing_buyers integer,
  potential_buyers integer,
  repeat_purchase_rate numeric,
  import_id uuid REFERENCES public.data_imports(id) ON DELETE SET NULL,
  PRIMARY KEY (account_id, metric_date, basis)
);

-- Totais do período por origem da venda (anúncios, afiliados, cards, lives, vídeos).
CREATE TABLE IF NOT EXISTS public.shop_period_summaries (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  period_start date NOT NULL,
  period_end date NOT NULL,
  basis text NOT NULL CHECK (basis IN ('placed', 'paid')),
  sales numeric,
  sales_product_cards numeric,
  sales_lives numeric,
  sales_videos numeric,
  sales_affiliate numeric,
  sales_ads numeric,
  import_id uuid REFERENCES public.data_imports(id) ON DELETE SET NULL,
  PRIMARY KEY (account_id, period_start, period_end, basis)
);

-- Ranking de produtos do período.
CREATE TABLE IF NOT EXISTS public.shop_product_metrics (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  period_start date NOT NULL,
  period_end date NOT NULL,
  basis text NOT NULL CHECK (basis IN ('placed', 'paid')),
  item_id text NOT NULL,
  product_name text,
  item_status text,
  sales_share numeric,
  sales numeric,
  impressions bigint,
  clicks bigint,
  orders numeric,
  units numeric,
  ctr numeric,
  conversion_rate numeric,
  sales_per_order numeric,
  buyers integer,
  import_id uuid REFERENCES public.data_imports(id) ON DELETE SET NULL,
  PRIMARY KEY (account_id, period_start, period_end, basis, item_id)
);

-- Relatório de anúncios (CPC) do período: um registro por anúncio.
CREATE TABLE IF NOT EXISTS public.shopee_ads_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  period_start date NOT NULL,
  period_end date NOT NULL,
  position integer,
  ad_name text,
  status text,
  ad_type text,
  product_id text,
  bidding_method text,
  impressions bigint,
  clicks bigint,
  ctr numeric,
  conversions integer,
  direct_conversions integer,
  items_sold integer,
  gmv numeric,
  direct_revenue numeric,
  spend numeric,
  roas numeric,
  acos numeric,
  import_id uuid REFERENCES public.data_imports(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS shopee_ads_items_period_idx ON public.shopee_ads_items (account_id, period_start, period_end);

-- Leitura para qualquer usuário logado (como clients/contratos); sem política de escrita:
-- só o servidor, com a service role, grava.
ALTER TABLE public.data_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shop_daily_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shop_period_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shop_product_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shopee_ads_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Staff can read data_imports" ON public.data_imports FOR SELECT TO authenticated USING (true);
CREATE POLICY "Staff can read shop_daily_metrics" ON public.shop_daily_metrics FOR SELECT TO authenticated USING (true);
CREATE POLICY "Staff can read shop_period_summaries" ON public.shop_period_summaries FOR SELECT TO authenticated USING (true);
CREATE POLICY "Staff can read shop_product_metrics" ON public.shop_product_metrics FOR SELECT TO authenticated USING (true);
CREATE POLICY "Staff can read shopee_ads_items" ON public.shopee_ads_items FOR SELECT TO authenticated USING (true);
