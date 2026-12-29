-- الخطوة 15: تعديل الطلب بعد حفظه (للمالك والموظف)، مع سجل للمالك. تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
begin;

alter table public.orders add column edited_at timestamptz;

-- سجل التعديلات: الطلب قبل وبعد. لا يُقرأ إلا من خلال order_history، ولا يُعدَّل ولا يُمسح من التطبيق
create table public.order_edits (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops(id) on delete cascade,
  order_id bigint not null references public.orders(id) on delete cascade,
  before jsonb not null,
  after jsonb not null,
  edited_at timestamptz not null default now(),
  edited_by uuid not null default auth.uid()
);
create index order_edits_order on public.order_edits (order_id);
create index order_edits_shop on public.order_edits (shop_id);
alter table public.order_edits enable row level security;
revoke all on public.order_edits from anon, authenticated;

-- المجموع تحسبه القاعدة وليس التطبيق.
-- refund: 'cash' أو 'cliq' إذا صار المجموع أقل من المدفوع وأعاد المالك الفرق للزبون
create function public.edit_order(order_id bigint, new_name text, new_phone text, new_items jsonb,
  new_discount numeric, refund text default null) returns numeric
language plpgsql security definer set search_path = '' as $$
declare m public.members; o public.orders; clean jsonb; sub numeric; disc numeric; new_total numeric; old_data jsonb; new_data jsonb;
begin
  select * into m from public.members where user_id = auth.uid();
  if m.user_id is null or not public.shop_activated(m.shop_id) then raise exception 'permission denied'; end if;
  select * into o from public.orders where id = edit_order.order_id and shop_id = m.shop_id for update;
  if not found then raise exception 'order_not_found'; end if;
  if o.status not in ('received','ready') then raise exception 'order_closed'; end if;
  if length(trim(coalesce(new_name, ''))) not between 1 and 200 or coalesce(new_phone, '') !~ '^[0-9]{9,17}$' then
    raise exception 'bad_customer'; end if;

  if new_items is null or jsonb_typeof(new_items) <> 'array' then raise exception 'bad_items'; end if;
  if jsonb_array_length(new_items) not between 1 and 200 then raise exception 'bad_items'; end if;
  if exists (select 1 from jsonb_array_elements(new_items) e
      where jsonb_typeof(e) <> 'object'
        or jsonb_typeof(e->'name') is distinct from 'string' or length(trim(e->>'name')) not between 1 and 100
        or jsonb_typeof(e->'price') is distinct from 'number'
        or jsonb_typeof(e->'qty') is distinct from 'number') then raise exception 'bad_items'; end if;
  if exists (select 1 from jsonb_array_elements(new_items) e
      where (e->>'price')::numeric < 0 or (e->>'qty')::numeric <= 0) then raise exception 'bad_items'; end if;
  -- نحفظ الحقول المعروفة فقط
  select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('name', trim(e->>'name'), 'price', e->'price', 'qty', e->'qty',
           'cat', e->'cat', 'l', e->'l', 'w', e->'w')) order by n),
         sum(round((e->>'price')::numeric * (e->>'qty')::numeric, 2))
    into clean, sub from jsonb_array_elements(new_items) with ordinality as x(e, n);
  disc := least(sub, greatest(0, round(coalesce(new_discount, 0), 2)));
  new_total := sub - disc;

  if new_total < o.paid then
    if m.role <> 'owner' then raise exception 'total_below_paid'; end if;
    if refund is null or refund not in ('cash','cliq') then raise exception 'refund_required'; end if;
  end if;

  old_data := jsonb_build_object('name', o.customer_name, 'phone', o.customer_phone, 'items', o.items,
    'discount', o.discount, 'total', o.total, 'paid', o.paid);
  new_data := jsonb_build_object('name', trim(new_name), 'phone', new_phone, 'items', clean,
    'discount', disc, 'total', new_total, 'paid', least(o.paid, new_total));
  if old_data = new_data then return o.total; end if;

  -- إعادة الفرق تُسجَّل دفعةً سالبة تلقائياً (trigger الدفعات)
  update public.orders set customer_name = trim(new_name), customer_phone = new_phone, items = clean,
    discount = disc, total = new_total, paid = least(o.paid, new_total),
    pay_method = case when new_total < o.paid then refund else o.pay_method end, edited_at = now()
    where id = o.id;
  insert into public.order_edits (shop_id, order_id, before, after) values (o.shop_id, o.id, old_data, new_data);
  return new_total;
end $$;
revoke execute on function public.edit_order(bigint, text, text, jsonb, numeric, text) from public, anon;
grant execute on function public.edit_order(bigint, text, text, jsonb, numeric, text) to authenticated;

-- سجل تعديلات الطلب: للمالك فقط
create function public.order_history(order_id bigint)
returns table (edited_at timestamptz, email text, before jsonb, after jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare sid uuid;
begin
  select m.shop_id into sid from public.members m where m.user_id = auth.uid() and m.role = 'owner';
  if sid is null or not public.shop_activated(sid) then raise exception 'owner only'; end if;
  return query select h.edited_at, u.email::text, h.before, h.after
    from public.order_edits h left join auth.users u on u.id = h.edited_by
    where h.order_id = order_history.order_id and h.shop_id = sid order by h.id desc;
end $$;
revoke execute on function public.order_history(bigint) from public, anon;
grant execute on function public.order_history(bigint) to authenticated;

commit;
