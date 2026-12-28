-- الخطوة 5: موعد التسليم. شغّلها مرة وحدة من SQL Editor بـ Supabase.
alter table public.orders add column due_date date;
grant update (due_date) on public.orders to authenticated;
