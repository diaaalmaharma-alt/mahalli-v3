-- الخطوة 23: عند حذف محل، تحذف الدالة accounts ملفات الصور ثم سجلاتها على دفعات. تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
-- pg_net: يتيح لقاعدة البيانات الاتصال بدوال الخادم
create extension if not exists pg_net;
create function public.admin_forget_photos(sid uuid, paths text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if exists (select 1 from public.members m join admin.users a on a.user_id = m.user_id where m.shop_id = sid) then raise exception 'own_shop'; end if;
  delete from public.order_photos p where p.shop_id = sid and p.path = any(paths);
end $$;
revoke execute on function public.admin_forget_photos(uuid, text[]) from public, anon;
grant execute on function public.admin_forget_photos(uuid, text[]) to authenticated;
