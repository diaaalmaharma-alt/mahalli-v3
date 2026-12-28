-- الخطوة 4: أسعار وأصناف كل محل. شغّلها مرة وحدة من SQL Editor بـ Supabase.
create table public.catalogs (
  shop_id uuid primary key references public.shops(id) on delete cascade,
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 50000),
  updated_at timestamptz not null default now()
);
alter table public.catalogs enable row level security;

-- كل أعضاء المحل بيقرأوا الأسعار
create policy "members read catalog" on public.catalogs for select to authenticated
  using (shop_id in (select shop_id from public.members where user_id = auth.uid()));
-- صاحب المحل بس بيضيف ويعدّل
create policy "owner adds catalog" on public.catalogs for insert to authenticated
  with check (shop_id in (select shop_id from public.members where user_id = auth.uid() and role = 'owner'));
create policy "owner updates catalog" on public.catalogs for update to authenticated
  using (shop_id in (select shop_id from public.members where user_id = auth.uid() and role = 'owner'))
  with check (shop_id in (select shop_id from public.members where user_id = auth.uid() and role = 'owner'));

revoke all on public.catalogs from anon, authenticated;
grant select, insert, update on public.catalogs to authenticated;
