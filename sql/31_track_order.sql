-- الخطوة 31: صفحة متابعة الطلب للزبون. رابط برمز طويل لا يُخمَّن، يظهر حالة الطلب والمبلغ فقط.
-- لا يُرجع اسم الزبون ولا هاتفه ولا عنوانه ولا لوحة سيارته ولا الملاحظات.
-- تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
begin;

alter table public.orders add column track text not null unique default replace(gen_random_uuid()::text, '-', '')
  check (track ~ '^[0-9a-f]{32}$');

create function public.track_order(code text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('shop', s.name, 'number', o.number, 'status', o.status,
      'created', (o.created_at at time zone 'Asia/Amman')::date, 'due', o.due_date, 'time', to_char(o.visit_time, 'HH24:MI'),
      'delivery', 'delivery' = any(coalesce(o.tags, '{}')), 'total', o.total, 'paid', o.paid,
      'items', (select coalesce(jsonb_agg(jsonb_build_object('name', x.i->>'name', 'qty', x.i->'qty') order by x.n), '[]'::jsonb)
        from jsonb_array_elements(o.items) with ordinality x(i, n)))
    from public.orders o join public.shops s on s.id = o.shop_id
    where o.track = track_order.code
      -- يتوقف الرابط بعد 60 يوماً من التسليم أو الإلغاء
      and (o.status not in ('delivered', 'cancelled') or coalesce(o.closed_at, o.cancelled_at, o.created_at) > now() - interval '60 days')
$$;
revoke execute on function public.track_order(text) from public;
grant execute on function public.track_order(text) to anon, authenticated;

commit;
