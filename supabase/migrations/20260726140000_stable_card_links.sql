alter table public.transactions
  add column if not exists card_id text;

alter table public.invoices
  add column if not exists card_ref_id text;

create index if not exists idx_transactions_user_card
  on public.transactions(user_id, card_id);

create index if not exists idx_invoices_user_card_ref
  on public.invoices(user_id, card_ref_id);

update public.transactions t
set card_id = c.id
from public.cards c
where t.user_id = c.user_id
  and lower(t.account_id) = lower(c.name)
  and t.card_id is null;

update public.invoices i
set card_ref_id = c.id
from public.cards c
where i.user_id = c.user_id
  and lower(i.card_id) = lower(c.name)
  and i.card_ref_id is null;
