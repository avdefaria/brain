-- A aba de produtos da Shopee tem um ranking por origem da venda (cards do produto, lives,
-- vídeos, afiliados) e o mesmo produto aparece em mais de um. Guarda a origem e a posição.
ALTER TABLE public.shop_product_metrics ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'card';
ALTER TABLE public.shop_product_metrics ADD COLUMN IF NOT EXISTS rank integer;
ALTER TABLE public.shop_product_metrics DROP CONSTRAINT IF EXISTS shop_product_metrics_pkey;
ALTER TABLE public.shop_product_metrics ADD PRIMARY KEY (account_id, period_start, period_end, basis, source, item_id);
