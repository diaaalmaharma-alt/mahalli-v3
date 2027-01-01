-- الخطوة 38: حماية من تكرار الطلب عند انقطاع الإنترنت، رقم تواصل للزبائن، والتراجع عن التسليم.
-- تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
begin;
-- مفتاح يضعه التطبيق لكل طلب يكتبه: إعادة إرسال الطلب نفسه لا تنشئ طلباً ثانياً
alter table public.orders add column client_key uuid;
alter table public.orders add constraint orders_client_key unique (shop_id, client_key);

-- رقم اختياري يظهر للزبون في صفحة المتابعة وصفحة الطلب. فارغ = لا يظهر شيء
alter table public.shops add column contact_phone text not null default '' check (contact_phone ~ '^([0-9]{9,15})?$');
drop function public.set_links(text, text, text);
create function public.set_links(new_review text, new_facebook text, new_instagram text, new_contact text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid := public.owner_shop();
begin
  if sid is null or not public.shop_activated(sid) then raise exception 'owner only'; end if;
  update public.shops set review_url = trim(coalesce(new_review, '')), facebook = trim(coalesce(new_facebook, '')), instagram = trim(coalesce(new_instagram, '')),
    contact_phone = coalesce(new_contact, contact_phone) where id = sid; -- نسخة قديمة من التطبيق لا ترسل الرقم فيبقى كما هو
exception when check_violation then raise exception 'bad_link';
end $$;
revoke all on function public.set_links(text, text, text, text) from public, anon;
grant execute on function public.set_links(text, text, text, text) to authenticated;

do $do$
declare def text;
begin
  def := pg_get_functiondef('public.track_order(text)'::regprocedure);
  if position('''facebook'', nullif(s.facebook, '''')' in def) = 0 then raise exception 'track_order text'; end if;
  execute replace(def, '''facebook'', nullif(s.facebook, '''')', '''phone'', nullif(s.contact_phone, ''''), ''facebook'', nullif(s.facebook, '''')');
  def := pg_get_functiondef('public.shop_page(text)'::regprocedure);
  if position('jsonb_build_object(''name'', s.name,' in def) = 0 then raise exception 'shop_page text'; end if;
  execute replace(def, 'jsonb_build_object(''name'', s.name,', 'jsonb_build_object(''name'', s.name, ''phone'', nullif(s.contact_phone, ''''),');
end $do$;

-- التراجع عن التسليم يعيد الطلب "جاهز" بتاريخ جهوزه الأصلي
create or replace function public.set_ready_at() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'ready' and tg_op = 'UPDATE' and old.status = 'delivered' and old.ready_at is not null then return new; end if;
  if new.status = 'ready' and (tg_op = 'INSERT' or old.status <> 'ready') then new.ready_at := now(); new.reminded_at := null;
  elsif new.status = 'received' then new.ready_at := null; new.reminded_at := null;
  end if;
  return new;
end $$;

-- صلاحيات لا يستعملها التطبيق
revoke truncate, trigger, references on all tables in schema public from anon, authenticated;
commit;
