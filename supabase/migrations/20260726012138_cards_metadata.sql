alter table public.cards
  add column if not exists brand text,
  add column if not exists last_four text,
  add column if not exists color text;

grant select, insert, update, delete on table public.cards to authenticated;

drop policy if exists "Usuários podem gerenciar seus próprios cartões" on public.cards;
create policy "Usuários podem gerenciar seus próprios cartões"
  on public.cards
  for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create index if not exists idx_cards_user_id on public.cards(user_id);
