-- الخطوة 30: ادعُ محلاً. عندما يدفع المحل المدعو أول اشتراك: شهر هدية له وشهر لمن دعاه.
-- تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
begin;

alter table public.shops add column referral_code text unique;
create table public.referrals (
  shop_id uuid primary key references public.shops(id) on delete cascade,   -- المحل المدعو
  inviter uuid references public.shops(id) on delete set null,
  created_at timestamptz not null default now(),
  rewarded_at timestamptz,
  check (inviter is distinct from shop_id)
);
create index referrals_inviter on public.referrals (inviter);
alter table public.referrals enable row level security;
revoke all on public.referrals from anon, authenticated;

-- gift: 'inviter' لمن دعا، و'invited' للمدعو. اسم المحل المدعو في title
alter table public.notifications add column gift text check (gift in ('inviter','invited'));
alter table public.notifications drop constraint notifications_check;
alter table public.notifications add constraint notifications_check check (
  num_nonnulls(order_id, days, attendance_id, gift) = case when shop_id is null then 0 else 1 end
  and (attendance_id is null) = (move is null));

create function public.owner_shop() returns uuid
language sql stable security definer set search_path = '' as $$
  select shop_id from public.members where user_id = auth.uid() and role = 'owner'
$$;
-- هل يحق للمحل إدخال رمز دعوة؟ محل جديد لم يدفع بعد ولم يُسجَّل له من دعاه
create function public.referral_open(sid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.shops s where s.id = sid and s.plan = 'trial' and s.created_at > now() - interval '30 days')
    and not exists (select 1 from public.referrals where shop_id = sid)
    and not exists (select 1 from public.subscriptions where shop_id = sid)
$$;
create function public.my_referral() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare sid uuid := public.owner_shop(); code text;
begin
  if sid is null then raise exception 'owner only'; end if;
  select referral_code into code from public.shops where id = sid for update;
  while code is null loop
    begin
      -- بلا أحرف متشابهة (0/O و1/I/L)
      update public.shops set referral_code = (select string_agg(substr('23456789ABCDEFGHJKMNPQRSTUVWXYZ', 1 + get_byte(b, i) % 31, 1), '')
        from (select extensions.gen_random_bytes(6) b) x, generate_series(0, 5) i) where id = sid returning referral_code into code;
    exception when unique_violation then code := null;
    end;
  end loop;
  return jsonb_build_object('code', code,
    'joined', (select count(*) from public.referrals where inviter = sid),
    'paid', (select count(*) from public.referrals where inviter = sid and rewarded_at is not null),
    'gift', exists (select 1 from public.referrals where shop_id = sid and rewarded_at is null),
    'can_enter', public.referral_open(sid));
end $$;
create function public.use_referral(code text) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid := public.owner_shop(); host public.shops; mine public.shops;
begin
  if sid is null then raise exception 'owner only'; end if;
  select * into mine from public.shops where id = sid for update;
  if not public.referral_open(sid) then raise exception 'referral_closed'; end if;
  select * into host from public.shops where referral_code = upper(trim(use_referral.code));
  if not found then raise exception 'referral_unknown'; end if;
  -- لا يدعو أحد نفسه بحساب ثانٍ بالرقم نفسه، ولا يدعو محلان بعضهما
  if host.id = sid or (mine.phone <> '' and mine.phone = host.phone)
    or exists (select 1 from public.referrals where shop_id = host.id and inviter = sid) then raise exception 'referral_self'; end if;
  insert into public.referrals (shop_id, inviter) values (sid, host.id);
end $$;
revoke execute on function public.owner_shop(), public.referral_open(uuid) from public, anon, authenticated;
revoke execute on function public.my_referral(), public.use_referral(text) from public, anon;
grant execute on function public.my_referral(), public.use_referral(text) to authenticated;

create or replace function public.admin_extend(sid uuid, months int, new_plan text, amount numeric default null) returns date
language plpgsql security definer set search_path = '' as $$
declare until date; shop_name text; host uuid; gift boolean := false; today date := (now() at time zone 'Asia/Amman')::date;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if months is null or months not in (0, 1, 3, 12) then raise exception 'مدة غير مسموحة'; end if;
  if new_plan is null or new_plan not in ('basic','plus') then raise exception 'bad_plan'; end if;
  if months > 0 and (amount is null or amount < 0 or amount > 100000) then raise exception 'bad_amount'; end if;
  select s.active_until, s.name into until, shop_name from public.shops s where s.id = sid for update;
  if not found then raise exception 'ما لقينا المحل'; end if;
  if months = 0 and until is null then raise exception 'اشتراك المحل مش مفعّل'; end if;
  if new_plan = 'basic' and (select count(*) from public.members m where m.shop_id = sid and m.role = 'staff') > 1 then
    raise exception 'too_many_staff';
  end if;
  if months > 0 then
    -- أول دفعة حقيقية لمحل مدعو: شهر هدية للطرفين، مرة واحدة
    if amount > 0 then
      update public.referrals r set rewarded_at = now() where r.shop_id = sid and r.rewarded_at is null returning r.inviter into host;
      gift := found;
    end if;
    until := (greatest(until, today) + make_interval(months => months + gift::int))::date;
    insert into public.subscriptions (shop_id, shop_name, plan, months, amount, active_until)
      values (sid, shop_name, new_plan, admin_extend.months, round(admin_extend.amount, 2), until);
    if gift then
      insert into public.notifications (shop_id, gift) values (sid, 'invited');
      -- محل أوقفه المدير لا يعود للعمل بالهدية
      update public.shops s set active_until = (greatest(s.active_until, today) + interval '1 month')::date where s.id = host and s.active_until is not null;
      if found then insert into public.notifications (shop_id, gift, title) values (host, 'inviter', left(shop_name, 80)); end if;
    end if;
  end if;
  update public.shops s set active_until = until, plan = new_plan where s.id = sid;
  return until;
end $$;

drop function public.admin_list();
create function public.admin_list() returns table (shop_id uuid, name text, owner_email text, active_until date, plan text,
  staff_count bigint, owner_name text, phone text, created date, order_count bigint, last_order date, owner_id uuid, mine boolean, invited_by text, gift_given boolean, invited_count bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  return query select s.id, s.name, u.email::text, s.active_until, s.plan,
      (select count(*) from public.members x where x.shop_id = s.id and x.role = 'staff'),
      s.owner_name, s.phone, (s.created_at at time zone 'Asia/Amman')::date,
      (select count(*) from public.orders o where o.shop_id = s.id),
      (select (max(o.created_at) at time zone 'Asia/Amman')::date from public.orders o where o.shop_id = s.id),
      m.user_id, exists (select 1 from admin.users a where a.user_id = m.user_id),
      h.name, r.rewarded_at is not null, (select count(*) from public.referrals i where i.inviter = s.id)
    from public.shops s
    left join public.members m on m.shop_id = s.id and m.role = 'owner'
    left join auth.users u on u.id = m.user_id
    left join public.referrals r on r.shop_id = s.id
    left join public.shops h on h.id = r.inviter
    order by s.active_until asc nulls first, s.created_at desc;
end $$;
revoke execute on function public.admin_list() from public, anon;
grant execute on function public.admin_list() to authenticated;

-- الإشعارات: نضيف الهدية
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
        'title', n.title, 'body', n.body, 'days', n.days, 'gift', n.gift, 'number', o.number, 'customer', o.customer_name, 'total', o.total,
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

commit;
