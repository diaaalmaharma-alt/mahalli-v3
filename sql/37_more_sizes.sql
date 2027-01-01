-- الخطوة 37: مقاسات إضافية للتفصيل (الرقبة، المعصم، وسع أسفل الثوب، طول الجاكيت أو القميص، طول التنورة، الفخذ، فتحة البنطلون).
-- تشغّلت قبل على Supabase، محفوظة للمرجع فلا تعيد تشغيلها.
do $do$
declare def text := pg_get_functiondef('public.save_sizes(text,jsonb,text)'::regprocedure); old text := $q$('length', 'shoulder', 'chest', 'waist', 'hip', 'sleeve', 'leg')$q$;
begin
  if position(old in def) = 0 then raise exception 'save_sizes text not found'; end if;
  execute replace(def, old, $q$('neck', 'shoulder', 'chest', 'waist', 'hip', 'sleeve', 'wrist', 'length', 'bottom', 'top', 'skirt', 'leg', 'thigh', 'hem')$q$);
end $do$;
