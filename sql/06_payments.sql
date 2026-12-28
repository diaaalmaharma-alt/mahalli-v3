-- الخطوة 6: سجل الدفعات (كاش / كليك) والتقرير اليومي. شغّلها كلها مرة وحدة من SQL Editor بـ Supabase.
begin;

-- طريقة آخر دفعة على الطلب
alter table public.orders add column pay_method text not null default 'cash' check (pay_method in ('cash','cliq'));
grant update (pay_method) on public.orders to authenticated;

create table public.payments (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops(id) on delete cascade,
  order_id bigint not null references public.orders(id) on delete cascade,
  amount numeric(10,2) not null,
  method text not null check (method in ('cash','cliq')),
  paid_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index payments_shop_day on public.payments (shop_id, paid_at);
alter table public.payments enable row level security;
-- صاحب المحل بس بيقرأ، وما حدا بيضيف أو بيعدّل من التطبيق
create policy "owner reads payments" on public.payments for select to authenticated
  using (shop_id in (select shop_id from public.members where user_id = auth.uid() and role = 'owner'));
revoke all on public.payments from anon, authenticated;
grant select on public.payments to authenticated;

-- قاعدة البيانات بتسجّل الدفعة لحالها كل ما يزيد "المدفوع"
create function public.log_payment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare diff numeric(10,2);
begin
  if tg_op = 'INSERT' then diff := new.paid; else diff := new.paid - old.paid; end if;
  if diff <> 0 then
    insert into public.payments (shop_id, order_id, amount, method)
    values (new.shop_id, new.id, diff, new.pay_method);
  end if;
  return new;
end $$;
create trigger orders_log_payment after insert or update of paid on public.orders
  for each row execute function public.log_payment();

-- الدفعات القديمة: بتاريخ إنشاء الطلب، وعلى أساس إنها كاش
insert into public.payments (shop_id, order_id, amount, method, paid_at, created_by)
  select shop_id, id, paid, 'cash', created_at, created_by from public.orders where paid > 0;

-- التقرير اليومي (بتوقيت عمّان)
create function public.daily_report() returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare sid uuid; today date; start_at timestamptz;
begin
  select shop_id into sid from public.members where user_id = auth.uid() and role = 'owner';
  if sid is null then raise exception 'owner only'; end if;
  today := (now() at time zone 'Asia/Amman')::date;
  start_at := today::timestamp at time zone 'Asia/Amman';
  return jsonb_build_object(
    'orders', (select count(*) from public.orders where shop_id = sid and created_at >= start_at),
    'cash', (select coalesce(sum(amount), 0) from public.payments where shop_id = sid and method = 'cash' and paid_at >= start_at),
    'cliq', (select coalesce(sum(amount), 0) from public.payments where shop_id = sid and method = 'cliq' and paid_at >= start_at),
    'owed', (select coalesce(sum(total - paid), 0) from public.orders where shop_id = sid),
    'late', (select count(*) from public.orders where shop_id = sid and due_date < today and status <> 'delivered'));
end $$;
revoke execute on function public.daily_report() from public, anon;
grant execute on function public.daily_report() to authenticated;

commit;
