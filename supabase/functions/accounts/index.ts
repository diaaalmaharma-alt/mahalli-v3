// محلّي برو: الحسابات. ما يحتاج مفتاح الخادم فقط: حساب بالهاتف، كلمة مرور مؤقتة، حذف محل.
// verify_jwt مغلق لأن إنشاء الحساب يسبق الدخول. باقي الأفعال تتحقق من صاحب الطلب هنا وفي قاعدة البيانات.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown) => new Response(JSON.stringify(body), { headers: { ...cors, "Content-Type": "application/json" } });
const url = Deno.env.get("SUPABASE_URL")!;
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const server = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, options);
// deno-lint-ignore no-explicit-any
type Client = any;

async function signup(req: Request, body: Record<string, unknown>) {
  const phone = String(body.phone ?? ""), password = String(body.password ?? "");
  if (!/^[0-9]{9,15}$/.test(phone)) return { error: "bad_phone" };
  if (password.length < 8 || password.length > 72) return { error: "short_password" };
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  const allowed = await server.rpc("signup_allowed", { from_ip: ip });
  if (allowed.error) throw allowed.error;
  if (!allowed.data) return { error: "too_many" };
  // الموظف: نفحص الرمز قبل إنشاء الحساب
  if (body.invite !== undefined) {
    const valid = await server.rpc("invite_valid", { invite_code: String(body.invite) });
    if (valid.error) throw valid.error;
    if (!valid.data) return { error: "bad_invite" };
  }
  const { error } = await server.auth.admin.createUser({ email: `${phone}@phone.invalid`, password, email_confirm: true });
  if (!error) return { ok: true };
  if (/already/i.test(error.message)) return { error: "phone_taken" };
  if (/password/i.test(error.message)) return { error: "weak password" };
  throw error;
}

async function resetPassword(me: Client, target: string) {
  const { data, error } = await me.rpc("can_reset", { target });
  if (error) throw error;
  if (data !== true) return { error: "admin only" };
  const password = [...crypto.getRandomValues(new Uint32Array(8))].map((n) => n % 10).join("");
  const res = await server.auth.admin.updateUserById(target, { password });
  if (res.error) throw res.error;
  return { password };
}

async function deleteShop(me: Client, shop: string, name: string) {
  // الاسم يُفحص قبل حذف أي صورة، ثم تفحصه القاعدة مرة أخرى
  const list = await me.rpc("admin_list");
  if (list.error) return { error: list.error.message };
  const found = (list.data as { shop_id: string; name: string }[]).find((x) => x.shop_id === shop);
  if (!found || found.name.trim() !== name.trim()) return { error: "name_mismatch" };
  // الصور على دفعات: الملفات ثم سجلاتها
  for (let round = 0; round < 200; round++) {
    const photos = await me.rpc("admin_shop_photos", { sid: shop });
    if (photos.error) return { error: photos.error.message };
    const paths = (photos.data as string[]).slice(0, 100);
    if (!paths.length) break;
    const gone = await server.storage.from("order-photos").remove(paths);
    if (gone.error) throw gone.error;
    const rows = await me.rpc("admin_forget_photos", { sid: shop, paths });
    if (rows.error) return { error: rows.error.message };
  }
  const { error } = await me.rpc("admin_delete_shop", { sid: shop, confirm_name: name });
  return error ? { error: error.message } : { ok: true };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json();
    if (body.action === "signup") return reply(await signup(req, body));
    // ما بعد هذا السطر لمستخدم مسجّل الدخول، وبصلاحياته هو
    const authorization = req.headers.get("Authorization") ?? "";
    const user = await server.auth.getUser(authorization.replace(/^Bearer /i, ""));
    if (user.error || !user.data.user) return reply({ error: "admin only" });
    const me = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { ...options, global: { headers: { Authorization: authorization } } });
    if (body.action === "reset") return reply(await resetPassword(me, String(body.user)));
    if (body.action === "delete_shop") return reply(await deleteShop(me, String(body.shop), String(body.name ?? "")));
    return reply({ error: "bad_action" });
  } catch (e) {
    console.error(e);
    return reply({ error: "server_error" });
  }
});
