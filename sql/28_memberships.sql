-- الخطوة 28: اشتراكات غسيل السيارات. تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
-- دفعة الاشتراك تُسجَّل طلباً مُسلَّماً، فتدخل الصندوق والإيرادات والديون مثل أي طلب.
begin;

create table public.memberships (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops(id) on delete cascade,
  name text not null default '' check (char_length(name) <= 100),
  mobile text not null default '' check (mobile ~ '^([0-9]{9,17})?$'),
  plate text not null default '' check (char_length(plate) <= 20),
  price numeric(10,2) not null check (price >= 0 and price <= 100000),
  washes int check (washes between 1 and 1000),       -- لكل فترة. فارغ: بلا حد
  remaining int check (remaining >= 0),
  months int not null default 1 check (months in (1, 3, 6, 12)),
  starts_on date not null,
  ends_on date not null,
  note text not null default '' check (char_length(note) <= 300),
  stopped_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check (length(trim(name)) > 0 or length(trim(plate)) > 0),
  check ((washes is null) = (remaining is null))
);
create index memberships_shop on public.memberships (shop_id);
create table public.membership_visits (
  id bigint generated always as identity primary key,
  membership_id bigint not null references public.memberships(id) on delete cascade,
  at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index membership_visits_member on public.membership_visits (membership_id, id desc);
alter table public.memberships enable row level security;
alter table public.membership_visits enable row level security;
revoke all on public.memberships, public.membership_visits from anon, authenticated;
alter table public.orders add column membership_id bigint references public.memberships(id) on delete set null;
create index orders_membership on public.orders (membership_id) where membership_id is not null;

-- المحل الذي يعمل فيه صاحب الطلب. adding: يحتاج اشتراك محل فعّال
create function public.my_shop(adding boolean) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare sid uuid;
begin
  select shop_id into sid from public.members where user_id = auth.uid();
  if sid is null or not public.shop_activated(sid) then raise exception 'permission denied'; end if;
  if adding and not public.shop_active(sid) then raise exception 'اشتراك المحل مش مفعّل'; end if;
  return sid;
end $$;

-- طلب بقيمة الفترة: مدفوع كله، أو دين
create function public.membership_order(mid bigint, paid_now boolean, method text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare m public.memberships; num bigint;
begin
  if method is null or method not in ('cash','cliq') then raise exception 'bad_method'; end if;
  select * into m from public.memberships where id = mid;
  insert into public.orders (shop_id, customer_name, customer_phone, plate, items, total, paid, pay_method, status, due_date, membership_id)
    values (m.shop_id, coalesce(nullif(trim(m.name), ''), m.plate), m.mobile, m.plate,
      jsonb_build_array(jsonb_build_object('name', 'اشتراك غسيل' || case when m.washes is null then '' else ' (' || m.washes || ' غسلات)' end, 'price', m.price, 'qty', 1, 'cat', 'سيارات')),
      m.price, case when paid_now then m.price else 0 end, method, 'delivered', (now() at time zone 'Asia/Amman')::date, m.id)
    returning number into num;
  return num;
end $$;

create function public.add_membership(new_name text, new_mobile text, new_plate text, new_price numeric, new_washes int, new_months int, new_note text, paid_now boolean, method text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare sid uuid := public.my_shop(true); today date := (now() at time zone 'Asia/Amman')::date; mid bigint;
begin
  if exists (select 1 from public.memberships where shop_id = sid and stopped_at is null and plate <> ''
      and regexp_replace(plate, '[^0-9A-Za-zء-ي]', '', 'g') = regexp_replace(coalesce(new_plate, ''), '[^0-9A-Za-zء-ي]', '', 'g')) then raise exception 'plate_exists'; end if;
  insert into public.memberships (shop_id, name, mobile, plate, price, washes, remaining, months, starts_on, ends_on, note)
    values (sid, trim(coalesce(new_name, '')), coalesce(new_mobile, ''), trim(coalesce(new_plate, '')), round(new_price, 2), new_washes, new_washes, new_months,
      today, (today + make_interval(months => new_months))::date - 1, trim(coalesce(new_note, ''))) returning id into mid;
  perform public.membership_order(mid, paid_now, method);
  return mid;
end $$;

-- التجديد: إذا لم تنتهِ المدة تُضاف إليها، وتبقى الغسلات غير المستعملة
create function public.renew_membership(mid bigint, paid_now boolean, method text) returns date
language plpgsql security definer set search_path = '' as $$
declare sid uuid := public.my_shop(true); today date := (now() at time zone 'Asia/Amman')::date; m public.memberships; until date;
begin
  select * into m from public.memberships where id = mid and shop_id = sid for update;
  if not found then raise exception 'member_not_found'; end if;
  if m.ends_on >= today and m.stopped_at is null then
    until := (m.ends_on + 1 + make_interval(months => m.months))::date - 1;
    update public.memberships set ends_on = until, remaining = remaining + washes where id = mid;
  else
    until := (today + make_interval(months => m.months))::date - 1;
    update public.memberships set starts_on = today, ends_on = until, remaining = washes, stopped_at = null where id = mid;
  end if;
  perform public.membership_order(mid, paid_now, method);
  return until;
end $$;

-- السعر وعدد الغسلات الجديدان يبدآن من التجديد القادم
create function public.edit_membership(mid bigint, new_name text, new_mobile text, new_plate text, new_price numeric, new_washes int, new_months int, new_note text, new_remaining int) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid := public.my_shop(false);
begin
  if not exists (select 1 from public.members where user_id = auth.uid() and role = 'owner') then raise exception 'owner only'; end if;
  update public.memberships set name = trim(coalesce(new_name, '')), mobile = coalesce(new_mobile, ''), plate = trim(coalesce(new_plate, '')), price = round(new_price, 2),
    washes = new_washes, months = new_months, note = trim(coalesce(new_note, '')), remaining = case when new_washes is null then null else coalesce(new_remaining, remaining, new_washes) end
    where id = mid and shop_id = sid;
  if not found then raise exception 'member_not_found'; end if;
end $$;

create function public.membership_wash(mid bigint) returns int
language plpgsql security definer set search_path = '' as $$
declare sid uuid := public.my_shop(false); m public.memberships;
begin
  select * into m from public.memberships where id = mid and shop_id = sid for update;
  if not found then raise exception 'member_not_found'; end if;
  if m.stopped_at is not null or m.ends_on < (now() at time zone 'Asia/Amman')::date then raise exception 'member_ended'; end if;
  if m.remaining = 0 then raise exception 'no_washes'; end if;
  -- ضغطتان متتاليتان لا تُحسبان غسلتين
  if exists (select 1 from public.membership_visits where membership_id = mid and at > now() - interval '10 minutes') then raise exception 'just_washed'; end if;
  insert into public.membership_visits (membership_id) values (mid);
  update public.memberships set remaining = remaining - 1 where id = mid;
  return m.remaining - 1;
end $$;
-- التراجع عن آخر غسلة: للجميع في اليوم نفسه، وللمالك دائماً
create function public.undo_wash(mid bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid := public.my_shop(false); v public.membership_visits; own boolean;
begin
  perform 1 from public.memberships where id = mid and shop_id = sid for update;
  if not found then raise exception 'member_not_found'; end if;
  select exists (select 1 from public.members where user_id = auth.uid() and role = 'owner') into own;
  select * into v from public.membership_visits where membership_id = mid order by id desc limit 1;
  if not found then raise exception 'no_visit'; end if;
  if not own and (v.at at time zone 'Asia/Amman')::date <> (now() at time zone 'Asia/Amman')::date then raise exception 'owner only'; end if;
  delete from public.membership_visits where id = v.id;
  update public.memberships set remaining = remaining + 1 where id = mid;
end $$;
create function public.stop_membership(mid bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid := public.my_shop(false);
begin
  if not exists (select 1 from public.members where user_id = auth.uid() and role = 'owner') then raise exception 'owner only'; end if;
  update public.memberships set stopped_at = now() where id = mid and shop_id = sid;
  if not found then raise exception 'member_not_found'; end if;
end $$;

create function public.memberships_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare sid uuid := public.my_shop(false);
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'mobile', m.mobile, 'plate', m.plate, 'price', m.price, 'washes', m.washes,
      'remaining', m.remaining, 'months', m.months, 'starts_on', m.starts_on, 'ends_on', m.ends_on, 'note', m.note, 'stopped', m.stopped_at is not null,
      'visits', (select coalesce(jsonb_agg(v.at order by v.id desc), '[]'::jsonb) from (select id, at from public.membership_visits where membership_id = m.id order by id desc limit 30) v),
      'owed', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'total', o.total, 'rest', o.total - o.paid)), '[]'::jsonb) from public.orders o where o.membership_id = m.id and o.status = 'delivered' and o.total > o.paid)
    ) order by m.id), '[]'::jsonb) from public.memberships m where m.shop_id = sid);
