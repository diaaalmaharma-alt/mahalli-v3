-- الخطوة 26: دوام الموظفين. تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
-- الموقع يُقرأ لحظة ضغط الموظف فقط، ولا يُحفظ: نحفظ بُعده عن المحل بالأمتار.
begin;

alter table public.shops
  add column attendance boolean not null default false,
  add column lat double precision check (lat between -90 and 90),
  add column lng double precision check (lng between -180 and 180),
  add column radius int not null default 200 check (radius in (100, 200, 500)),
  add constraint attendance_needs_place check (not attendance or (lat is not null and lng is not null));

create table public.attendance (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  person text not null default '',
  arrived_at timestamptz not null default now(),
  left_at timestamptz,
  meters int,
  edited boolean not null default false,
  check (left_at is null or (left_at > arrived_at and left_at <= arrived_at + interval '24 hours'))
);
create index attendance_shop on public.attendance (shop_id, arrived_at desc);
create index attendance_user on public.attendance (user_id, arrived_at desc);
alter table public.attendance enable row level security;
revoke all on public.attendance from anon, authenticated;

alter table public.notifications add column attendance_id bigint references public.attendance(id) on delete cascade,
  add column move text check (move in ('in','out'));
create index notifications_attendance on public.notifications (attendance_id);
alter table public.notifications drop constraint notifications_check;
alter table public.notifications add constraint notifications_check check (
  num_nonnulls(order_id, days, attendance_id) = case when shop_id is null then 0 else 1 end and (attendance_id is null) = (move is null));

-- المالك: تشغيل الميزة وموقع المحل
create function public.set_attendance(enabled boolean, new_lat double precision, new_lng double precision, new_radius int) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  select shop_id into sid from public.members where user_id = auth.uid() and role = 'owner';
  if sid is null or not public.shop_activated(sid) then raise exception 'owner only'; end if;
  if enabled and (new_lat is null or new_lng is null) then raise exception 'need_place'; end if;
  update public.shops set attendance = enabled, lat = new_lat, lng = new_lng, radius = coalesce(new_radius, 200) where id = sid;
end $$;

-- الموظف: وصلت أو غادرت. المسافة تُحسب هنا، والدقة تُعطى هامشاً حتى 100 متر
create function public.clock(direction text, at_lat double precision, at_lng double precision, accuracy double precision) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m public.members; s public.shops; open_row public.attendance; far double precision; row_id bigint;
begin
  select * into m from public.members where user_id = auth.uid() and role = 'staff' for update;
  if not found then raise exception 'staff only'; end if;
  select * into s from public.shops where id = m.shop_id;
  if not s.attendance then raise exception 'attendance_off'; end if;
  if not public.shop_active(s.id) then raise exception 'اشتراك المحل مش مفعّل'; end if;
  if direction is null or direction not in ('in','out') then raise exception 'bad_direction'; end if;
  if at_lat is null or at_lng is null or accuracy is null or accuracy < 0 or at_lat not between -90 and 90 or at_lng not between -180 and 180 then raise exception 'weak_location'; end if;
  far := 2 * 6371000 * asin(least(1, sqrt(power(sin(radians(at_lat - s.lat) / 2), 2)
    + cos(radians(s.lat)) * cos(radians(at_lat)) * power(sin(radians(at_lng - s.lng) / 2), 2))));
  if accuracy > 500 then raise exception 'weak_location'; end if;
  if far > s.radius + least(accuracy, 100) then raise exception 'too_far %', round(far); end if;
  -- دوام مفتوح منذ أكثر من 16 ساعة: نسي المغادرة، ويصلحه المالك
  select * into open_row from public.attendance where user_id = auth.uid() and shop_id = s.id and left_at is null
    and arrived_at > now() - interval '16 hours' order by arrived_at desc limit 1;
  if direction = 'in' then
    if open_row.id is not null then raise exception 'already_in'; end if;
    insert into public.attendance (shop_id, user_id, person, meters) values (s.id, auth.uid(), m.display_name, round(far)) returning id into row_id;
  else
    if open_row.id is null then raise exception 'not_in'; end if;
    update public.attendance set left_at = greatest(now(), arrived_at + interval '1 second') where id = open_row.id returning id into row_id;
  end if;
  insert into public.notifications (shop_id, attendance_id, actor, move) values (s.id, row_id, auth.uid(), direction);
  return jsonb_build_object('id', row_id);
end $$;

-- الموظف يرى دوامه، والمالك يرى دوام الجميع. first_day: أول يوم في الشهر
create function public.attendance_log(first_day date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare sid uuid; is_owner boolean; from_at timestamptz; to_at timestamptz;
begin
  select shop_id, role = 'owner' into sid, is_owner from public.members where user_id = auth.uid();
  if sid is null or not public.shop_activated(sid) then raise exception 'owner only'; end if;
  from_at := date_trunc('month', first_day::timestamp) at time zone 'Asia/Amman';
  to_at := (date_trunc('month', first_day::timestamp) + interval '1 month') at time zone 'Asia/Amman';
  return (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'user_id', a.user_id,
      'person', coalesce(nullif(a.person, ''), u.email::text, ''), 'arrived_at', a.arrived_at, 'left_at', a.left_at,
      'meters', a.meters, 'edited', a.edited) order by a.arrived_at desc), '[]'::jsonb)
    from public.attendance a left join auth.users u on u.id = a.user_id
    where a.shop_id = sid and (is_owner or a.user_id = auth.uid()) and a.arrived_at >= from_at and a.arrived_at < to_at);
