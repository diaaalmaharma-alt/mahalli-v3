-- الخطوة 19: حذف بيانات زبون، ومعلومات التواصل للاشتراك. تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
begin;

-- الطلب الملغى لا يتعدّل، إلا عند مسح بيانات الزبون (التطبيق لا يستطيع تعديل الهاتف مباشرة)
create or replace function public.guard_cancelled() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if old.status = 'cancelled' and not (old.customer_phone <> '' and new.customer_phone = '') then raise exception 'order_cancelled'; end if;
  elsif new.status = 'cancelled' or new.cancelled_at is not null or new.cancel_reason is not null then
    raise exception 'order_cancelled';
  end if;
  return new;
end $$;

-- للمالك: يمسح الاسم والهاتف والملاحظات وسجل التعديلات من كل طلبات الزبون. المبالغ تبقى حتى لا تتغير الحسابات
create function public.erase_customer(order_id bigint) returns int
language plpgsql security definer set search_path = '' as $$
declare sid uuid; phone text; n int;
begin
  select shop_id into sid from public.members where user_id = auth.uid() and role = 'owner';
  if sid is null or not public.shop_activated(sid) then raise exception 'owner only'; end if;
  select right(regexp_replace(o.customer_phone, '\D', '', 'g'), 9) into phone
    from public.orders o where o.id = erase_customer.order_id and o.shop_id = sid;
  if phone is null or length(phone) < 9 then raise exception 'order_not_found'; end if;
  create temp table if not exists erase_ids (id bigint) on commit drop;
  truncate pg_temp.erase_ids;
  insert into pg_temp.erase_ids select o.id from public.orders o
    where o.shop_id = sid and right(regexp_replace(o.customer_phone, '\D', '', 'g'), 9) = phone for update;
  if exists (select 1 from public.orders o join pg_temp.erase_ids e on e.id = o.id where o.status in ('received','ready')) then
    raise exception 'customer_has_open'; end if;
  if exists (select 1 from public.orders o join pg_temp.erase_ids e on e.id = o.id where o.status = 'delivered' and o.total > o.paid) then
    raise exception 'customer_has_debt'; end if;
  if exists (select 1 from public.order_photos p join pg_temp.erase_ids e on e.id = p.order_id) then
    raise exception 'photos_remain'; end if;
  delete from public.order_edits h using pg_temp.erase_ids e where h.order_id = e.id;
  update public.orders o set customer_name = 'زبون محذوف', customer_phone = '', note = '', edited_at = null,
      cancel_reason = case when o.cancel_reason is null then null else '-' end
    from pg_temp.erase_ids e where o.id = e.id;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.erase_customer(bigint) from public, anon;
grant execute on function public.erase_customer(bigint) to authenticated;

-- رقم واتساب واسم كليك: يكتبهما المدير من التطبيق، ويراهما المستخدمون المسجلون
create table public.app_contact (
  id boolean primary key default true check (id),
  whatsapp text not null default '' check (whatsapp ~ '^[0-9]{0,15}$'),
  cliq text not null default '' check (char_length(cliq) <= 40)
);
insert into public.app_contact default values;
alter table public.app_contact enable row level security;
revoke all on public.app_contact from anon, authenticated;
grant select on public.app_contact to authenticated;
create policy "signed in read contact" on public.app_contact for select to authenticated using (true);
create function public.admin_set_contact(new_whatsapp text, new_cliq text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  update public.app_contact set whatsapp = coalesce(new_whatsapp, ''), cliq = trim(coalesce(new_cliq, '')) where id;
end $$;
revoke execute on function public.admin_set_contact(text, text) from public, anon;
grant execute on function public.admin_set_contact(text, text) to authenticated;

commit;
