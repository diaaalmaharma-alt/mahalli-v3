-- الخطوة 7: إضافة الموظفين برمز دعوة. شغّلها كلها مرة وحدة من SQL Editor بـ Supabase.
begin;

-- رموز الدعوة: ما حدا بيقرأ الجدول مباشرة، بس من خلال الدوال تحت
create table public.invites (
  code text primary key,
  shop_id uuid not null references public.shops(id) on delete cascade,
  expires_at timestamptz not null default now() + interval '24 hours'
);
alter table public.invites enable row level security;
revoke all on public.invites from anon, authenticated;

-- صاحب المحل بس: رمز جديد (بيلغي الرمز اللي قبله)
create function public.create_invite() returns text
language plpgsql security definer set search_path = '' as $$
declare sid uuid; new_code text;
begin
  select shop_id into sid from public.members where user_id = auth.uid() and role = 'owner';
  if sid is null then raise exception 'بس صاحب المحل بيقدر'; end if;
  delete from public.invites where shop_id = sid;
  new_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  insert into public.invites (code, shop_id) values (new_code, sid);
  return new_code;
end $$;

-- الموظف: ينضم بالرمز (لمرة وحدة)
create function public.join_shop(invite_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  if auth.uid() is null then raise exception 'login required'; end if;
  if exists (select 1 from public.members where user_id = auth.uid()) then
    raise exception 'حسابك مربوط بمحل من قبل';
  end if;
  delete from public.invites where code = upper(trim(invite_code)) and expires_at > now()
    returning shop_id into sid;
  if sid is null then raise exception 'الرمز غلط أو منتهي'; end if;
  insert into public.members (user_id, shop_id, role) values (auth.uid(), sid, 'staff');
  return sid;
end $$;

-- صاحب المحل بس: قائمة موظفينه
create function public.list_staff() returns table (user_id uuid, email text)
language plpgsql stable security definer set search_path = '' as $$
declare sid uuid;
begin
  select m.shop_id into sid from public.members m where m.user_id = auth.uid() and m.role = 'owner';
  if sid is null then raise exception 'بس صاحب المحل بيقدر'; end if;
  return query select m.user_id, u.email::text from public.members m
    join auth.users u on u.id = m.user_id
    where m.shop_id = sid and m.role = 'staff' order by u.email;
end $$;

-- صاحب المحل بس: إزالة موظف من محله
create function public.remove_staff(staff_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  select shop_id into sid from public.members where user_id = auth.uid() and role = 'owner';
  if sid is null then raise exception 'بس صاحب المحل بيقدر'; end if;
  delete from public.members where user_id = staff_id and shop_id = sid and role = 'staff';
  if not found then raise exception 'ما لقينا هالموظف'; end if;
end $$;

revoke execute on function public.create_invite(), public.join_shop(text), public.list_staff(), public.remove_staff(uuid) from public, anon;
grant execute on function public.create_invite(), public.join_shop(text), public.list_staff(), public.remove_staff(uuid) to authenticated;

commit;
