// Matside: returns the public Web Push key (making the key pair on first use),
// and can send the signed-in person a test notification.
import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = Deno.env.get("SUPABASE_URL")!;
  const asUser = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
  const { data: who } = await asUser.auth.getUser();
  if (!who?.user) return json({ error: "Not signed in" }, 401);
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  let { data: keys } = await admin.from("rs_push_keys").select("public_key").eq("id", 1).maybeSingle();
  if (!keys) {
    const k = webpush.generateVAPIDKeys();
    await admin.from("rs_push_keys").insert({ id: 1, public_key: k.publicKey, private_key: k.privateKey });
    ({ data: keys } = await admin.from("rs_push_keys").select("public_key").eq("id", 1).maybeSingle());
  }
  const body = await req.json().catch(() => ({}));
  if (body?.test && body?.member_id) {
    // Only for your own staff profile
    const { data: m } = await asUser.from("rs_members").select("id, business_id, user_id").eq("id", body.member_id).maybeSingle();
    if (!m || m.user_id !== who.user.id) return json({ error: "Not allowed" }, 403);
    await admin.from("rs_notifications").insert({ business_id: m.business_id, member_id: m.id, kind: "test", title: "Notifications are on", body: "You'll get shift offers, roster changes and reminders here.", link: "/me/" });
    return json({ ok: true, publicKey: keys?.public_key });
  }
  return json({ publicKey: keys?.public_key });
});
