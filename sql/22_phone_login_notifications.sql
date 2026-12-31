-- الخطوة 22: الدخول برقم الهاتف، الإشعارات، حذف محل، وسعر واحد للجميع. تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
-- الحساب المسجل بالهاتف يُحفظ بالشكل 9627XXXXXXXX@phone.invalid (نطاق محجوز لا يصل إليه أي بريد)
begin;

-- اسم الموظف في محله
alter table public.members add column display_name text not null default '' check (char_length(display_name) <= 60);

drop function public.join_shop(text);
create function public.join_shop(invite_code text, person_name text default '') returns uuid
language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  if auth.uid() is null then raise exception 'login required'; end if;
  if exists (select 1 from public.members where user_id = auth.uid()) then
    raise exception 'حسابك مربوط بمحل من قبل';
  end if;
  delete from public.invites where code = upper(trim(invite_code)) and expires_at > now()
    returning shop_id into sid;
  if sid is null then raise exception 'الرمز غلط أو منتهي'; end if;
  insert into public.members (user_id, shop_id, role, display_name) values (auth.uid(), sid, 'staff', left(trim(coalesce(person_name, '')), 60));
  return sid;
end $$;

drop function public.list_staff();
create function public.list_staff() returns table (user_id uuid, email text, name text)
language plpgsql stable security definer set search_path = '' as $$
declare sid uuid;
begin
  select m.shop_id into sid from public.members m where m.user_id = auth.uid() and m.role = 'owner';
  if sid is null then raise exception 'بس صاحب المحل بيقدر'; end if;
  return query select m.user_id, u.email::text, m.display_name from public.members m
    join auth.users u on u.id = m.user_id
    where m.shop_id = sid and m.role = 'staff' order by m.display_name, u.email;
end $$;
revoke execute on function public.join_shop(text, text), public.list_staff() from public, anon;
grant execute on function public.join_shop(text, text), public.list_staff() to authenticated;

/* ===== إنشاء الحساب بالهاتف: الدالة accounts على الخادم وحدها تستعمل هذه ===== */
create table public.signup_attempts (ip text not null, at timestamptz not null default now());
create index signup_attempts_at on public.signup_attempts (at);
alter table public.signup_attempts enable row level security;
revoke all on public.signup_attempts from anon, authenticated;
-- يمنع إنشاء حسابات كثيرة آلياً: 10 في الساعة من المكان نفسه، و200 في اليوم كلها
create function public.signup_allowed(from_ip text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(7722);
  delete from public.signup_attempts where at < now() - interval '1 day';
  if (select count(*) from public.signup_attempts) >= 200
    or (select count(*) from public.signup_attempts where ip = left(from_ip, 60) and at > now() - interval '1 hour') >= 10 then return false; end if;
  insert into public.signup_attempts (ip) values (left(from_ip, 60));
  return true;
end $$;
create function public.invite_valid(invite_code text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.invites where code = upper(trim(invite_code)) and expires_at > now())
$$;
revoke execute on function public.signup_allowed(text), public.invite_valid(text) from public, anon, authenticated;
grant execute on function public.signup_allowed(text), public.invite_valid(text) to service_role;

-- هل يحق لصاحب الطلب تغيير كلمة مرور هذا الحساب؟ المالك لموظفيه، والمدير لأصحاب المحلات. لحسابات الهاتف فقط
create function public.can_reset(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.users u where u.id = target and u.email like '%@phone.invalid')
    and not exists (select 1 from admin.users a where a.user_id = target)
    and (exists (select 1 from public.members t join public.members o on o.shop_id = t.shop_id
           where t.user_id = target and t.role = 'staff' and o.user_id = auth.uid() and o.role = 'owner')
      or (public.is_admin() and exists (select 1 from public.members t where t.user_id = target)))
$$;
revoke execute on function public.can_reset(uuid) from public, anon;
grant execute on function public.can_reset(uuid) to authenticated;

/* ===== حذف محل نهائياً: للمدير. الصور تحذفها الدالة accounts أولاً ===== */
create function public.admin_shop_photos(sid uuid) returns setof text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if exists (select 1 from public.members m join admin.users a on a.user_id = m.user_id where m.shop_id = sid) then raise exception 'own_shop'; end if;
  return query select p.path from public.order_photos p where p.shop_id = sid;
end $$;
create function public.admin_delete_shop(sid uuid, confirm_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare people uuid[]; real_name text;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  select name into real_name from public.shops where id = sid for update;
  if not found then raise exception 'ما لقينا المحل'; end if;
  if trim(confirm_name) is distinct from trim(real_name) then raise exception 'name_mismatch'; end if;
  if exists (select 1 from public.members m join admin.users a on a.user_id = m.user_id where m.shop_id = sid) then raise exception 'own_shop'; end if;
  if exists (select 1 from public.order_photos where shop_id = sid) then raise exception 'photos_remain'; end if;
  select array_agg(user_id) into people from public.members where shop_id = sid;
  delete from public.shops where id = sid;           -- الطلبات والأسعار وكل ما يتبعها
  delete from auth.users where id = any(people);     -- حسابات المالك والموظفين
end $$;
revoke execute on function public.admin_shop_photos(uuid), public.admin_delete_shop(uuid, text) from public, anon;
grant execute on function public.admin_shop_photos(uuid), public.admin_delete_shop(uuid, text) to authenticated;

/* ===== الإشعارات ===== */
create table public.notifications (
  id bigint generated always as identity primary key,
  shop_id uuid references public.shops(id) on delete cascade,  -- null: خبر لكل المشتركين
  order_id bigint references public.orders(id) on delete cascade,
  actor uuid,
  title text not null default '' check (char_length(title) <= 80),
  body text not null default '' check (char_length(body) <= 500),
  created_at timestamptz not null default now(),
  check ((shop_id is null) = (order_id is null))
);
create index notifications_shop on public.notifications (shop_id, id desc);
create index notifications_order on public.notifications (order_id);
create table public.notification_seen (
  user_id uuid primary key references auth.users(id) on delete cascade,
  last_id bigint not null default 0
);
alter table public.notifications enable row level security;
alter table public.notification_seen enable row level security;
revoke all on public.notifications, public.notification_seen from anon, authenticated;

-- طلب جديد من موظف: إشعار لصاحب المحل. لا نحفظ اسم الزبون هنا، بل نقرأه من الطلب
create function public.notify_new_order() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.members where user_id = new.created_by and shop_id = new.shop_id and role = 'staff') then
    delete from public.notifications where shop_id = new.shop_id and created_at < now() - interval '30 days';
    insert into public.notifications (shop_id, order_id, actor) values (new.shop_id, new.id, new.created_by);
  end if;
  return null;
end $$;
revoke execute on function public.notify_new_order() from public, anon, authenticated;
create trigger orders_notify after insert on public.orders for each row execute function public.notify_new_order();

-- الطلبات للمالك فقط، والأخبار للجميع منذ انضمام المحل
create function public.my_notifications() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare sid uuid; is_owner boolean; since timestamptz; seen bigint;
begin
  select m.shop_id, m.role = 'owner', s.created_at into sid, is_owner, since
    from public.members m join public.shops s on s.id = m.shop_id where m.user_id = auth.uid();
  if sid is null then return jsonb_build_object('unread', 0, 'rows', '[]'::jsonb); end if;
  select coalesce((select last_id from public.notification_seen where user_id = auth.uid()), 0) into seen;
  return (
    with mine as (
      select n.* from public.notifications n
        where (n.shop_id = sid and is_owner) or (n.shop_id is null and n.created_at >= since)
        order by n.id desc limit 40)
    select jsonb_build_object('unread', count(*) filter (where n.id > seen),
      'rows', coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'at', n.created_at, 'unread', n.id > seen,
        'title', n.title, 'body', n.body, 'number', o.number, 'customer', o.customer_name, 'total', o.total,
        'actor', case when n.order_id is not null then coalesce(nullif(m.display_name, ''), u.email::text) end) order by n.id desc), '[]'::jsonb))
      from mine n left join public.orders o on o.id = n.order_id
      left join auth.users u on u.id = n.actor
      left join public.members m on m.user_id = n.actor and m.shop_id = sid);
