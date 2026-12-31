-- الخطوة 33: نقاط الزبائن (بدل بطاقة الولاء)، وروابط صفحات المحل.
-- النقاط على ما تراه القاعدة فقط: المبلغ المدفوع، وزبون جديد دعاه زبون سابق. لا نقاط على التقييم أو المتابعة، فجوجل وفيسبوك يمنعان ذلك.
-- تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
begin;

alter table public.shops
  add column points_on boolean not null default false,
  add column points_since timestamptz,
  add column points_rate numeric(6,2) not null default 1 check (points_rate between 0.1 and 100),     -- نقاط لكل دينار
  add column points_referral int not null default 10 check (points_referral between 0 and 10000),    -- لكل طرف
  add column rewards jsonb not null default '[]' check (jsonb_typeof(rewards) = 'array'),             -- [{name, points, amount}]
  add column facebook text not null default '' check (facebook = '' or (char_length(facebook) <= 300 and facebook ~ '^https://((www|m|web)\.)?(facebook\.com|fb\.com|fb\.me)/[^\s"''<>]+$')),
  add column instagram text not null default '' check (instagram = '' or (char_length(instagram) <= 300 and instagram ~ '^https://(www\.)?instagram\.com/[^\s"''<>]+$')),
  add constraint points_since_set check (not points_on or points_since is not null);
alter table public.orders
  add column reward_name text not null default '' check (char_length(reward_name) <= 40),
  add column reward_points int not null default 0 check (reward_points >= 0),
  add column referred_by text not null default '' check (referred_by ~ '^[0-9]{0,15}$');

create table public.customer_points (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops(id) on delete cascade,
  phone text not null check (phone ~ '^[0-9]{9}$'),   -- آخر 9 خانات
  kind text not null check (kind in ('order', 'gift', 'invited', 'inviter')),
  points numeric(10,2) not null,
  order_id bigint not null references public.orders(id) on delete cascade,
  unique (order_id, kind)
);
create index customer_points_phone on public.customer_points (shop_id, phone);
alter table public.customer_points enable row level security;
revoke all on public.customer_points from anon, authenticated;

create function public.points_balance(sid uuid, core text) returns int
language sql stable security definer set search_path = '' as $$
  select floor(greatest(0, coalesce(sum(points), 0)))::int from public.customer_points where shop_id = sid and phone = core
$$;
-- زبون بلا طلبات سابقة، عدا الطلب المذكور
create function public.is_new_customer(sid uuid, core text, except_order bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.orders o where o.shop_id = sid and o.customer_phone <> '' and right(o.customer_phone, 9) = core
    and o.status <> 'cancelled' and o.id is distinct from except_order)
$$;

create function public.guard_points() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s public.shops; core text := right(new.customer_phone, 9); friend text := right(new.referred_by, 9);
begin
  if tg_op = 'UPDATE' then new.referred_by := ''; return new; end if;   -- عند الإلغاء
  if new.reward_points = 0 then new.reward_name := ''; end if;
  if new.reward_points = 0 and new.referred_by = '' then return new; end if;
  select * into s from public.shops where id = new.shop_id;
  if not s.points_on or length(core) < 9 then raise exception 'points_off'; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.shop_id::text || core, 0));
  if new.reward_points > 0 then
    if not exists (select 1 from jsonb_array_elements(s.rewards) r where r->>'name' = new.reward_name and (r->>'points')::int = new.reward_points) then raise exception 'reward_unknown'; end if;
    if public.points_balance(s.id, core) < new.reward_points then raise exception 'points_short'; end if;
  end if;
  if new.referred_by <> '' and (length(friend) < 9 or friend = core or public.is_new_customer(s.id, friend, null) or not public.is_new_customer(s.id, core, null)) then
    raise exception 'friend_unknown'; end if;
  return new;
end $$;
create trigger orders_guard_points before insert on public.orders for each row execute function public.guard_points();
create trigger orders_cancel_points before update of status on public.orders for each row when (new.status = 'cancelled' and old.referred_by <> '') execute function public.guard_points();

-- يعيد حساب نقاط الطلب عند كل دفعة أو تعديل أو إلغاء
create function public.count_points() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s public.shops; core text := right(new.customer_phone, 9);
begin
  select * into s from public.shops where id = new.shop_id;
  if new.status = 'cancelled' or length(core) < 9 then
    delete from public.customer_points where order_id = new.id;
    return null;
  end if;
  update public.customer_points set phone = core where order_id = new.id and kind <> 'inviter' and phone <> core;
  if not s.points_on or new.created_at < s.points_since then return null; end if;
  insert into public.customer_points (shop_id, phone, kind, points, order_id) values (s.id, core, 'order', round(new.paid * s.points_rate, 2), new.id)
    on conflict (order_id, kind) do update set points = excluded.points
      where not exists (select 1 where tg_op = 'UPDATE' and old.paid = new.paid);
  if tg_op = 'INSERT' and new.reward_points > 0 then
    insert into public.customer_points (shop_id, phone, kind, points, order_id) values (s.id, core, 'gift', -new.reward_points, new.id);
  end if;
  if new.referred_by <> '' and new.paid > 0 and s.points_referral > 0 then
    insert into public.customer_points (shop_id, phone, kind, points, order_id)
      values (s.id, core, 'invited', s.points_referral, new.id), (s.id, right(new.referred_by, 9), 'inviter', s.points_referral, new.id)
      on conflict (order_id, kind) do nothing;
  end if;
  return null;
