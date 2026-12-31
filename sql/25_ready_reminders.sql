-- الخطوة 25: متى جهز الطلب ومتى ذكّرنا الزبون آخر مرة. تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
begin;
alter table public.orders add column ready_at timestamptz, add column reminded_at timestamptz;
create function public.set_ready_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'ready' and (tg_op = 'INSERT' or old.status <> 'ready') then new.ready_at := now(); new.reminded_at := null;
  elsif new.status = 'received' then new.ready_at := null; new.reminded_at := null;
  end if;
  return new;
end $$;
revoke execute on function public.set_ready_at() from public, anon, authenticated;
create trigger orders_set_ready before insert or update of status on public.orders
  for each row execute function public.set_ready_at();
-- وقت الجهوزية تكتبه القاعدة وحدها. التذكير يسجّله التطبيق
grant update (reminded_at) on public.orders to authenticated;
commit;

-- المتأخر هو ما لم يجهز بعد. الطلب الجاهز ينتظر صاحبه
do $do$
declare def text := pg_get_functiondef('public.finance(text)'::regprocedure);
  old text := $q$status in ('received','ready') and due_date < today$q$;
begin
  if position(old in def) = 0 then raise exception 'text not found'; end if;
  execute replace(def, old, $q$status = 'received' and due_date < today$q$);
end $do$;
