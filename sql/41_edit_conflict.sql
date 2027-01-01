-- الخطوة 41: موظفان يعدّلان الطلب نفسه: الثاني يُطلب منه المراجعة بدل أن يمسح تعديل الأول.
-- تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
begin;
do $do$
declare def text := pg_get_functiondef('public.edit_order(bigint,text,text,jsonb,numeric,text)'::regprocedure); old text := 'refund text DEFAULT NULL::text)'; spot text := 'if length(trim(coalesce(new_name, ''''))) not between 1 and 200';
begin
  if position(old in def) = 0 or position(spot in def) = 0 then raise exception 'edit_order text'; end if;
  def := replace(def, old, 'refund text DEFAULT NULL::text, check_edit boolean DEFAULT false, seen_edit timestamptz DEFAULT NULL)');
  -- النسخة القديمة من التطبيق لا ترسل check_edit فتعمل كما كانت
  def := replace(def, spot, 'if check_edit and o.edited_at is distinct from seen_edit then raise exception ''order_changed''; end if;' || chr(10) || '  ' || spot);
  drop function public.edit_order(bigint,text,text,jsonb,numeric,text);
  execute def;
end $do$;
revoke all on function public.edit_order(bigint,text,text,jsonb,numeric,text,boolean,timestamptz) from public, anon;
grant execute on function public.edit_order(bigint,text,text,jsonb,numeric,text,boolean,timestamptz) to authenticated;
commit;
