-- الخطوة 32: طلبات الزبائن من رابط المحل، بطاقة الولاء، ورابط تقييم جوجل.
-- تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
begin;

alter table public.shops
  add column review_url text not null default '' check (review_url = '' or (char_length(review_url) <= 300
    and review_url ~ '^https://(g\.page/|maps\.app\.goo\.gl/|goo\.gl/maps/|share\.google/|search\.google\.com/|(www\.|maps\.)?google\.[a-z.]{2,6}/)[^\s"''<>]+$')),
  add column loyalty_every int check (loyalty_every between 2 and 100),
  add column loyalty_amount numeric(8,2) check (loyalty_amount > 0),
  add column loyalty_since timestamptz,
  add column page_code text unique,
  add column page_open boolean not null default false,
  add constraint loyalty_complete check (num_nonnulls(loyalty_every, loyalty_amount, loyalty_since) in (0, 3));

create function public.set_review(new_url text) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid := public.owner_shop();
begin
  if sid is null or not public.shop_activated(sid) then raise exception 'owner only'; end if;
  update public.shops set review_url = trim(coalesce(new_url, '')) where id = sid;
exception when check_violation then raise exception 'bad_review_url';
end $$;
-- null لإيقافها. تعديل الأرقام لا يصفّر عدّ الزبائن
create function public.set_loyalty(new_every int, new_amount numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid := public.owner_shop();
begin
  if sid is null or not public.shop_activated(sid) then raise exception 'owner only'; end if;
  if new_every is null then
    update public.shops set loyalty_every = null, loyalty_amount = null, loyalty_since = null where id = sid;
  elsif new_every not between 2 and 100 or coalesce(new_amount, 0) <= 0 or new_amount > 10000 then raise exception 'bad_loyalty';
  else update public.shops set loyalty_every = new_every, loyalty_amount = round(new_amount, 2), loyalty_since = coalesce(loyalty_since, now()) where id = sid;
  end if;
end $$;
create function public.set_page(is_open boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare sid uuid := public.owner_shop(); code text;
begin
  if sid is null or not public.shop_activated(sid) then raise exception 'owner only'; end if;
  update public.shops set page_open = coalesce(is_open, false), page_code = coalesce(page_code, substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))
    where id = sid returning page_code into code;
  return code;
end $$;

/* ===== بطاقة الولاء ===== */
alter table public.orders add column loyalty_gift boolean not null default false;
create index orders_phone on public.orders (shop_id, right(customer_phone, 9)) where customer_phone <> '';
-- طلبات الزبون منذ آخر هدية (بالهاتف، وإلا برقم اللوحة). بلا الملغاة وبلا غسلات الاشتراك
create function public.loyalty_count(sid uuid, by_phone text, by_plate text) returns int
language sql stable security definer set search_path = '' as $$
  with mine as (
    select o.id, o.loyalty_gift from public.orders o join public.shops s on s.id = o.shop_id
      where o.shop_id = sid and o.status <> 'cancelled' and o.membership_id is null and o.created_at >= s.loyalty_since
        and case when length(by_phone) >= 9 then o.customer_phone <> '' and right(o.customer_phone, 9) = right(by_phone, 9)
          else by_plate <> '' and o.plate <> '' and o.plate_key = by_plate end)
  select count(*)::int from mine where not loyalty_gift and id > coalesce((select max(id) from mine where loyalty_gift), 0)
$$;
create function public.loyalty_status(phone text, plate text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.shops; n int; key text := regexp_replace(coalesce(plate, ''), '[^0-9A-Za-zء-ي]', '', 'g');
begin
  select sh.* into s from public.shops sh join public.members m on m.shop_id = sh.id where m.user_id = auth.uid();
  if s.id is null or s.loyalty_every is null then return null; end if;
  n := public.loyalty_count(s.id, regexp_replace(coalesce(phone, ''), '\D', '', 'g'), key);
  return jsonb_build_object('count', n, 'every', s.loyalty_every, 'amount', s.loyalty_amount);
end $$;
create function public.guard_loyalty() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.loyalty_gift and public.loyalty_count(new.shop_id, new.customer_phone, regexp_replace(new.plate, '[^0-9A-Za-zء-ي]', '', 'g'))
      < coalesce((select loyalty_every from public.shops where id = new.shop_id), 1000000) then raise exception 'loyalty_not_yet'; end if;
  return new;
end $$;
create trigger orders_guard_loyalty before insert on public.orders for each row execute function public.guard_loyalty();

/* ===== طلبات الزبائن ===== */
create table public.customer_requests (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 60),
  phone text not null check (phone ~ '^[0-9]{9,15}$'),
  section text not null default '' check (char_length(section) <= 20),
  address text not null default '' check (char_length(address) <= 500),
  note text not null default '' check (char_length(note) <= 300),
  wanted date,
  status text not null default 'new' check (status in ('new', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  handled_by uuid
);
create index customer_requests_shop on public.customer_requests (shop_id, id desc);
alter table public.customer_requests enable row level security;
revoke all on public.customer_requests from anon, authenticated;
grant select on public.customer_requests to authenticated;
create policy "members read requests" on public.customer_requests for select to authenticated
  using (shop_id in (select m.shop_id from public.members m where m.user_id = (select auth.uid())));
create table public.request_attempts (ip text not null, at timestamptz not null default now());
alter table public.request_attempts enable row level security;
revoke all on public.request_attempts from anon, authenticated;

alter table public.notifications add column request_id bigint references public.customer_requests(id) on delete cascade;
create index notifications_request on public.notifications (request_id) where request_id is not null;
alter table public.notifications drop constraint notifications_check;
alter table public.notifications add constraint notifications_check check (
  num_nonnulls(order_id, days, attendance_id, gift, request_id) = case when shop_id is null then 0 else 1 end
  and (attendance_id is null) = (move is null));

-- الصفحة العامة: اسم المحل وأقسامه فقط، إذا فتحها المالك واشتراكه سارٍ
create function public.shop_page(code text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', s.name, 'sections', coalesce((select c.data->'sections' from public.catalogs c where c.shop_id = s.id), '[]'::jsonb))
    from public.shops s where s.page_code = shop_page.code and s.page_open and s.active_until >= (now() at time zone 'Asia/Amman')::date
$$;
create function public.send_request(code text, person text, mobile text, wanted_section text, place text, details text, wanted_on date) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid; headers jsonb := nullif(current_setting('request.headers', true), '')::jsonb; from_ip text; number text := regexp_replace(coalesce(mobile, ''), '\D', '', 'g'); rid bigint;
  today date := (now() at time zone 'Asia/Amman')::date;
begin
  select s.id into sid from public.shops s where s.page_code = send_request.code and s.page_open and s.active_until >= today;
  if sid is null then raise exception 'page_closed'; end if;
  if char_length(trim(coalesce(person, ''))) not between 1 and 60 then raise exception 'need_name'; end if;
  if number !~ '^[0-9]{9,15}$' then raise exception 'bad_phone'; end if;
  if char_length(coalesce(place, '')) > 500 or char_length(coalesce(details, '')) > 300 or char_length(coalesce(wanted_section, '')) > 20
    or wanted_on < today or wanted_on > today + 60 then raise exception 'bad_request'; end if;
  -- حدود ضد الإزعاج: لكل جهاز في الساعة، ولكل رقم، ولكل محل في اليوم
  perform pg_advisory_xact_lock(7731);
  from_ip := left(coalesce(headers->>'cf-connecting-ip', headers->>'x-forwarded-for', '-'), 60);
  delete from public.request_attempts where at < now() - interval '1 hour';
  if (select count(*) from public.request_attempts a where a.ip = from_ip) >= 6
    or (select count(*) from public.customer_requests r where r.shop_id = sid and r.status = 'new' and right(r.phone, 9) = right(number, 9)) >= 3
    or (select count(*) from public.customer_requests r where r.shop_id = sid and r.created_at > now() - interval '1 day') >= 60 then raise exception 'too_many'; end if;
  insert into public.request_attempts (ip) values (from_ip);
  delete from public.customer_requests r where r.shop_id = sid and r.created_at < now() - interval '90 days';
  insert into public.customer_requests (shop_id, name, phone, section, address, note, wanted)
    values (sid, trim(person), number, coalesce(wanted_section, ''), trim(coalesce(place, '')), trim(coalesce(details, '')), wanted_on) returning id into rid;
  insert into public.notifications (shop_id, request_id) values (sid, rid);
end $$;
create function public.handle_request(rid bigint, accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.customer_requests r set status = case when accept then 'accepted' else 'declined' end, handled_by = auth.uid()
    where r.id = rid and r.status = 'new' and r.shop_id = (select m.shop_id from public.members m where m.user_id = auth.uid());
  if not found then raise exception 'request_gone'; end if;
end $$;

revoke execute on function public.loyalty_count(uuid, text, text), public.guard_loyalty() from public, anon, authenticated;
revoke execute on function public.set_review(text), public.set_loyalty(int, numeric), public.set_page(boolean), public.loyalty_status(text, text), public.handle_request(bigint, boolean),
  public.shop_page(text), public.send_request(text, text, text, text, text, text, date) from public, anon;
grant execute on function public.set_review(text), public.set_loyalty(int, numeric), public.set_page(boolean), public.loyalty_status(text, text), public.handle_request(bigint, boolean) to authenticated;
grant execute on function public.shop_page(text), public.send_request(text, text, text, text, text, text, date) to anon, authenticated;

-- صفحة المتابعة: رابط التقييم بعد التسليم، وعدّ بطاقة الولاء
create or replace function public.track_order(code text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('shop', s.name, 'number', o.number, 'status', o.status,
      'created', (o.created_at at time zone 'Asia/Amman')::date, 'due', o.due_date, 'time', to_char(o.visit_time, 'HH24:MI'),
      'delivery', 'delivery' = any(coalesce(o.tags, '{}')), 'total', o.total, 'paid', o.paid,
      'review', case when o.status = 'delivered' then nullif(s.review_url, '') end,
      'loyalty', case when s.loyalty_every is not null and o.status <> 'cancelled' and o.membership_id is null and (o.customer_phone <> '' or o.plate <> '') then
        jsonb_build_object('count', public.loyalty_count(s.id, o.customer_phone, coalesce(o.plate_key, '')), 'every', s.loyalty_every, 'amount', s.loyalty_amount) end,
      'items', (select coalesce(jsonb_agg(jsonb_build_object('name', x.i->>'name', 'qty', x.i->'qty') order by x.n), '[]'::jsonb)
        from jsonb_array_elements(o.items) with ordinality x(i, n)))
    from public.orders o join public.shops s on s.id = o.shop_id
    where o.track = track_order.code
      and (o.status not in ('delivered', 'cancelled') or coalesce(o.closed_at, o.cancelled_at, o.created_at) > now() - interval '60 days')
$$;

-- الإشعارات: نضيف طلب الزبون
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
        'title', n.title, 'body', n.body, 'days', n.days, 'gift', n.gift, 'request', n.request_id, 'person', q.name, 'section', q.section, 'number', o.number, 'customer', o.customer_name, 'total', o.total,
        'actor', case when n.actor is not null then coalesce(nullif(m.display_name, ''), nullif(a.person, ''), u.email::text) end) order by n.id desc), '[]'::jsonb))
      from mine n left join public.orders o on o.id = n.order_id
      left join public.customer_requests q on q.id = n.request_id
      left join public.attendance a on a.id = n.attendance_id
      left join auth.users u on u.id = n.actor
      left join public.members m on m.user_id = n.actor and m.shop_id = sid);
end $$;

create or replace function public.push_targets(note_id bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare n public.notifications; o public.orders; who text; title text; body text; clock_at timestamp; q public.customer_requests;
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
  elsif n.request_id is not null then
    select * into q from public.customer_requests where id = n.request_id;
    title := 'زبون يطلب خدمة: ' || q.name;
    body := concat_ws(' · ', nullif(q.section, ''), nullif(left(q.note, 80), ''));
    if body = '' then body := 'افتح الطلبات لتراه.'; end if;
  elsif n.gift is not null then
    title := 'وصلك شهر مجاني 🎁';
    body := case n.gift when 'inviter' then 'اشترك «' || n.title || '» من دعوتك، فأضفنا شهراً إلى اشتراكك.' else 'أضفنا شهراً هدية إلى اشتراكك لأنك سجّلت بدعوة.' end;
  else title := n.title; body := n.body;
  end if;
  return jsonb_build_object('title', title, 'body', body, 'number', o.number, 'subs', (
    select coalesce(jsonb_agg(jsonb_build_object('endpoint', p.endpoint, 'p256dh', p.p256dh, 'auth', p.auth)), '[]'::jsonb)
      from public.push_subscriptions p join public.members m on m.user_id = p.user_id
      where case when n.shop_id is null then true else m.shop_id = n.shop_id and m.role = 'owner' end));
end $$;

-- مسح الزبون يمسح طلباته من الرابط أيضاً
create or replace function public.erase_customer(order_id bigint) returns int
language plpgsql security definer set search_path = '' as $$
declare sid uuid; core text; n int;
begin
  select shop_id into sid from public.members where user_id = auth.uid() and role = 'owner';
  if sid is null or not public.shop_activated(sid) then raise exception 'owner only'; end if;
  select right(regexp_replace(o.customer_phone, '\D', '', 'g'), 9) into core
    from public.orders o where o.id = erase_customer.order_id and o.shop_id = sid;
  if core is null or length(core) < 9 then raise exception 'order_not_found'; end if;
  create temp table if not exists erase_ids (id bigint) on commit drop;
  truncate pg_temp.erase_ids;
  insert into pg_temp.erase_ids select o.id from public.orders o
    where o.shop_id = sid and right(regexp_replace(o.customer_phone, '\D', '', 'g'), 9) = core for update;
  if exists (select 1 from public.orders o join pg_temp.erase_ids e on e.id = o.id where o.status in ('received','ready')) then
    raise exception 'customer_has_open'; end if;
  if exists (select 1 from public.orders o join pg_temp.erase_ids e on e.id = o.id where o.status = 'delivered' and o.total > o.paid) then
    raise exception 'customer_has_debt'; end if;
  if exists (select 1 from public.order_photos p join pg_temp.erase_ids e on e.id = p.order_id) then
    raise exception 'photos_remain'; end if;
  delete from public.memberships ms where ms.shop_id = sid and length(ms.mobile) >= 9 and right(ms.mobile, 9) = core;
  delete from public.customer_requests r where r.shop_id = sid and right(r.phone, 9) = core;
  delete from public.order_edits h using pg_temp.erase_ids e where h.order_id = e.id;
  update public.orders o set customer_name = 'زبون محذوف', customer_phone = '', plate = '', address = '', visit_time = null, note = '', edited_at = null,
      cancel_reason = case when o.cancel_reason is null then null else '-' end
    from pg_temp.erase_ids e where o.id = e.id;
  get diagnostics n = row_count;
  return n;
end $$;

commit;