end $$;

-- المالك يصلح السجل أو يضيف دواماً نسيه الموظف. تظهر عليه علامة "معدّل"
create function public.fix_attendance(row_id bigint, staff uuid, new_arrived timestamptz, new_left timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid; person_name text;
begin
  select shop_id into sid from public.members where user_id = auth.uid() and role = 'owner';
  if sid is null or not public.shop_activated(sid) then raise exception 'owner only'; end if;
  if new_arrived is null or new_arrived > now() or new_left > now() or new_left <= new_arrived or new_left > new_arrived + interval '24 hours' then raise exception 'bad_times'; end if;
  if row_id is null then
    select display_name into person_name from public.members where user_id = staff and shop_id = sid and role = 'staff';
    if not found then raise exception 'ما لقينا هالموظف'; end if;
    insert into public.attendance (shop_id, user_id, person, arrived_at, left_at, edited) values (sid, staff, person_name, new_arrived, new_left, true);
  else
    update public.attendance set arrived_at = new_arrived, left_at = new_left, edited = true where id = row_id and shop_id = sid;
    if not found then raise exception 'row_not_found'; end if;
  end if;
end $$;
create function public.delete_attendance(row_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.attendance a using public.members m where a.id = row_id and m.user_id = auth.uid() and m.role = 'owner' and a.shop_id = m.shop_id;
  if not found then raise exception 'row_not_found'; end if;
end $$;
revoke execute on function public.set_attendance(boolean, double precision, double precision, int), public.clock(text, double precision, double precision, double precision),
  public.attendance_log(date), public.fix_attendance(bigint, uuid, timestamptz, timestamptz), public.delete_attendance(bigint) from public, anon;
grant execute on function public.set_attendance(boolean, double precision, double precision, int), public.clock(text, double precision, double precision, double precision),
  public.attendance_log(date), public.fix_attendance(bigint, uuid, timestamptz, timestamptz), public.delete_attendance(bigint) to authenticated;

-- الإشعارات: نضيف الوصول والمغادرة
create or replace function public.my_notifications() returns jsonb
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
      'rows', coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'at', n.created_at, 'unread', n.id > seen, 'move', n.move,
        'title', n.title, 'body', n.body, 'days', n.days, 'number', o.number, 'customer', o.customer_name, 'total', o.total,
        'actor', case when n.actor is not null then coalesce(nullif(m.display_name, ''), nullif(a.person, ''), u.email::text) end) order by n.id desc), '[]'::jsonb))
      from mine n left join public.orders o on o.id = n.order_id
      left join public.attendance a on a.id = n.attendance_id
      left join auth.users u on u.id = n.actor
      left join public.members m on m.user_id = n.actor and m.shop_id = sid);
end $$;

create or replace function public.push_targets(note_id bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare n public.notifications; o public.orders; who text; title text; body text; clock_at timestamp;
begin
  select * into n from public.notifications where id = note_id;
  if not found then return null; end if;
  if n.actor is not null then
    select nullif(m.display_name, '') into who from public.members m where m.user_id = n.actor and m.shop_id = n.shop_id;
    who := coalesce(who, 'موظف');
  end if;
  if n.order_id is not null then
    select * into o from public.orders where id = n.order_id;
    title := 'طلب جديد #' || o.number || ' من ' || coalesce(who, 'موظف');
    body := o.customer_name || ' · ' || to_char(o.total, 'FM999990.00') || ' د.أ';
  elsif n.attendance_id is not null then
    clock_at := n.created_at at time zone 'Asia/Amman';
    title := who || case n.move when 'in' then ' وصل المحل' else ' غادر المحل' end;
    body := 'الساعة ' || to_char(clock_at, 'FMHH12:MI') || case when extract(hour from clock_at) < 12 then ' صباحاً' else ' مساءً' end;
  elsif n.days is not null then
    title := case n.days when 0 then 'اليوم آخر يوم في اشتراكك' when 1 then 'اشتراكك ينتهي غداً' else 'باقي ' || n.days || ' أيام على انتهاء اشتراكك' end;
    body := 'للتجديد افتح الإعدادات ثم «الاشتراك».';
  else title := n.title; body := n.body;
  end if;
  return jsonb_build_object('title', title, 'body', body, 'number', o.number, 'subs', (
    select coalesce(jsonb_agg(jsonb_build_object('endpoint', p.endpoint, 'p256dh', p.p256dh, 'auth', p.auth)), '[]'::jsonb)
      from public.push_subscriptions p join public.members m on m.user_id = p.user_id
      where case when n.shop_id is null then true else m.shop_id = n.shop_id and m.role = 'owner' end));
end $$;

commit;
