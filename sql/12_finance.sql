-- الخطوة 12: المالية (المصاريف، حركة الدرج، ملخص المالية). شغّلها كلها مرة وحدة من SQL Editor بـ Supabase.
begin;

create table public.expenses (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops(id) on delete cascade,
  amount numeric(10,2) not null check (amount > 0),
  category text not null check (category in ('rent','salaries','supplies','utilities','maintenance','transport','other')),
  method text not null check (method in ('cash','cliq')),
  note text not null default '' check (char_length(note) <= 300),
  spent_on date not null,
  created_at timestamptz not null default now(),
  created_by uuid not null default auth.uid(),
  voided_at timestamptz,
  voided_by uuid,
  void_reason text check (char_length(void_reason) <= 300)
);
create index expenses_shop_day on public.expenses (shop_id, spent_on);

-- حركة الدرج: رصيد البداية (عدّ المصاري)، إيداع، سحب
create table public.drawer_moves (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops(id) on delete cascade,
  kind text not null check (kind in ('opening','deposit','withdraw')),
  amount numeric(10,2) not null check (amount > 0 or (kind = 'opening' and amount = 0)),
  note text not null default '' check (char_length(note) <= 300),
  created_at timestamptz not null default now(),
  created_by uuid not null default auth.uid()
);
create index drawer_shop_time on public.drawer_moves (shop_id, created_at);

-- صاحب المحل بس. ما في تعديل ولا مسح من التطبيق، والتاريخ والمستخدم بتحطهم القاعدة
alter table public.expenses enable row level security;
alter table public.drawer_moves enable row level security;
create policy "owner reads expenses" on public.expenses for select to authenticated
  using (public.shop_activated(shop_id)
    and shop_id in (select shop_id from public.members where user_id = auth.uid() and role = 'owner'));
create policy "owner adds expenses" on public.expenses for insert to authenticated
  with check (created_by = auth.uid() and public.shop_active(shop_id)
    and spent_on <= (now() at time zone 'Asia/Amman')::date
    and shop_id in (select shop_id from public.members where user_id = auth.uid() and role = 'owner'));
create policy "owner reads drawer" on public.drawer_moves for select to authenticated
  using (public.shop_activated(shop_id)
    and shop_id in (select shop_id from public.members where user_id = auth.uid() and role = 'owner'));
create policy "owner adds drawer" on public.drawer_moves for insert to authenticated
  with check (created_by = auth.uid() and public.shop_active(shop_id)
    and shop_id in (select shop_id from public.members where user_id = auth.uid() and role = 'owner'));
revoke all on public.expenses, public.drawer_moves from anon, authenticated;
grant select on public.expenses, public.drawer_moves to authenticated;
grant insert (shop_id, amount, category, method, note, spent_on) on public.expenses to authenticated;
grant insert (shop_id, kind, amount, note) on public.drawer_moves to authenticated;

