-- الخطوة 40: حتى ثلاثة أرقام للمحل تظهر للزبون، لكل رقم اسم اختياري واستعماله (اتصال، واتساب).
-- تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
begin;
alter table public.shops add column contacts jsonb not null default '[]' check (jsonb_typeof(contacts) = 'array');
update public.shops set contacts = jsonb_build_array(jsonb_build_object('phone', contact_phone, 'label', '', 'call', true, 'wa', true)) where contact_phone <> '';
drop function public.set_links(text, text, text, text);
-- new_contact يبقى لنسخة قديمة مفتوحة من التطبيق، و contact_phone هو الرقم الأول
create function public.set_links(new_review text, new_facebook text, new_instagram text, new_contact text default null, new_contacts jsonb default null) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid := public.owner_shop(); list jsonb;
begin
  if sid is null or not public.shop_activated(sid) then raise exception 'owner only'; end if;
  if new_contacts is null and new_contact is not null then
    new_contacts := case when new_contact = '' then '[]'::jsonb else jsonb_build_array(jsonb_build_object('phone', new_contact, 'label', '', 'call', true, 'wa', true)) end;
  end if;
  if new_contacts is not null then
    if jsonb_typeof(new_contacts) <> 'array' or jsonb_array_length(new_contacts) > 3
      or exists (select 1 from jsonb_array_elements(new_contacts) x where coalesce(x->>'phone', '') !~ '^[0-9]{9,15}$' or char_length(coalesce(x->>'label', '')) > 20
        or not (coalesce((x->'call') = 'true', false) or coalesce((x->'wa') = 'true', false))) then raise exception 'bad_phone'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('phone', x->>'phone', 'label', trim(coalesce(x->>'label', '')), 'call', coalesce((x->'call') = 'true', false), 'wa', coalesce((x->'wa') = 'true', false)) order by n), '[]'::jsonb)
      into list from jsonb_array_elements(new_contacts) with ordinality e(x, n);
  end if;
  update public.shops set review_url = trim(coalesce(new_review, '')), facebook = trim(coalesce(new_facebook, '')), instagram = trim(coalesce(new_instagram, '')),
    contacts = coalesce(list, contacts), contact_phone = case when list is null then contact_phone else coalesce(list->0->>'phone', '') end where id = sid;
exception when check_violation then raise exception 'bad_link';
end $$;
revoke all on function public.set_links(text, text, text, text, jsonb) from public, anon;
grant execute on function public.set_links(text, text, text, text, jsonb) to authenticated;
do $do$
declare def text; old text := '''phone'', nullif(s.contact_phone, ''''),'; f text;
begin
  foreach f in array array['public.track_order(text)', 'public.shop_page(text)'] loop
    def := pg_get_functiondef(f::regprocedure);
    if position(old in def) = 0 then raise exception 'text: %', f; end if;
    execute replace(def, old, old || ' ''contacts'', s.contacts,');
  end loop;
end $do$;
commit;
