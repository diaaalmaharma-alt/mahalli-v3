-- الخطوة 10: ملاحظات الطلب. شغّلها كلها مرة وحدة من SQL Editor بـ Supabase.
begin;
alter table public.orders
  add column tags text[] not null default '{}' check (tags <@ array['urgent','delivery','packing','stain']),
  add column note text not null default '' check (char_length(note) <= 300);
grant update (tags, note) on public.orders to authenticated;
commit;
