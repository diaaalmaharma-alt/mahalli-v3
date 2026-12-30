-- الخطوة 21: سجل الاشتراكات المدفوعة، للمدير فقط. تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
begin;

create table public.subscriptions (
  id bigint generated always as identity primary key,
  shop_id uuid references public.shops(id) on delete set null,
  shop_name text not null, -- يبقى الاسم في السجل حتى لو حُذف المحل
  plan text not null check (plan in ('basic','plus')),
  months int not null check (months > 0),
  amount numeric(10,2) not null check (amount >= 0),
  active_until date not null,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  voided_at timestamptz
);
create index subscriptions_shop on public.subscriptions (shop_id);
-- لا يقرأه ولا يكتبه التطبيق مباشرة، بل من الدوال أدناه
alter table public.subscriptions enable row level security;
revoke all on public.subscriptions from anon, authenticated;

-- كل تمديد يُسجَّل مع المبلغ في العملية نفسها. amount = 0 تعني مجاناً
drop function public.admin_extend(uuid, int, text);
create function public.admin_extend(sid uuid, months int, new_plan text, amount numeric default null) returns date
language plpgsql security definer set search_path = '' as $$
declare until date; shop_name text;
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
    until := (greatest(until, (now() at time zone 'Asia/Amman')::date) + make_interval(months => months))::date;
    insert into public.subscriptions (shop_id, shop_name, plan, months, amount, active_until)
      values (sid, shop_name, new_plan, admin_extend.months, round(admin_extend.amount, 2), until);
  end if;
  update public.shops s set active_until = until, plan = new_plan where s.id = sid;
  return until;
end $$;

create function public.admin_income() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare month_start timestamptz := date_trunc('month', now() at time zone 'Asia/Amman') at time zone 'Asia/Amman';
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  return jsonb_build_object(
    'month', (select coalesce(sum(amount), 0) from public.subscriptions where voided_at is null and created_at >= month_start),
    'total', (select coalesce(sum(amount), 0) from public.subscriptions where voided_at is null),
    'rows', (select coalesce(jsonb_agg(to_jsonb(r) order by r.id desc), '[]'::jsonb) from (
      select id, shop_name, plan, months, amount, voided_at is not null as voided, (created_at at time zone 'Asia/Amman')::date as day
        from public.subscriptions order by id desc limit 200) r));
end $$;

-- سجل أُدخل بالخطأ: يبقى ظاهراً ولا يُحسب. لا يغيّر مدة اشتراك المحل
create function public.admin_void_income(row_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  update public.subscriptions set voided_at = now() where id = row_id and voided_at is null;
  if not found then raise exception 'income_not_found'; end if;
end $$;
revoke execute on function public.admin_extend(uuid, int, text, numeric), public.admin_income(), public.admin_void_income(bigint) from public, anon;
grant execute on function public.admin_extend(uuid, int, text, numeric), public.admin_income(), public.admin_void_income(bigint) to authenticated;

commit;
