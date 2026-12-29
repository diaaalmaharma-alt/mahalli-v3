-- الخطوة 11: إلغاء الطلب (للمالك، مع سبب، دون مسح). شغّلها كلها مرة وحدة من SQL Editor بـ Supabase.
begin;

alter table public.orders
  add column cancel_reason text check (char_length(cancel_reason) <= 300),
  add column cancelled_at timestamptz,
  add column cancelled_by uuid;
alter table public.orders drop constraint orders_status_check;
alter table public.orders add constraint orders_status_check
  check (status in ('received','ready','delivered','cancelled'));
-- لا يوجد طلب ملغى دون سبب ووقت (ولا يمكن للتطبيق كتابتهما مباشرة)
alter table public.orders add constraint orders_cancel_check
  check (status <> 'cancelled' or (cancel_reason is not null and length(trim(cancel_reason)) > 0 and cancelled_at is not null));

-- الطلب الملغى لا يتعدّل، ولا يُنشأ طلب ملغى من البداية
create function public.guard_cancelled() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if old.status = 'cancelled' then raise exception 'order_cancelled'; end if;
  elsif new.status = 'cancelled' or new.cancelled_at is not null or new.cancel_reason is not null then
    raise exception 'order_cancelled';
  end if;
  return new;
end $$;
create trigger orders_guard_cancelled before insert or update on public.orders
  for each row execute function public.guard_cancelled();

-- refund: 'cash' أو 'cliq' إذا رجع المبلغ للزبون، و null إذا بقي مقبوضاً
create function public.cancel_order(order_id bigint, reason text, refund text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid; o public.orders;
begin
  select shop_id into sid from public.members where user_id = auth.uid() and role = 'owner';
  if sid is null or not public.shop_activated(sid) then raise exception 'owner only'; end if;
  if reason is null or length(trim(reason)) = 0 then raise exception 'reason_required'; end if;
  if refund is not null and refund not in ('cash','cliq') then raise exception 'bad_refund'; end if;
  select * into o from public.orders where id = order_id and shop_id = sid for update;
  if not found then raise exception 'order_not_found'; end if;
  if o.status = 'cancelled' then raise exception 'order_cancelled'; end if;
  -- الترجيع يُسجَّل دفعةً سالبة تلقائياً (trigger الدفعات)
  if refund is not null and o.paid > 0 then
    update public.orders set paid = 0, pay_method = refund where id = o.id;
  end if;
  update public.orders set status = 'cancelled', cancel_reason = trim(reason),
    cancelled_at = now(), cancelled_by = auth.uid() where id = o.id;
end $$;
revoke execute on function public.cancel_order(bigint, text, text) from public, anon;
grant execute on function public.cancel_order(bigint, text, text) to authenticated;

-- التقرير لا يحسب الملغى
create or replace function public.daily_report() returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare sid uuid; today date; start_at timestamptz;
begin
  select shop_id into sid from public.members where user_id = auth.uid() and role = 'owner';
  if sid is null then raise exception 'owner only'; end if;
  today := (now() at time zone 'Asia/Amman')::date;
  start_at := today::timestamp at time zone 'Asia/Amman';
  return jsonb_build_object(
    'orders', (select count(*) from public.orders where shop_id = sid and created_at >= start_at and status <> 'cancelled'),
    'cash', (select coalesce(sum(amount), 0) from public.payments where shop_id = sid and method = 'cash' and paid_at >= start_at),
    'cliq', (select coalesce(sum(amount), 0) from public.payments where shop_id = sid and method = 'cliq' and paid_at >= start_at),
    'owed', (select coalesce(sum(total - paid), 0) from public.orders where shop_id = sid and status <> 'cancelled'),
    'late', (select count(*) from public.orders where shop_id = sid and due_date < today and status in ('received','ready')));
end $$;

commit;