-- إلغاء مصروف غلط: بيضل بالسجل مع السبب
create function public.void_expense(expense_id bigint, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  select shop_id into sid from public.members where user_id = auth.uid() and role = 'owner';
  if sid is null or not public.shop_activated(sid) then raise exception 'owner only'; end if;
  if reason is null or length(trim(reason)) = 0 then raise exception 'reason_required'; end if;
  update public.expenses set voided_at = now(), voided_by = auth.uid(), void_reason = trim(reason)
    where id = expense_id and shop_id = sid and voided_at is null;
  if not found then raise exception 'expense_not_found'; end if;
end $$;
revoke execute on function public.void_expense(bigint, text) from public, anon;
grant execute on function public.void_expense(bigint, text) to authenticated;

-- ملخص المالية. period: 'today' أو 'month' أو 'all' (بتوقيت عمّان)
create function public.finance(period text) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare sid uuid; today date; first_day date; start_at timestamptz; opening public.drawer_moves; box numeric;
begin
  select shop_id into sid from public.members where user_id = auth.uid() and role = 'owner';
  if sid is null then raise exception 'owner only'; end if;
  today := (now() at time zone 'Asia/Amman')::date;
  first_day := case period when 'today' then today when 'month' then date_trunc('month', today)::date else date '2000-01-01' end;
  start_at := first_day::timestamp at time zone 'Asia/Amman';

  -- الدرج: آخر رصيد بداية + كل حركة نقدية بعده
  select * into opening from public.drawer_moves where shop_id = sid and kind = 'opening'
    order by created_at desc, id desc limit 1;
  if opening.id is not null then
    box := opening.amount
      + (select coalesce(sum(amount), 0) from public.payments where shop_id = sid and method = 'cash' and paid_at > opening.created_at)
      + (select coalesce(sum(case kind when 'deposit' then amount else -amount end), 0) from public.drawer_moves
           where shop_id = sid and kind <> 'opening' and created_at > opening.created_at)
      - (select coalesce(sum(amount), 0) from public.expenses where shop_id = sid and method = 'cash' and voided_at is null
           and (spent_on > (opening.created_at at time zone 'Asia/Amman')::date
             or (spent_on = (opening.created_at at time zone 'Asia/Amman')::date and created_at > opening.created_at)));
  end if;

  return jsonb_build_object(
    'today_orders', (select count(*) from public.orders where shop_id = sid and status <> 'cancelled'
        and created_at >= today::timestamp at time zone 'Asia/Amman'),
    'late', (select count(*) from public.orders where shop_id = sid and status in ('received','ready') and due_date < today),
    'box', box,
    'cash_in', (select coalesce(sum(amount), 0) from public.payments where shop_id = sid and method = 'cash' and paid_at >= start_at),
    'cliq_in', (select coalesce(sum(amount), 0) from public.payments where shop_id = sid and method = 'cliq' and paid_at >= start_at),
    'deposits', (select coalesce(sum(amount), 0) from public.drawer_moves where shop_id = sid and kind = 'deposit' and created_at >= start_at),
    'withdrawals', (select coalesce(sum(amount), 0) from public.drawer_moves where shop_id = sid and kind = 'withdraw' and created_at >= start_at),
    'cash_expenses', (select coalesce(sum(amount), 0) from public.expenses where shop_id = sid and method = 'cash' and voided_at is null and spent_on >= first_day),
    'cliq_expenses', (select coalesce(sum(amount), 0) from public.expenses where shop_id = sid and method = 'cliq' and voided_at is null and spent_on >= first_day),
    -- الإيرادات حسب القسم: قيمة طلبات الفترة، والخصم موزّع على الأصناف
    'revenue', (
      select coalesce(jsonb_object_agg(cat, amount), '{}'::jsonb) from (
        select cat, round(sum(line * total / lines), 2) as amount from (
          select o.total, x.price * x.qty as line,
                 sum(x.price * x.qty) over (partition by o.id) as lines,
                 coalesce(
                   nullif(x.cat, ''),
                   (select i->>'cat' from public.catalogs c, jsonb_array_elements(c.data->'items') i
                      where c.shop_id = sid and i->>'name' = x.name limit 1),
                   case
                     when x.name like 'سجاد%' then 'سجاد'
                     when x.name in ('قميص','بنطلون','بدلة','عباءة') then 'ملابس'
                     when x.name in ('مقعد كنب','كنبة ثلاثة مقاعد','كنب زاوية') then 'كنب'
                     when x.name in ('غسيل سيارة صغيرة','غسيل سيارة دفع رباعي','غسيل VIP') then 'سيارات'
                   end,
                   'other') as cat
            from public.orders o
            cross join lateral (
              select e->>'name' as name, e->>'cat' as cat,
                     case when jsonb_typeof(e->'price') = 'number' then (e->>'price')::numeric else 0 end as price,
                     case when jsonb_typeof(e->'qty') = 'number' then (e->>'qty')::numeric else 0 end as qty
                from jsonb_array_elements(case when jsonb_typeof(o.items) = 'array' then o.items else '[]'::jsonb end) e
            ) x
            where o.shop_id = sid and o.status <> 'cancelled' and o.created_at >= start_at
        ) l where lines > 0 group by cat
      ) g),
    'order_count', (select count(*) from public.orders where shop_id = sid and status <> 'cancelled' and created_at >= start_at),
    'cancelled_kept', (select coalesce(sum(paid), 0) from public.orders where shop_id = sid and status = 'cancelled' and cancelled_at >= start_at),
    -- الديون: الوضع الحالي، مش حسب الفترة
    'debts', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', customer_name, 'phone', customer_phone,
                  'total', total, 'rest', total - paid, 'date', (created_at at time zone 'Asia/Amman')::date) order by created_at), '[]'::jsonb)
                from public.orders where shop_id = sid and status = 'delivered' and total > paid),
    'active_owed', (select coalesce(sum(total - paid), 0) from public.orders where shop_id = sid and status in ('received','ready')));
end $$;
revoke execute on function public.finance(text) from public, anon;
grant execute on function public.finance(text) to authenticated;

commit;
