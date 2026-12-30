-- الخطوة 18: الباقات والتجربة المجانية. تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
-- trial: تجربة 14 يوماً. basic: المالك وموظف واحد. plus: أكثر من موظف. الأسعار في js/app.js للعرض فقط.
begin;

-- المحلات الموجودة تبقى بكل المزايا، والجديدة تبدأ بالتجربة
alter table public.shops add column plan text not null default 'plus' check (plan in ('trial','basic','plus'));
alter table public.shops alter column plan set default 'trial';

create or replace function public.create_shop(shop_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare new_id uuid;
begin
  if auth.uid() is null then raise exception 'login required'; end if;
  -- 14 يوماً مع يوم التسجيل
  insert into public.shops (name, plan, active_until)
    values (shop_name, 'trial', (now() at time zone 'Asia/Amman')::date + 13) returning id into new_id;
  insert into public.members (user_id, shop_id, role) values (auth.uid(), new_id, 'owner');
  return new_id;
end $$;

-- يعمل عند إنشاء رمز الدعوة وعند انضمام الموظف. قفل سطر المحل يمنع انضمام اثنين معاً فوق الحد
create or replace function public.require_active() returns trigger
language plpgsql security definer set search_path = '' as $$
declare shop_plan text;
begin
  if not public.shop_active(new.shop_id) then raise exception 'اشتراك المحل مش مفعّل'; end if;
  select plan into shop_plan from public.shops where id = new.shop_id for update;
  if shop_plan = 'basic' and (select count(*) from public.members where shop_id = new.shop_id and role = 'staff') >= 1 then
    raise exception 'staff_limit';
  end if;
  return new;
end $$;

drop function public.admin_list();
create function public.admin_list() returns table (shop_id uuid, name text, owner_email text, active_until date, plan text, staff_count bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  return query select s.id, s.name, u.email::text, s.active_until, s.plan,
      (select count(*) from public.members x where x.shop_id = s.id and x.role = 'staff')
    from public.shops s
    left join public.members m on m.shop_id = s.id and m.role = 'owner'
    left join auth.users u on u.id = m.user_id
    order by s.active_until asc nulls first, s.created_at desc;
end $$;

-- months = 0: تغيير الباقة فقط دون تمديد
drop function public.admin_extend(uuid, int);
create function public.admin_extend(sid uuid, months int, new_plan text) returns date
language plpgsql security definer set search_path = '' as $$
declare until date;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if months is null or months not in (0, 1, 3, 12) then raise exception 'مدة غير مسموحة'; end if;
  if new_plan is null or new_plan not in ('basic','plus') then raise exception 'bad_plan'; end if;
  select s.active_until into until from public.shops s where s.id = sid for update;
  if not found then raise exception 'ما لقينا المحل'; end if;
  if months = 0 and until is null then raise exception 'اشتراك المحل مش مفعّل'; end if;
  if new_plan = 'basic' and (select count(*) from public.members m where m.shop_id = sid and m.role = 'staff') > 1 then
    raise exception 'too_many_staff';
  end if;
  if months > 0 then
    until := (greatest(until, (now() at time zone 'Asia/Amman')::date) + make_interval(months => months))::date;
  end if;
  update public.shops s set active_until = until, plan = new_plan where s.id = sid;
  return until;
end $$;
revoke execute on function public.admin_list(), public.admin_extend(uuid, int, text) from public, anon;
grant execute on function public.admin_list(), public.admin_extend(uuid, int, text) to authenticated;

commit;
