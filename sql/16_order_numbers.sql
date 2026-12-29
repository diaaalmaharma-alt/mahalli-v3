-- الخطوة 16: رقم طلب خاص بكل محل يبدأ من 1. تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
-- المعرّف id يبقى داخلياً، و number هو الرقم الذي يراه الناس.
begin;

alter table public.shops add column last_order_number bigint not null default 0;
alter table public.orders add column number bigint;

-- الطلبات القديمة تحتفظ بأرقامها (نوقف حماية الطلب الملغى لحظة التعبئة فقط)
alter table public.orders disable trigger orders_guard_cancelled;
update public.orders set number = id;
alter table public.orders enable trigger orders_guard_cancelled;
update public.shops s set last_order_number = coalesce((select max(number) from public.orders where shop_id = s.id), 0);

alter table public.orders alter column number set not null;
alter table public.orders add constraint orders_shop_number unique (shop_id, number);

-- القاعدة تعطي الرقم دائماً، مهما أرسل التطبيق. وقفل سطر المحل يمنع تكرار الرقم بين موظفين يحفظان معاً
create function public.set_order_number() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.shops set last_order_number = last_order_number + 1 where id = new.shop_id
    returning last_order_number into new.number;
  return new;
end $$;
revoke execute on function public.set_order_number() from public, anon, authenticated;
create trigger orders_set_number before insert on public.orders
  for each row execute function public.set_order_number();

-- نضيف الرقم إلى قائمة الديون في ملخص المالية
do $do$
declare src text := pg_get_functiondef('public.finance(text)'::regprocedure);
  old_part text := 'jsonb_build_object(''id'', id, ''name'', customer_name';
begin
  if position(old_part in src) = 0 then raise exception 'finance changed'; end if;
  execute replace(src, old_part, 'jsonb_build_object(''id'', id, ''number'', number, ''name'', customer_name');
end $do$;

commit;
