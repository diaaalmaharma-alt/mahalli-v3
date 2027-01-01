-- الخطوة 39: أدوات صاحب المشروع: خبر المحل الجديد، سجل الأخطاء، ملاحظات المتابعة، وتأكيد الدفع للمحل.
-- تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
begin;
alter table public.notifications add column topic text check (topic in ('new_shop', 'shop_error', 'paid', 'extended')),
  add column about uuid references public.shops(id) on delete cascade;
create index notifications_about on public.notifications (about) where about is not null;
alter table public.notifications drop constraint notifications_check;
alter table public.notifications add constraint notifications_check check (
  num_nonnulls(order_id, days, attendance_id, gift, request_id, topic) = case when shop_id is null then 0 else 1 end
  and (attendance_id is null) = (move is null));

-- إشعار لصاحب المشروع نفسه، على محله
create function admin.tell(new_topic text, sid uuid, new_title text, new_body text) returns void language sql security definer set search_path = '' as $$
  insert into public.notifications (shop_id, topic, about, title, body)
    select m.shop_id, new_topic, sid, left(new_title, 80), left(new_body, 500) from public.members m join admin.users a on a.user_id = m.user_id where m.role = 'owner'
$$;
revoke all on function admin.tell(text, uuid, text, text) from public, anon, authenticated;

create or replace function public.create_shop(shop_name text, owner_name text default '', owner_phone text default '') returns uuid
language plpgsql security definer set search_path = '' as $$
declare new_id uuid;
begin
  if auth.uid() is null then raise exception 'login required'; end if;
  -- 14 يوماً مع يوم التسجيل
  insert into public.shops (name, plan, active_until, owner_name, phone)
    values (shop_name, 'trial', (now() at time zone 'Asia/Amman')::date + 13, trim(coalesce(create_shop.owner_name, '')), coalesce(owner_phone, ''))
    returning id into new_id;
  insert into public.members (user_id, shop_id, role) values (auth.uid(), new_id, 'owner');
  begin
    if not public.is_admin() then perform admin.tell('new_shop', new_id, shop_name, trim(coalesce(create_shop.owner_name, ''))); end if;
  exception when others then raise warning 'tell: %', sqlerrm; -- الإشعار لا يوقف التسجيل
  end;
  return new_id;
end $$;

/* سجل الأخطاء: نص الخطأ التقني فقط، دون أسماء الزبائن أو أرقامهم */
create table public.app_errors (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops(id) on delete cascade,
  version int not null, message text not null check (char_length(message) <= 300), place text not null default '' check (char_length(place) <= 200),
  device text not null default '' check (char_length(device) <= 60), hits int not null default 1,
  first_at timestamptz not null default now(), last_at timestamptz not null default now(),
  unique (shop_id, version, message, place));
alter table public.app_errors enable row level security;
revoke all on public.app_errors from anon, authenticated;
create function public.report_error(new_message text, new_place text, new_version int, new_device text) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid; clean text; spot text := left(regexp_replace(coalesce(new_place, ''), '[^A-Za-z0-9_.:/ -]', '', 'g'), 200); shop_name text;
begin
  select m.shop_id into sid from public.members m where m.user_id = auth.uid();
  if sid is null then return; end if;
  -- حماية ثانية غير التي في التطبيق: لا كلام عربي ولا بريد ولا أرقام طويلة
  clean := regexp_replace(coalesce(new_message, ''), '[^\s@]+@[^\s@]+', '@', 'g');
  clean := regexp_replace(clean, '[0-9٠-٩][0-9٠-٩ +-]{3,}', '#', 'g');
  clean := left(trim(regexp_replace(clean, '[\u0600-\u06FF][\u0600-\u06FF\s]*', '… ', 'g')), 300);
  if clean = '' then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('err' || sid::text, 0));
  update public.app_errors set hits = hits + 1, last_at = now() where shop_id = sid and version = new_version and message = clean and place = spot;
  if found then return; end if;
  delete from public.app_errors where last_at < now() - interval '60 days';
  if (select count(*) from public.app_errors where shop_id = sid and first_at > now() - interval '1 day') >= 20 then return; end if;
  insert into public.app_errors (shop_id, version, message, place, device) values (sid, coalesce(new_version, 0), clean, spot, left(coalesce(new_device, ''), 60));
  -- إشعار واحد في اليوم عن كل محل
  if not exists (select 1 from public.notifications where about = sid and topic = 'shop_error' and created_at > now() - interval '1 day') then
    select name into shop_name from public.shops where id = sid;
    perform admin.tell('shop_error', sid, shop_name, clean);
  end if;
