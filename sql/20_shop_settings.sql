-- الخطوة 20: إعدادات المحل (المالك، الهاتف، نص رسائل واتساب) ومعلومات المشتركين للمدير. تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
begin;

alter table public.shops
  add column owner_name text not null default '' check (char_length(owner_name) <= 60),
  add column phone text not null default '' check (phone ~ '^[0-9]{0,15}$'),
  -- المفاتيح: receipt و ready. غير موجود = النص الأصلي من التطبيق
  add column messages jsonb not null default '{}' check (jsonb_typeof(messages) = 'object' and pg_column_size(messages) < 8000);

-- النسخة القديمة من التطبيق ترسل الاسم فقط، فالباقي اختياري هنا وإجباري في الشاشة
drop function public.create_shop(text);
create function public.create_shop(shop_name text, owner_name text default '', owner_phone text default '') returns uuid
language plpgsql security definer set search_path = '' as $$
declare new_id uuid;
begin
  if auth.uid() is null then raise exception 'login required'; end if;
  -- 14 يوماً مع يوم التسجيل
  insert into public.shops (name, plan, active_until, owner_name, phone)
    values (shop_name, 'trial', (now() at time zone 'Asia/Amman')::date + 13, trim(coalesce(create_shop.owner_name, '')), coalesce(owner_phone, ''))
    returning id into new_id;
  insert into public.members (user_id, shop_id, role) values (auth.uid(), new_id, 'owner');
  return new_id;
end $$;

create function public.save_shop(new_name text, new_owner text, new_phone text, new_receipt text, new_ready text) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  select shop_id into sid from public.members where user_id = auth.uid() and role = 'owner';
  if sid is null or not public.shop_activated(sid) then raise exception 'owner only'; end if;
  if char_length(trim(coalesce(new_name, ''))) not between 1 and 60 then raise exception 'bad_shop'; end if;
  if char_length(new_receipt) > 1000 or char_length(new_ready) > 1000 then raise exception 'message_too_long'; end if;
  update public.shops set name = trim(new_name), owner_name = trim(coalesce(new_owner, '')), phone = coalesce(new_phone, ''),
    messages = jsonb_strip_nulls(jsonb_build_object('receipt', nullif(trim(new_receipt), ''), 'ready', nullif(trim(new_ready), '')))
    where id = sid;
end $$;

drop function public.admin_list();
create function public.admin_list() returns table (shop_id uuid, name text, owner_email text, active_until date, plan text,
  staff_count bigint, owner_name text, phone text, created date, order_count bigint, last_order date)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  return query select s.id, s.name, u.email::text, s.active_until, s.plan,
      (select count(*) from public.members x where x.shop_id = s.id and x.role = 'staff'),
      s.owner_name, s.phone, (s.created_at at time zone 'Asia/Amman')::date,
      (select count(*) from public.orders o where o.shop_id = s.id),
      (select (max(o.created_at) at time zone 'Asia/Amman')::date from public.orders o where o.shop_id = s.id)
    from public.shops s
    left join public.members m on m.shop_id = s.id and m.role = 'owner'
    left join auth.users u on u.id = m.user_id
    order by s.active_until asc nulls first, s.created_at desc;
end $$;
revoke execute on function public.create_shop(text, text, text), public.save_shop(text, text, text, text, text), public.admin_list() from public, anon;
grant execute on function public.create_shop(text, text, text), public.save_shop(text, text, text, text, text), public.admin_list() to authenticated;

commit;
