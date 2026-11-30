-- Razão social separada do nome do cliente/conta. O nome (clients.name) passa a ser
-- o que controla o cliente no dia a dia (ex.: "COZZI CASA"); a razão social e o CNPJ
-- podem se repetir entre clientes. Copia o nome atual para não perder nada.
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS legal_name text;
UPDATE public.clients SET legal_name = name WHERE legal_name IS NULL;
