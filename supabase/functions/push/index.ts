// محلّي برو: إرسال الإشعارات للهواتف.
// verify_jwt مغلق: "send" تناديها قاعدة البيانات بكلمة سر، و"key" عامة، و"test" تتحقق من المستخدم هنا.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { encrypt, newKeys, vapid } from "./webpush.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const server = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
type Config = { secret: string; public_key: string | null; private_jwk: JsonWebKey };
type Sub = { endpoint: string; p256dh: string; auth: string };

async function call(name: string, args: Record<string, unknown> = {}) {
  const { data, error } = await server.rpc(name, args);
  if (error) throw error;
  return data;
}
async function config(): Promise<Config> {
  const found = await call("push_config") as Config;
  if (found.public_key) return found;
  const keys = await newKeys();
  await call("push_set_keys", { new_public: keys.publicKey, new_private: keys.privateJwk });
  return await call("push_config") as Config; // قد يكون طلب آخر سبقنا
}
async function deliver(subs: Sub[], message: unknown, conf: Config) {
  const text = JSON.stringify(message);
  const results = await Promise.all(subs.map(async (sub) => {
    try {
      const res = await fetch(sub.endpoint, {
        method: "POST",
        headers: {
          Authorization: await vapid(sub.endpoint, conf.public_key!, conf.private_jwk, "mailto:mahallipro@gmail.com"),
          "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "86400", Urgency: "high",
        },
        body: await encrypt(text, sub.p256dh, sub.auth),
      });
      // الجهاز أوقف الإشعارات أو حذف التطبيق
      if (res.status === 404 || res.status === 410) await call("push_gone", { old_endpoint: sub.endpoint });
      else if (!res.ok) console.error("push refused", new URL(sub.endpoint).host, res.status, (await res.text()).slice(0, 200));
      return res.status;
    } catch (e) { console.error("push failed", e); return 0; }
  }));
  return { sent: results.filter((s) => s >= 200 && s < 300).length, results };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json(), conf = await config();
    if (body.action === "key") return reply({ key: conf.public_key });
    if (body.action === "send") {
      if (req.headers.get("x-push-secret") !== conf.secret) return reply({ error: "denied" }, 403);
      const note = await call("push_targets", { note_id: body.id });
      if (!note) return reply({ sent: 0 });
      return reply(await deliver(note.subs, { title: note.title, body: note.body, number: note.number }, conf));
    }
    if (body.action === "test") {
      const user = await server.auth.getUser((req.headers.get("Authorization") ?? "").replace(/^Bearer /i, ""));
      if (user.error || !user.data.user) return reply({ error: "denied" }, 403);
      const subs = await call("push_test_targets", { target: user.data.user.id });
      return reply(await deliver(subs, { title: "محلّي برو", body: "الإشعارات شغّالة على هذا الهاتف ✅" }, conf));
    }
    return reply({ error: "bad_action" }, 400);
  } catch (e) {
    console.error(e);
    return reply({ error: "server_error" });
  }
});
