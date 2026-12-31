-- الخطوة 24: إشعارات تصل الهاتف والتطبيق مغلق (Web Push) وتذكير بقرب انتهاء الاشتراك. تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
-- المفاتيح تُنشئها الدالة push على الخادم وتحفظها هنا. لا يصل إليها التطبيق.
begin;

create table admin.push_config (
  id boolean primary key default true check (id),
  secret text not null default gen_random_uuid()::text || gen_random_uuid()::text,
  public_key text,
  private_jwk jsonb
);
insert into admin.push_config default values;
revoke all on admin.push_config from public, anon, authenticated;

create function public.push_config() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('secret', secret, 'public_key', public_key, 'private_jwk', private_jwk) from admin.push_config
$$;
-- أول من يكتب المفاتيح يثبّتها
create function public.push_set_keys(new_public text, new_private jsonb) returns void language sql security definer set search_path = '' as $$
  update admin.push_config set public_key = new_public, private_jwk = new_private where id and public_key is null
$$;

create table public.push_subscriptions (
  endpoint text primary key check (char_length(endpoint) < 1000 and
    endpoint ~ '^https://(fcm\.googleapis\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)/'),
  user_id uuid not null references auth.users(id) on delete cascade,
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{16,40}$'),
  created_at timestamptz not null default now()
);
create index push_subscriptions_user on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;

create function public.save_push(new_endpoint text, new_p256dh text, new_auth text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'login required'; end if;
  -- الجهاز الواحد لحساب واحد: آخر من فعّله
  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth) values (new_endpoint, auth.uid(), new_p256dh, new_auth)
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, created_at = now();
  delete from public.push_subscriptions where user_id = auth.uid() and endpoint not in
    (select endpoint from public.push_subscriptions where user_id = auth.uid() order by created_at desc limit 10);
end $$;
create function public.remove_push(old_endpoint text) returns void
language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = old_endpoint and user_id = auth.uid()
$$;

-- تذكير الاشتراك: إشعار فيه عدد الأيام
alter table public.notifications add column days int check (days >= 0);
alter table public.notifications drop constraint notifications_check;
alter table public.notifications add constraint notifications_check
  check ((shop_id is null and order_id is null and days is null) or (shop_id is not null and (order_id is null) <> (days is null)));

create function public.remind_subscriptions() returns int
language plpgsql security definer set search_path = '' as $$
declare today date := (now() at time zone 'Asia/Amman')::date; n int;
begin
  insert into public.notifications (shop_id, days)
    select s.id, s.active_until - today from public.shops s
      where s.active_until - today in (7, 3, 1, 0)
        and not exists (select 1 from public.notifications x where x.shop_id = s.id and x.days = s.active_until - today
          and x.created_at > now() - interval '20 hours');
  get diagnostics n = row_count;
  return n;
end $$;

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
      'rows', coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'at', n.created_at, 'unread', n.id > seen,
        'title', n.title, 'body', n.body, 'days', n.days, 'number', o.number, 'customer', o.customer_name, 'total', o.total,
        'actor', case when n.order_id is not null then coalesce(nullif(m.display_name, ''), u.email::text) end) order by n.id desc), '[]'::jsonb))
      from mine n left join public.orders o on o.id = n.order_id
      left join auth.users u on u.id = n.actor
      left join public.members m on m.user_id = n.actor and m.shop_id = sid);
end $$;

-- نص الإشعار ومن يصله: للخادم فقط. العضوية تُفحص لحظة الإرسال، فمن خرج من المحل لا يصله شيء
create function public.push_targets(note_id bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare n public.notifications; o public.orders; who text; title text; body text;
begin
  select * into n from public.notifications where id = note_id;
  if not found then return null; end if;
  if n.order_id is not null then
    select * into o from public.orders where id = n.order_id;
    select coalesce(nullif(m.display_name, ''), 'موظف') into who from public.members m where m.user_id = n.actor and m.shop_id = n.shop_id;
    title := 'طلب جديد #' || o.number || ' من ' || coalesce(who, 'موظف');
    body := o.customer_name || ' · ' || to_char(o.total, 'FM999990.00') || ' د.أ';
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
create function public.push_test_targets(target uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('endpoint', endpoint, 'p256dh', p256dh, 'auth', auth)), '[]'::jsonb)
    from public.push_subscriptions where user_id = target
$$;
create function public.push_gone(old_endpoint text) returns void language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = old_endpoint
$$;

-- كل إشعار جديد يُرسل للهواتف. أي خطأ هنا لا يوقف حفظ الطلب
create function public.push_notification() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform net.http_post(url := 'https://niuakmzrqlnacwntjljd.supabase.co/functions/v1/push',
      body := jsonb_build_object('action', 'send', 'id', new.id),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', (select secret from admin.push_config)),
      timeout_milliseconds := 30000);
  exception when others then raise warning 'push: %', sqlerrm;
  end;
  return null;
end $$;
create trigger notifications_push after insert on public.notifications for each row execute function public.push_notification();

revoke execute on function public.push_config(), public.push_set_keys(text, jsonb), public.push_targets(bigint), public.push_test_targets(uuid), public.push_gone(text),
  public.push_notification(), public.remind_subscriptions(), public.save_push(text, text, text), public.remove_push(text) from public, anon, authenticated;
grant execute on function public.push_config(), public.push_set_keys(text, jsonb), public.push_targets(bigint), public.push_test_targets(uuid), public.push_gone(text) to service_role;
grant execute on function public.save_push(text, text, text), public.remove_push(text) to authenticated;

-- كل يوم 10 صباحاً بتوقيت عمّان
create extension if not exists pg_cron;
select cron.schedule('remind-subscriptions', '0 7 * * *', 'select public.remind_subscriptions()');

commit;
