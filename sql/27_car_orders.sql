-- الخطوة 27: طلبات السيارات برقم اللوحة، والهاتف اختياري لها. تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
begin;
alter table public.orders add column plate text not null default '' check (char_length(plate) <= 20),
  -- للبحث: أرقام وحروف فقط، مهما كتب الموظف الشرطات والفراغات
  add column plate_key text generated always as (regexp_replace(plate, '[^0-9A-Za-zء-ي]', '', 'g')) stored;
create index orders_plate on public.orders (shop_id, plate_key) where plate <> '';
grant update (plate) on public.orders to authenticated;
revoke truncate, references, trigger on public.orders from authenticated; -- لا يحتاجها التطبيق

do $do$
declare def text; old text; changed text;
begin
  -- تعديل الطلب: السيارة قد تكون بلا رقم هاتف
  def := pg_get_functiondef('public.edit_order(bigint, text, text, jsonb, numeric, text)'::regprocedure);
  old := $q$coalesce(new_phone, '') !~ '^[0-9]{9,17}$' then$q$;
  if position(old in def) = 0 then raise exception 'edit_order text not found'; end if;
  execute replace(def, old, $q$(coalesce(new_phone, '') !~ '^[0-9]{9,17}$' and not (coalesce(new_phone, '') = '' and o.plate <> '')) then$q$);
  -- حذف بيانات الزبون يمسح رقم السيارة أيضاً
  def := pg_get_functiondef('public.erase_customer(bigint)'::regprocedure);
  old := $q$customer_phone = '', note = ''$q$;
  if position(old in def) = 0 then raise exception 'erase_customer text not found'; end if;
  execute replace(def, old, $q$customer_phone = '', plate = '', note = ''$q$);
end $do$;
commit;
