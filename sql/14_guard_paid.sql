-- الخطوة 14: تنقيص "المدفوع" للمالك فقط. تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
create function public.guard_paid() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.paid < old.paid and auth.uid() is not null and not exists (
    select 1 from public.members
    where user_id = auth.uid() and shop_id = old.shop_id and role = 'owner'
  ) then raise exception 'paid_decrease'; end if;
  return new;
end $$;
create trigger orders_guard_paid before update of paid on public.orders
  for each row execute function public.guard_paid();