end $$;
create trigger orders_count_points after insert or update of paid, status, customer_phone on public.orders for each row execute function public.count_points();

create function public.set_points(is_on boolean, rate numeric, referral int, new_rewards jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid := public.owner_shop(); clean jsonb;
begin
  if sid is null or not public.shop_activated(sid) then raise exception 'owner only'; end if;
  if not coalesce(is_on, false) then update public.shops set points_on = false where id = sid; return; end if;
  if rate is null or rate not between 0.1 and 100 or referral is null or referral not between 0 and 10000 then raise exception 'bad_points'; end if;
  if new_rewards is null or jsonb_typeof(new_rewards) <> 'array' or jsonb_array_length(new_rewards) not between 1 and 10 then raise exception 'bad_rewards'; end if;
  if exists (select 1 from jsonb_array_elements(new_rewards) r where jsonb_typeof(r) <> 'object' or jsonb_typeof(r->'name') is distinct from 'string'
      or char_length(trim(r->>'name')) not between 1 and 40 or jsonb_typeof(r->'points') is distinct from 'number' or jsonb_typeof(r->'amount') is distinct from 'number') then raise exception 'bad_rewards'; end if;
  if exists (select 1 from jsonb_array_elements(new_rewards) r where (r->>'points')::numeric not between 1 and 100000 or (r->>'points')::numeric % 1 <> 0
      or (r->>'amount')::numeric <= 0 or (r->>'amount')::numeric > 10000) then raise exception 'bad_rewards'; end if;
  select jsonb_agg(jsonb_build_object('name', trim(r->>'name'), 'points', (r->>'points')::numeric::int, 'amount', round((r->>'amount')::numeric, 2)) order by (r->>'points')::numeric, n)
    into clean from jsonb_array_elements(new_rewards) with ordinality x(r, n);
  update public.shops set points_on = true, points_since = coalesce(points_since, now()), points_rate = rate, points_referral = referral, rewards = clean where id = sid;
end $$;
create function public.points_status(phone text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.shops; core text := right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 9);
begin
  select sh.* into s from public.shops sh join public.members m on m.shop_id = sh.id where m.user_id = auth.uid();
  if s.id is null or not s.points_on or length(core) < 9 then return null; end if;
  return jsonb_build_object('balance', public.points_balance(s.id, core), 'new', public.is_new_customer(s.id, core, null));
end $$;
create function public.set_links(new_review text, new_facebook text, new_instagram text) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid := public.owner_shop();
begin
  if sid is null or not public.shop_activated(sid) then raise exception 'owner only'; end if;
  update public.shops set review_url = trim(coalesce(new_review, '')), facebook = trim(coalesce(new_facebook, '')), instagram = trim(coalesce(new_instagram, '')) where id = sid;
exception when check_violation then raise exception 'bad_link';
end $$;
revoke execute on function public.points_balance(uuid, text), public.is_new_customer(uuid, text, bigint), public.guard_points(), public.count_points() from public, anon, authenticated;
revoke execute on function public.set_points(boolean, numeric, int, jsonb), public.points_status(text), public.set_links(text, text, text) from public, anon;
grant execute on function public.set_points(boolean, numeric, int, jsonb), public.points_status(text), public.set_links(text, text, text) to authenticated;

-- صفحة المتابعة: النقاط والهدايا وصفحات المحل
create or replace function public.track_order(code text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('shop', s.name, 'number', o.number, 'status', o.status,
      'created', (o.created_at at time zone 'Asia/Amman')::date, 'due', o.due_date, 'time', to_char(o.visit_time, 'HH24:MI'),
      'delivery', 'delivery' = any(coalesce(o.tags, '{}')), 'total', o.total, 'paid', o.paid,
      'review', case when o.status = 'delivered' then nullif(s.review_url, '') end,
      'facebook', nullif(s.facebook, ''), 'instagram', nullif(s.instagram, ''),
      'points', case when s.points_on and o.status <> 'cancelled' and length(o.customer_phone) >= 9 then
        jsonb_build_object('balance', public.points_balance(s.id, right(o.customer_phone, 9)), 'rate', s.points_rate, 'referral', s.points_referral,
          'rewards', (select jsonb_agg(jsonb_build_object('name', r->>'name', 'points', r->'points') order by n) from jsonb_array_elements(s.rewards) with ordinality x(r, n))) end,
      'items', (select coalesce(jsonb_agg(jsonb_build_object('name', x.i->>'name', 'qty', x.i->'qty') order by x.n), '[]'::jsonb)
        from jsonb_array_elements(o.items) with ordinality x(i, n)))
    from public.orders o join public.shops s on s.id = o.shop_id
    where o.track = track_order.code
      and (o.status not in ('delivered', 'cancelled') or coalesce(o.closed_at, o.cancelled_at, o.created_at) > now() - interval '60 days')
$$;

-- مسح الزبون يمسح نقاطه ورقمه من طلبات من دعاهم
do $do$
declare def text := pg_get_functiondef('public.erase_customer(bigint)'::regprocedure); old text := 'delete from public.order_edits h using';
begin
  if position(old in def) = 0 then raise exception 'erase_customer text not found'; end if;
  execute replace(def, old, $q$delete from public.customer_points c where c.shop_id = sid and c.phone = core;
  update public.orders o set referred_by = '' where o.shop_id = sid and o.referred_by <> '' and right(o.referred_by, 9) = core;
  $q$ || old);
end $do$;

commit;
