-- الخطوة 17: صور الطلب (سجاد وغيره). تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
-- الملفات في مخزن خاص، ومسارها: رقم المحل / معرّف الطلب / اسم عشوائي.jpg
begin;

-- متى أُغلق الطلب (تسليم أو إلغاء): نحتاجه لحذف الصور القديمة
alter table public.orders add column closed_at timestamptz;
create function public.set_closed_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status in ('delivered','cancelled') then
    if old.status not in ('delivered','cancelled') then new.closed_at := now(); end if;
  else new.closed_at := null;
  end if;
  return new;
end $$;
revoke execute on function public.set_closed_at() from public, anon, authenticated;
create trigger orders_set_closed before update of status on public.orders
  for each row execute function public.set_closed_at();

create table public.order_photos (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops(id) on delete cascade,
  order_id bigint not null references public.orders(id) on delete cascade,
  path text not null unique,
  created_at timestamptz not null default now(),
  created_by uuid not null default auth.uid(),
  check (path ~ ('^' || shop_id::text || '/' || order_id::text || '/[0-9a-f-]{36}\.jpg$'))
);
create index order_photos_order on public.order_photos (order_id);
create index order_photos_shop on public.order_photos (shop_id);
alter table public.order_photos enable row level security;
revoke all on public.order_photos from anon, authenticated;
grant select, delete on public.order_photos to authenticated;
grant insert (shop_id, order_id, path) on public.order_photos to authenticated;

-- جدول الطلبات محمي أصلاً: كل شخص يرى طلبات محله فقط، فنبني عليه
create policy "members read photos" on public.order_photos for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id and o.shop_id = order_photos.shop_id));
create policy "members add photos" on public.order_photos for insert to authenticated
  with check (created_by = auth.uid() and exists (select 1 from public.orders o
    where o.id = order_id and o.shop_id = order_photos.shop_id and o.status in ('received','ready')));
create policy "owner deletes photos" on public.order_photos for delete to authenticated
  using (shop_id in (select shop_id from public.members where user_id = auth.uid() and role = 'owner'));

-- 5 صور للطلب كحد أعلى
create function public.limit_photos() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.orders where id = new.order_id for update;
  if (select count(*) from public.order_photos where order_id = new.order_id) >= 5 then raise exception 'too_many_photos'; end if;
  return new;
end $$;
revoke execute on function public.limit_photos() from public, anon, authenticated;
create trigger order_photos_limit before insert on public.order_photos
  for each row execute function public.limit_photos();

-- المخزن: خاص، صور JPEG فقط، و1 ميجا للصورة كحد أعلى
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('order-photos', 'order-photos', false, 1048576, array['image/jpeg']);
create policy "members read order photos" on storage.objects for select to authenticated
  using (bucket_id = 'order-photos' and exists (select 1 from public.orders o
    where o.shop_id::text = (storage.foldername(objects.name))[1] and o.id::text = (storage.foldername(objects.name))[2]));
create policy "members add order photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'order-photos' and exists (select 1 from public.orders o
    where o.shop_id::text = (storage.foldername(objects.name))[1] and o.id::text = (storage.foldername(objects.name))[2]
      and o.status in ('received','ready')));
create policy "owner deletes order photos" on storage.objects for delete to authenticated
  using (bucket_id = 'order-photos' and (storage.foldername(objects.name))[1] in
    (select shop_id::text from public.members where user_id = auth.uid() and role = 'owner'));

commit;
