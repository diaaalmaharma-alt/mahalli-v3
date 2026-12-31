-- الخطوة 35: صلاحيات لكل موظف يختارها المالك: الأسعار، المالية (مع تسجيل المصاريف)، وإلغاء الطلبات.
-- تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
begin;

alter table public.members add column perms text[] not null default '{}' check (perms <@ array['prices','finance','cancel']);
grant select (perms) on public.members to authenticated;

create function public.can_do(sid uuid, perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members where user_id = (select auth.uid()) and shop_id = sid and (role = 'owner' or perm = any(perms)))
$$;
revoke execute on function public.can_do(uuid, text) from public, anon;
grant execute on function public.can_do(uuid, text) to authenticated;

alter policy "owner adds catalog" on public.catalogs with check (public.can_do(shop_id, 'prices'));
alter policy "owner updates catalog" on public.catalogs using (public.can_do(shop_id, 'prices')) with check (public.can_do(shop_id, 'prices'));
alter policy "owner reads payments" on public.payments using (public.can_do(shop_id, 'finance'));
alter policy "owner reads drawer" on public.drawer_moves using (public.shop_activated(shop_id) and public.can_do(shop_id, 'finance'));
alter policy "owner reads expenses" on public.expenses using (public.shop_activated(shop_id) and public.can_do(shop_id, 'finance'));
alter policy "owner adds expenses" on public.expenses with check (created_by = (select auth.uid()) and public.shop_active(shop_id)
  and spent_on <= (now() at time zone 'Asia/Amman')::date and public.can_do(shop_id, 'finance'));

-- نغيّر شرط المالك فقط داخل الدوال، والباقي كما هو
do $do$
declare f record; def text; old text := $q$where user_id = auth.uid() and role = 'owner'$q$;
begin
  for f in select * from (values ('public.finance(text)', 'finance'), ('public.collections(text)', 'finance'), ('public.month_report(date)', 'finance'), ('public.cancel_order(bigint,text,text)', 'cancel')) v(name, perm) loop
    def := pg_get_functiondef(f.name::regprocedure);
    if position(old in def) = 0 then raise exception 'owner check not found in %', f.name; end if;
    execute replace(def, old, format($q$where user_id = auth.uid() and (role = 'owner' or %L = any(perms))$q$, f.perm));
  end loop;
end $do$;

-- موظف مسموح له بالإلغاء يعيد المبلغ من داخل cancel_order فقط (تعمل بصلاحية مالك القاعدة)، ولا يُنقص المدفوع مباشرة
create or replace function public.guard_paid() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.paid < old.paid and auth.uid() is not null and not exists (
    select 1 from public.members
    where user_id = auth.uid() and shop_id = old.shop_id and (role = 'owner' or (current_user <> 'authenticated' and 'cancel' = any(perms)))
  ) then raise exception 'paid_decrease'; end if;
  return new;
end $$;

drop function public.list_staff();
create function public.list_staff() returns table (user_id uuid, email text, name text, perms text[])
language plpgsql stable security definer set search_path = '' as $$
declare sid uuid := public.owner_shop();
begin
  if sid is null then raise exception 'بس صاحب المحل بيقدر'; end if;
  return query select m.user_id, u.email::text, m.display_name, m.perms from public.members m
    join auth.users u on u.id = m.user_id
    where m.shop_id = sid and m.role = 'staff' order by m.display_name, u.email;
end $$;
create function public.set_staff_perms(staff_id uuid, new_perms text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid := public.owner_shop();
begin
  if sid is null or not public.shop_activated(sid) then raise exception 'owner only'; end if;
  if new_perms is null or not (new_perms <@ array['prices','finance','cancel']) then raise exception 'bad_perms'; end if;
  update public.members set perms = array(select distinct unnest(new_perms)) where user_id = staff_id and shop_id = sid and role = 'staff';
  if not found then raise exception 'ما لقينا هالموظف'; end if;
end $$;
revoke execute on function public.list_staff(), public.set_staff_perms(uuid, text[]) from public, anon;
grant execute on function public.list_staff(), public.set_staff_perms(uuid, text[]) to authenticated;

commit;
