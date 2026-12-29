-- الخطوة 13: قبض كل شخص (للمالك فقط). شغّلها كلها مرة وحدة من SQL Editor بـ Supabase.
begin;

-- period: 'today' أو 'month' أو 'all' (بتوقيت عمّان)
create function public.collections(period text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare sid uuid; today date; first_day date; start_at timestamptz;
begin
  select shop_id into sid from public.members where user_id = auth.uid() and role = 'owner';
  if sid is null or not public.shop_activated(sid) then raise exception 'owner only'; end if;
  today := (now() at time zone 'Asia/Amman')::date;
  first_day := case period when 'today' then today when 'month' then date_trunc('month', today)::date else date '2000-01-01' end;
  start_at := first_day::timestamp at time zone 'Asia/Amman';

  return (
    with p as (
      -- ترجيع الإلغاء: دفعة سالبة بنفس لحظة إلغاء الطلب
      select pay.*, coalesce(pay.amount < 0 and pay.paid_at = o.cancelled_at, false) as refund
        from public.payments pay join public.orders o on o.id = pay.order_id
        where pay.shop_id = sid
    ),
    -- كم قبض كل شخص من كل طلب (لتوزيع الترجيع على من قبض)
    got as (
      select order_id, created_by, sum(amount) as amount from p where not refund
        group by order_id, created_by having sum(amount) > 0
    ),
    shares as (
      select order_id, created_by,
             sum(amount) over (partition by order_id order by created_by) as upto,
             amount,
             sum(amount) over (partition by order_id) as whole
        from got
    ),
    moves as (
      select created_by, method, amount from p where not refund and paid_at >= start_at
      union all
      -- التقريب التراكمي يضمن أن مجموع الحصص = مبلغ الترجيع بالضبط
      select case when s.order_id is null then r.created_by else s.created_by end, r.method,
             case when s.order_id is null then r.amount
                  else round(r.amount * s.upto / s.whole, 2) - round(r.amount * (s.upto - s.amount) / s.whole, 2) end
        from p r left join shares s on s.order_id = r.order_id
        where r.refund and r.paid_at >= start_at
    ),
    totals as (
      select created_by,
             coalesce(sum(amount) filter (where method = 'cash'), 0) as cash,
             coalesce(sum(amount) filter (where method = 'cliq'), 0) as cliq
        from moves group by created_by
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'email', u.email, 'me', coalesce(t.created_by = auth.uid(), false),
             'member', m.user_id is not null, 'cash', t.cash, 'cliq', t.cliq)
           order by t.cash + t.cliq desc), '[]'::jsonb)
      from totals t
      left join auth.users u on u.id = t.created_by
      left join public.members m on m.user_id = t.created_by and m.shop_id = sid
  );
end $$;
revoke execute on function public.collections(text) from public, anon;
grant execute on function public.collections(text) to authenticated;

commit;
