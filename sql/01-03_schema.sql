-- الخطوات 1 و2 و3: تشغّلت قبل على Supabase. للقراءة والمرجع فقط، لا تعيد تشغيلها.
create table public.shops (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  created_at timestamptz not null default now()
);
create table public.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  shop_id uuid not null references public.shops(id) on delete cascade,
  role text not null check (role in ('owner','staff'))
);
alter table public.shops enable row level security;
alter table public.members enable row level security;
create policy "read own membership" on public.members
  for select to authenticated using (user_id = auth.uid());
create policy "read own shop" on public.shops
  for select to authenticated
  using (id in (select shop_id from public.members where user_id = auth.uid()));
create function public.create_shop(shop_name text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare new_id uuid;
begin
  if auth.uid() is null then raise exception 'login required'; end if;
  insert into public.shops (name) values (shop_name) returning id into new_id;
  insert into public.members (user_id, shop_id, role) values (auth.uid(), new_id, 'owner');
  return new_id;
end $$;
revoke execute on function public.create_shop(text) from public, anon;
grant execute on function public.create_shop(text) to authenticated;
grant select on public.shops, public.members to authenticated;

create table public.orders (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops(id) on delete cascade,
  customer_name text not null check (length(trim(customer_name)) > 0),
  customer_phone text not null,
  items jsonb not null,
  discount numeric(10,2) not null default 0 check (discount >= 0),
  total numeric(10,2) not null check (total >= 0),
  paid numeric(10,2) not null default 0 check (paid >= 0 and paid <= total),
  status text not null default 'received',
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.orders enable row level security;
create policy "members read orders" on public.orders for select to authenticated
  using (shop_id in (select shop_id from public.members where user_id = auth.uid()));
create policy "members add orders" on public.orders for insert to authenticated
  with check (created_by = auth.uid()
    and shop_id in (select shop_id from public.members where user_id = auth.uid()));
grant select, insert on public.orders to authenticated;

alter table public.orders add constraint orders_status_check
  check (status in ('received','ready','delivered'));
create policy "members update orders" on public.orders for update to authenticated
  using (shop_id in (select shop_id from public.members where user_id = auth.uid()))
  with check (shop_id in (select shop_id from public.members where user_id = auth.uid()));
grant update (status, paid) on public.orders to authenticated;