end $$;
create function public.admin_errors() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.last_at desc), '[]'::jsonb) from (
    select e.id, e.shop_id, s.name as shop, e.version, e.message, e.place, e.device, e.hits, e.last_at from public.app_errors e join public.shops s on s.id = e.shop_id order by e.last_at desc limit 100) x);
end $$;
create function public.admin_clear_error(row_id bigint) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  delete from public.app_errors where id = row_id;
end $$;

/* ملاحظات المتابعة: لصاحب المشروع وحده */
create table admin.shop_notes (shop_id uuid primary key references public.shops(id) on delete cascade, note text not null default '' check (char_length(note) <= 1000), contacted_on date);
alter table admin.shop_notes enable row level security;
revoke all on admin.shop_notes from anon, authenticated;
create function public.admin_save_note(sid uuid, new_note text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  insert into admin.shop_notes (shop_id, note) values (sid, left(trim(coalesce(new_note, '')), 1000)) on conflict (shop_id) do update set note = excluded.note;
end $$;
create function public.admin_contacted(sid uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  insert into admin.shop_notes (shop_id, contacted_on) values (sid, (now() at time zone 'Asia/Amman')::date) on conflict (shop_id) do update set contacted_on = excluded.contacted_on;
end $$;

drop function public.admin_list();
create function public.admin_list() returns table (shop_id uuid, name text, owner_email text, active_until date, plan text, staff_count bigint, owner_name text, phone text, created date, order_count bigint, last_order date,
  owner_id uuid, mine boolean, invited_by text, gift_given boolean, invited_count bigint, note text, contacted_on date, errors bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  return query select s.id, s.name, u.email::text, s.active_until, s.plan,
      (select count(*) from public.members x where x.shop_id = s.id and x.role = 'staff'),
      s.owner_name, s.phone, (s.created_at at time zone 'Asia/Amman')::date,
      (select count(*) from public.orders o where o.shop_id = s.id),
      (select (max(o.created_at) at time zone 'Asia/Amman')::date from public.orders o where o.shop_id = s.id),
      m.user_id, exists (select 1 from admin.users a where a.user_id = m.user_id),
      h.name, r.rewarded_at is not null, (select count(*) from public.referrals i where i.inviter = s.id),
      coalesce(n.note, ''), n.contacted_on, (select count(*) from public.app_errors e where e.shop_id = s.id)
    from public.shops s
    left join public.members m on m.shop_id = s.id and m.role = 'owner'
    left join auth.users u on u.id = m.user_id
    left join public.referrals r on r.shop_id = s.id
    left join public.shops h on h.id = r.inviter
    left join admin.shop_notes n on n.shop_id = s.id
    order by s.active_until asc nulls first, s.created_at desc;
end $$;

do $do$
declare def text; old text;
begin
  def := pg_get_functiondef('public.admin_extend(uuid,integer,text,numeric)'::regprocedure);
  old := 'update public.shops s set active_until = until, plan = new_plan where s.id = sid;';
  if position(old in def) = 0 then raise exception 'admin_extend text'; end if;
  execute replace(def, old, old || $q$
  if months > 0 then insert into public.notifications (shop_id, topic, title) values (sid, case when amount > 0 then 'paid' else 'extended' end, to_char(until, 'DD/MM/YYYY')); end if;$q$);
  def := pg_get_functiondef('public.my_notifications()'::regprocedure);
  old := '''title'', n.title,';
  if position(old in def) = 0 then raise exception 'my_notifications text'; end if;
  execute replace(def, old, '''topic'', n.topic, ''about'', n.about, ' || old);
  def := pg_get_functiondef('public.push_targets(bigint)'::regprocedure);
  old := 'else title := n.title; body := n.body;';
  if position(old in def) = 0 then raise exception 'push_targets text'; end if;
  execute replace(def, old, $q$elsif n.topic = 'new_shop' then title := 'محل جديد سجّل: ' || n.title; body := 'رحّب به من «إدارة المحلات».';
  elsif n.topic = 'shop_error' then title := 'خلل عند «' || n.title || '»'; body := 'التفاصيل في «إدارة المحلات».';
  elsif n.topic is not null then title := case n.topic when 'paid' then 'وصلت دفعتك ✅' else 'مدّدنا اشتراكك ✅' end; body := 'اشتراكك فعّال حتى ' || n.title || '.';
  $q$ || old);
end $do$;

revoke all on function public.report_error(text, text, int, text), public.admin_errors(), public.admin_clear_error(bigint), public.admin_save_note(uuid, text), public.admin_contacted(uuid), public.admin_list() from public, anon;
grant execute on function public.report_error(text, text, int, text), public.admin_errors(), public.admin_clear_error(bigint), public.admin_save_note(uuid, text), public.admin_contacted(uuid), public.admin_list() to authenticated;
commit;
