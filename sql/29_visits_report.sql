-- الخطوة 29: عنوان وموعد لطلبات التوصيل والعمل المتنقل، وتقرير الشهر. تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
begin;
alter table public.orders add column address text not null default '' check (char_length(address) <= 500),
  add column visit_time time;
grant update (address, visit_time) on public.orders to authenticated;

do $do$
declare def text := pg_get_functiondef('public.erase_customer(bigint)'::regprocedure); old text := $q$plate = '', note = ''$q$;
begin
  if position(old in def) = 0 then raise exception 'text not found'; end if;
  execute replace(def, old, $q$plate = '', address = '', note = ''$q$);
end $do$;

-- للمالك: ملخص شهر كامل. الإيرادات قيمة الطلبات، والمقبوض ما دخل فعلاً، والصافي = المقبوض ناقص المصاريف
create function public.month_report(first_day date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare sid uuid; d1 date := date_trunc('month', first_day::timestamp)::date; d2 date; t1 timestamptz; t2 timestamptz; t0 timestamptz;
begin
  select shop_id into sid from public.members where user_id = auth.uid() and role = 'owner';
  if sid is null or not public.shop_activated(sid) then raise exception 'owner only'; end if;
  d2 := (d1 + interval '1 month')::date;
  t1 := d1::timestamp at time zone 'Asia/Amman'; t2 := d2::timestamp at time zone 'Asia/Amman';
  t0 := (d1 - interval '1 month') at time zone 'Asia/Amman';
  return (
    with o as (select * from public.orders where shop_id = sid and status <> 'cancelled' and created_at >= t1 and created_at < t2),
    lines as (
      select o.total, e.price * e.qty as line, sum(e.price * e.qty) over (partition by o.id) as whole,
        coalesce(nullif(e.cat, ''), (select i->>'cat' from public.catalogs c, jsonb_array_elements(c.data->'items') i where c.shop_id = sid and i->>'name' = e.name limit 1),
          case when e.name like 'سجاد%' then 'سجاد' end, 'other') as cat
      from o cross join lateral (
        select x->>'name' as name, x->>'cat' as cat,
          case when jsonb_typeof(x->'price') = 'number' then (x->>'price')::numeric else 0 end as price,
          case when jsonb_typeof(x->'qty') = 'number' then (x->>'qty')::numeric else 0 end as qty
        from jsonb_array_elements(case when jsonb_typeof(o.items) = 'array' then o.items else '[]'::jsonb end) x) e)
    select jsonb_build_object(
      'orders', (select count(*) from o), 'sales', (select coalesce(sum(total), 0) from o), 'unpaid', (select coalesce(sum(total - paid), 0) from o),
      'cancelled', (select count(*) from public.orders where shop_id = sid and status = 'cancelled' and created_at >= t1 and created_at < t2),
      'before', (select coalesce(sum(total), 0) from public.orders where shop_id = sid and status <> 'cancelled' and created_at >= t0 and created_at < t1),
      'sections', (select coalesce(jsonb_object_agg(cat, amount), '{}'::jsonb) from (select cat, round(sum(line * total / whole), 2) as amount from lines where whole > 0 group by cat) g),
      'cash', (select coalesce(sum(amount), 0) from public.payments where shop_id = sid and method = 'cash' and paid_at >= t1 and paid_at < t2),
      'cliq', (select coalesce(sum(amount), 0) from public.payments where shop_id = sid and method = 'cliq' and paid_at >= t1 and paid_at < t2),
      'expenses', (select coalesce(jsonb_object_agg(category, amount), '{}'::jsonb) from (select category, sum(amount) as amount from public.expenses
          where shop_id = sid and voided_at is null and spent_on >= d1 and spent_on < d2 group by category) x),
      'people', (select coalesce(jsonb_agg(jsonb_build_object('name', p.name, 'me', p.me, 'orders', p.n, 'sales', p.v) order by p.n desc), '[]'::jsonb) from (
          select coalesce(nullif(m.display_name, ''), u.email::text, '') as name, o.created_by = auth.uid() as me, count(*) as n, sum(o.total) as v
          from o left join auth.users u on u.id = o.created_by left join public.members m on m.user_id = o.created_by and m.shop_id = sid group by 1, 2) p)));
end $$;
revoke execute on function public.month_report(date) from public, anon;
grant execute on function public.month_report(date) to authenticated;
commit;
