-- الخطوة 8: تفعيل المحلات ومدة الاشتراك. شغّلها كلها مرة وحدة من SQL Editor بـ Supabase.
begin;

-- null = ما تفعّل. تاريخ = مفعّل لآخر هاد اليوم
alter table public.shops add column active_until date;
-- المحلات الموجودة هلأ بتضل شغالة بدون انتهاء
update public.shops set active_until = '2099-12-31';
revoke insert, update, delete on public.shops, public.members from anon, authenticated;

create function public.shop_activated(sid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.shops where id = sid and active_until is not null)
$$;
create function public.shop_active(sid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.shops where id = sid and active_until >= (now() at time zone 'Asia/Amman')::date)
$$;

-- قيود فوق الصلاحيات القديمة (restrictive = لازم الشرطين مع بعض)
create policy "activated read orders" on public.orders as restrictive for select to authenticated
  using (public.shop_activated(shop_id));
create policy "activated update orders" on public.orders as restrictive for update to authenticated
  using (public.shop_activated(shop_id)) with check (public.shop_activated(shop_id));
create policy "active add orders" on public.orders as restrictive for insert to authenticated
  with check (public.shop_active(shop_id));
create policy "activated read catalog" on public.catalogs as restrictive for select to authenticated
  using (public.shop_activated(shop_id));
create policy "active add catalog" on public.catalogs as restrictive for insert to authenticated
  with check (public.shop_active(shop_id));
create policy "active update catalog" on public.catalogs as restrictive for update to authenticated
  using (public.shop_active(shop_id)) with check (public.shop_active(shop_id));
create policy "activated read payments" on public.payments as restrictive for select to authenticated
  using (public.shop_activated(shop_id));

-- رموز الدعوة وانضمام الموظفين: بس للمحل المفعّل
create function public.require_active() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not public.shop_active(new.shop_id) then raise exception 'اشتراك المحل مش مفعّل'; end if;
  return new;
end $$;
create trigger invites_need_active before insert on public.invites
  for each row execute function public.require_active();
create trigger staff_need_active before insert on public.members
  for each row when (new.role = 'staff') execute function public.require_active();

-- أوامر الإدارة: إلك إنت بس من SQL Editor
create schema admin;
revoke all on schema admin from public, anon, authenticated;

create function admin.shop_of(owner_email text) returns uuid
language plpgsql set search_path = '' as $$
declare sid uuid;
begin
  select m.shop_id into sid from public.members m join auth.users u on u.id = m.user_id
    where lower(u.email) = lower(trim(owner_email)) and m.role = 'owner';
  if sid is null then raise exception 'ما في محل لهاد الإيميل'; end if;
  return sid;
end $$;

create function admin.activate(owner_email text, months int) returns text
language plpgsql set search_path = '' as $$
declare until date;
begin
  if months is null or months < 1 or months > 120 then raise exception 'عدد الأشهر من 1 لـ 120'; end if;
  update public.shops set active_until =
      (greatest(active_until, (now() at time zone 'Asia/Amman')::date) + make_interval(months => months))::date
    where id = admin.shop_of(owner_email) returning active_until into until;
  return 'مفعّل لغاية ' || until;
end $$;

create function admin.stop(owner_email text) returns text
language plpgsql set search_path = '' as $$
begin
  update public.shops set active_until = null where id = admin.shop_of(owner_email);
  return 'المحل توقف';
end $$;

create function admin.shops() returns table (shop text, owner_email text, active_until date, created date)
language sql stable set search_path = '' as $$
  select s.name, u.email::text, s.active_until, s.created_at::date
    from public.shops s
    left join public.members m on m.shop_id = s.id and m.role = 'owner'
    left join auth.users u on u.id = m.user_id
    order by s.created_at desc
$$;
revoke execute on all functions in schema admin from public, anon, authenticated;

commit;
