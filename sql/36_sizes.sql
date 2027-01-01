-- الخطوة 36: دفتر مقاسات الزبون (بالسنتيمتر)، محفوظ على رقم هاتفه داخل محله.
-- تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
begin;

create table public.customer_sizes (
  shop_id uuid not null references public.shops(id) on delete cascade,
  phone text not null check (phone ~ '^[0-9]{9}$'),   -- آخر 9 خانات
  sizes jsonb not null default '{}',
  note text not null default '' check (char_length(note) <= 300),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (shop_id, phone)
);
alter table public.customer_sizes enable row level security;
revoke all on public.customer_sizes from anon, authenticated;

create function public.get_sizes(mobile text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('sizes', c.sizes, 'note', c.note, 'day', (c.updated_at at time zone 'Asia/Amman')::date)
    from public.customer_sizes c join public.members m on m.shop_id = c.shop_id
    where m.user_id = auth.uid() and public.shop_activated(c.shop_id) and c.phone = right(regexp_replace(coalesce(mobile, ''), '\D', '', 'g'), 9)
$$;
-- مقاسات فارغة وبلا ملاحظة = حذف
create function public.save_sizes(mobile text, new_sizes jsonb, new_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid; core text := right(regexp_replace(coalesce(mobile, ''), '\D', '', 'g'), 9);
begin
  select shop_id into sid from public.members where user_id = auth.uid();
  if sid is null or not public.shop_active(sid) then raise exception 'permission denied'; end if;
  if length(core) < 9 then raise exception 'bad_phone'; end if;
  if new_sizes is null or jsonb_typeof(new_sizes) <> 'object' or char_length(coalesce(new_note, '')) > 300 then raise exception 'bad_sizes'; end if;
  if exists (select 1 from jsonb_each(new_sizes) e where e.key not in ('length', 'shoulder', 'chest', 'waist', 'hip', 'sleeve', 'leg') or jsonb_typeof(e.value) <> 'number') then raise exception 'bad_sizes'; end if;
  if exists (select 1 from jsonb_each_text(new_sizes) e where e.value::numeric <= 0 or e.value::numeric > 300) then raise exception 'bad_sizes'; end if;
  if new_sizes = '{}'::jsonb and trim(coalesce(new_note, '')) = '' then
    delete from public.customer_sizes where shop_id = sid and phone = core; return;
  end if;
  insert into public.customer_sizes (shop_id, phone, sizes, note, updated_by) values (sid, core, new_sizes, trim(coalesce(new_note, '')), auth.uid())
    on conflict (shop_id, phone) do update set sizes = excluded.sizes, note = excluded.note, updated_at = now(), updated_by = excluded.updated_by;
end $$;
revoke execute on function public.get_sizes(text), public.save_sizes(text, jsonb, text) from public, anon;
grant execute on function public.get_sizes(text), public.save_sizes(text, jsonb, text) to authenticated;

-- مسح الزبون يمسح مقاساته
do $do$
declare def text := pg_get_functiondef('public.erase_customer(bigint)'::regprocedure); old text := 'delete from public.customer_points c';
begin
  if position(old in def) = 0 then raise exception 'erase_customer text not found'; end if;
  execute replace(def, old, $q$delete from public.customer_sizes z where z.shop_id = sid and z.phone = core;
  $q$ || old);
end $do$;

commit;
