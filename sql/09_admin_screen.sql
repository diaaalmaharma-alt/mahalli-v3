-- الخطوة 9: شاشة الإدارة بالتطبيق. شغّلها كلها مرة وحدة من SQL Editor بـ Supabase.
-- قبل التشغيل: بدّل ADMIN_EMAIL بإيميل حساب المدير (لازم يكون مسجّل ومأكّد).
begin;

create table admin.users (user_id uuid primary key references auth.users(id) on delete cascade);
revoke all on admin.users from public, anon, authenticated;

do $$
begin
  insert into admin.users select id from auth.users
    where lower(email) = lower('ADMIN_EMAIL') and email_confirmed_at is not null;
  if not found then raise exception 'ما في حساب مأكّد بهاد الإيميل'; end if;
end $$;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from admin.users where user_id = auth.uid())
$$;

create function public.admin_list() returns table (shop_id uuid, name text, owner_email text, active_until date)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  return query select s.id, s.name, u.email::text, s.active_until
    from public.shops s
    left join public.members m on m.shop_id = s.id and m.role = 'owner'
    left join auth.users u on u.id = m.user_id
    order by s.active_until asc nulls first, s.created_at desc;
end $$;

create function public.admin_extend(sid uuid, months int) returns date
language plpgsql security definer set search_path = '' as $$
declare until date;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if months is null or months not in (1, 3, 12) then raise exception 'مدة غير مسموحة'; end if;
  update public.shops s set active_until =
      (greatest(s.active_until, (now() at time zone 'Asia/Amman')::date) + make_interval(months => months))::date
    where s.id = sid returning s.active_until into until;
  if until is null then raise exception 'ما لقينا المحل'; end if;
  return until;
end $$;

create function public.admin_stop(sid uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  update public.shops s set active_until = null where s.id = sid;
  if not found then raise exception 'ما لقينا المحل'; end if;
end $$;

revoke execute on function public.is_admin(), public.admin_list(), public.admin_extend(uuid, int), public.admin_stop(uuid) from public, anon;
grant execute on function public.is_admin(), public.admin_list(), public.admin_extend(uuid, int), public.admin_stop(uuid) to authenticated;

commit;
