-- "Email do responsável" existia no formulário de cliente mas não tinha coluna,
-- então nunca era gravado. Coluna nova, opcional; não mexe em nenhum dado existente.
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS contact_email text;
