-- الخطوة 34: تسريع سياسات القراءة (قراءة رقم المستخدم مرة واحدة لكل استعلام)، وفهارس ناقصة، وحذف بطاقة الولاء التي حلت النقاط مكانها.
-- تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
begin;

do $$
declare p record; fast text := '(select auth.uid())';
begin
  for p in select * from pg_policies where schemaname = 'public' and (coalesce(qual, '') || coalesce(with_check, '')) like '%auth.uid()%'
      and (coalesce(qual, '') || coalesce(with_check, '')) !~* 'select auth\.uid\(\)' loop
    execute format('alter policy %I on public.%I', p.policyname, p.tablename)
      || case when p.qual is not null then ' using (' || replace(p.qual, 'auth.uid()', fast) || ')' else '' end
      || case when p.with_check is not null then ' with check (' || replace(p.with_check, 'auth.uid()', fast) || ')' else '' end;
  end loop;
end $$;
create index if not exists members_shop on public.members (shop_id);
create index if not exists invites_shop on public.invites (shop_id);
create index if not exists payments_order on public.payments (order_id);

drop trigger orders_guard_loyalty on public.orders;
drop function public.guard_loyalty(), public.loyalty_status(text, text), public.loyalty_count(uuid, text, text), public.set_loyalty(int, numeric), public.set_review(text);
alter table public.orders drop column loyalty_gift;
alter table public.shops drop column loyalty_every, drop column loyalty_amount, drop column loyalty_since;

commit;