end $$;
create function public.notifications_read(up_to bigint) returns void
language sql security definer set search_path = '' as $$
  insert into public.notification_seen (user_id, last_id)
    select auth.uid(), up_to where auth.uid() is not null
    on conflict (user_id) do update set last_id = greatest(public.notification_seen.last_id, excluded.last_id)
$$;
create function public.admin_news() returns table (id bigint, title text, body text, at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  return query select n.id, n.title, n.body, n.created_at from public.notifications n where n.shop_id is null order by n.id desc limit 20;
end $$;
create function public.admin_send_news(news_title text, news_body text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if length(trim(coalesce(news_title, ''))) = 0 then raise exception 'need_title'; end if;
  insert into public.notifications (title, body) values (trim(news_title), trim(coalesce(news_body, '')));
end $$;
create function public.admin_delete_news(row_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  delete from public.notifications n where n.id = row_id and n.shop_id is null;
end $$;
revoke execute on function public.my_notifications(), public.notifications_read(bigint), public.admin_news(), public.admin_send_news(text, text), public.admin_delete_news(bigint) from public, anon;
grant execute on function public.my_notifications(), public.notifications_read(bigint), public.admin_news(), public.admin_send_news(text, text), public.admin_delete_news(bigint) to authenticated;

/* ===== المدير: نحتاج معرّف حساب المالك لتغيير كلمة مروره ===== */
drop function public.admin_list();
create function public.admin_list() returns table (shop_id uuid, name text, owner_email text, active_until date, plan text,
  staff_count bigint, owner_name text, phone text, created date, order_count bigint, last_order date, owner_id uuid, mine boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  return query select s.id, s.name, u.email::text, s.active_until, s.plan,
      (select count(*) from public.members x where x.shop_id = s.id and x.role = 'staff'),
      s.owner_name, s.phone, (s.created_at at time zone 'Asia/Amman')::date,
      (select count(*) from public.orders o where o.shop_id = s.id),
      (select (max(o.created_at) at time zone 'Asia/Amman')::date from public.orders o where o.shop_id = s.id),
      m.user_id, exists (select 1 from admin.users a where a.user_id = m.user_id)
    from public.shops s
    left join public.members m on m.shop_id = s.id and m.role = 'owner'
    left join auth.users u on u.id = m.user_id
    order by s.active_until asc nulls first, s.created_at desc;
end $$;
revoke execute on function public.admin_list() from public, anon;
grant execute on function public.admin_list() to authenticated;

-- سعر واحد بكل المزايا: لا يبقى أحد على حد الموظف الواحد
update public.shops set plan = 'plus' where plan = 'basic';

commit;
