alter table public.invoices
  add column if not exists closing_date text,
  add column if not exists due_date text,
  add column if not exists data_quality text not null default 'parcial';

alter table public.transactions
  add column if not exists purchase_date text;