end $$;

revoke execute on function public.my_shop(boolean), public.membership_order(bigint, boolean, text) from public, anon, authenticated;
revoke execute on function public.add_membership(text, text, text, numeric, int, int, text, boolean, text), public.renew_membership(bigint, boolean, text),
  public.edit_membership(bigint, text, text, text, numeric, int, int, text, int), public.membership_wash(bigint), public.undo_wash(bigint), public.stop_membership(bigint), public.memberships_list() from public, anon;
grant execute on function public.add_membership(text, text, text, numeric, int, int, text, boolean, text), public.renew_membership(bigint, boolean, text),
  public.edit_membership(bigint, text, text, text, numeric, int, int, text, int), public.membership_wash(bigint), public.undo_wash(bigint), public.stop_membership(bigint), public.memberships_list() to authenticated;

-- حذف بيانات الزبون يحذف اشتراكه أيضاً
do $do$
declare def text := pg_get_functiondef('public.erase_customer(bigint)'::regprocedure); old text := 'delete from public.order_edits h using';
begin
  if position(old in def) = 0 then raise exception 'text not found'; end if;
  execute replace(def, old, $q$delete from public.memberships ms where ms.shop_id = sid and length(ms.mobile) >= 9 and right(ms.mobile, 9) = phone;
  $q$ || old);
end $do$;
commit;
