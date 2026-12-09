// Matside: sends queued emails and texts through GoHighLevel.
// Called by the database (pg_net) whenever messages are queued, and every minute as a fallback.
// Uses the same GoHighLevel secrets as the AMA tools: GHL_TOKEN and GHL_LOCATION_ID (GHL_TEST=1 logs without sending).
import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const API = "https://services.leadconnectorhq.com";
const env = (k: string) => Deno.env.get(k) || "";

function phoneE164(p: string) {
  let s = String(p || "").replace(/[^\d+]/g, "");
  if (!s) return null;
  if (s.startsWith("+")) return /^\+\d{8,15}$/.test(s) ? s : null;
  if (s.startsWith("61") && s.length >= 11) return "+" + s;
  if (s.startsWith("0") && s.length === 10) return "+61" + s.slice(1);
  if (s.length === 9 && s.startsWith("4")) return "+61" + s;
  return null;
}
const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function emailHtml(title: string, body: string, link: string | null, business: string) {
  return `<!doctype html><html><body style="margin:0;background:#f4f4f6;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#16181d">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f6;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e6e7ea">
<tr><td style="background:#121317;padding:18px 24px;color:#fff;font-weight:700;font-size:16px">
<span style="display:inline-block;width:12px;height:12px;border-radius:3px;background:#c8102e;margin-right:8px"></span>${escHtml(business)}</td></tr>
<tr><td style="padding:26px 24px 8px;font-size:20px;font-weight:700">${escHtml(title)}</td></tr>
<tr><td style="padding:0 24px 18px;font-size:15px;line-height:1.55;color:#3d424d;white-space:pre-wrap">${escHtml(body)}</td></tr>
${link ? `<tr><td style="padding:0 24px 26px"><a href="${escHtml(link)}" style="display:inline-block;background:#c8102e;color:#fff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:9px">Open Matside</a></td></tr>` : ""}
<tr><td style="padding:14px 24px;border-top:1px solid #eef0f3;font-size:12px;color:#8a8f9c">Sent by Matside for ${escHtml(business)}. You can change which messages you get under Account in the app.</td></tr>
</table></td></tr></table></body></html>`;
}

Deno.serve(async (req) => {
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const { data: ok } = await db.rpc("rs_send_secret_ok", { p: req.headers.get("x-rs-secret") || "" });
  if (!ok) return new Response("Forbidden", { status: 403 });

  const testing = env("GHL_TEST") === "1";
  const ready = !!(env("GHL_TOKEN") && env("GHL_LOCATION_ID"));
  const { data: batch, error } = await db.rpc("rs_claim_outbox", { n: 40 });
  if (error) return new Response(error.message, { status: 500 });
  if (!batch?.length) return Response.json({ sent: 0 });

  const ghl = async (path: string, init: RequestInit = {}, version = "2021-07-28") => {
    const r = await fetch(API + path, { ...init, headers: { Authorization: "Bearer " + env("GHL_TOKEN"), Version: version, Accept: "application/json", "Content-Type": "application/json" } });
    const t = await r.text(); let j: Record<string, unknown> = {}; try { j = JSON.parse(t); } catch { /* not JSON */ }
    if (!r.ok) throw new Error(j.message ? [j.message].flat().join(", ") : `GoHighLevel said ${r.status}`);
    return j as Record<string, any>;
  };
  const contacts = new Map<string, string>();
  const contactFor = async (name: string, email: string | null, phone: string | null) => {
    const key = email || phone || "";
    if (contacts.has(key)) return contacts.get(key)!;
    const loc = encodeURIComponent(env("GHL_LOCATION_ID"));
    for (const [k, v] of [["email", email], ["number", phone]] as const) {
      if (!v) continue;
      const r = await ghl(`/contacts/search/duplicate?locationId=${loc}&${k}=${encodeURIComponent(v)}`, { method: "GET" });
      if (r.contact?.id) { contacts.set(key, r.contact.id); return r.contact.id as string; }
    }
    const parts = String(name || "").trim().split(/\s+/);
    const r = await ghl("/contacts/", { method: "POST", body: JSON.stringify({ locationId: env("GHL_LOCATION_ID"), firstName: parts[0] || "", lastName: parts.slice(1).join(" "),
      ...(email ? { email } : {}), ...(phone ? { phone } : {}), tags: ["matside staff"], source: "Matside" }) });
    const id = r.contact?.id as string;
    if (id) contacts.set(key, id);
    return id;
  };

  // Web Push setup (keys are made by rs-push-key)
  let pushReady = false;
  const { data: pk } = await db.from("rs_push_keys").select("public_key, private_key").eq("id", 1).maybeSingle();
  if (pk) { webpush.setVapidDetails("mailto:theggatonklenner@gmail.com", pk.public_key, pk.private_key); pushReady = true; }

  const bizNames = new Map<string, string>();
  let sent = 0;
  for (const m of batch) {
    const done = async (patch: Record<string, unknown>) => { await db.from("rs_outbox").update(patch).eq("id", m.id); };
    try {
      if (!bizNames.has(m.business_id)) {
        const { data } = await db.from("rs_businesses").select("name").eq("id", m.business_id).maybeSingle();
        bizNames.set(m.business_id, data?.name || "Matside");
      }
      const business = bizNames.get(m.business_id)!;
      if (m.channel === "push") {
        if (!pushReady) throw new Error("Push keys not set up yet");
        const { data: subs } = await db.from("rs_push_subs").select("id, endpoint, p256dh, auth").eq("member_id", m.member_id);
        const payload = JSON.stringify({ title: m.subject || business, body: m.body, url: m.link, tag: m.notification_id || m.id });
        let delivered = 0;
        for (const s of subs || []) {
          try {
            await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400, urgency: "high" });
            delivered++;
            await db.from("rs_push_subs").update({ last_ok_at: new Date().toISOString() }).eq("id", s.id);
          } catch (e) {
            const code = (e as { statusCode?: number }).statusCode;
            if (code === 404 || code === 410) await db.from("rs_push_subs").delete().eq("id", s.id); // phone unsubscribed
          }
        }
        await done({ status: delivered ? "sent" : "failed", error: delivered ? null : "No working devices", attempts: delivered ? m.attempts : 3, sent_at: new Date().toISOString() });
        if (delivered) sent++;
        continue;
      }
      if (!ready) {
        if (testing) { await done({ status: "test", sent_at: new Date().toISOString() }); continue; }
        throw new Error("GoHighLevel is not set up (GHL_TOKEN and GHL_LOCATION_ID)");
      }
      if (m.channel === "sms") {
        const phone = phoneE164(m.to_address);
        if (!phone) { await done({ status: "failed", error: "Not a valid mobile number", attempts: 3 }); continue; }
        const cid = await contactFor(m.to_name, null, phone);
        if (testing) { await done({ status: "test", ghl_contact_id: cid, sent_at: new Date().toISOString() }); continue; }
        await ghl("/conversations/messages", { method: "POST", body: JSON.stringify({ type: "SMS", contactId: cid, message: m.body }) }, "2021-04-15");
        await done({ status: "sent", ghl_contact_id: cid, sent_at: new Date().toISOString(), error: null });
      } else {
        const email = String(m.to_address).trim().toLowerCase();
        const cid = await contactFor(m.to_name, email, null);
        if (testing) { await done({ status: "test", ghl_contact_id: cid, sent_at: new Date().toISOString() }); continue; }
        const title = String(m.subject || "").split(" · ")[0] || "Update";
        await ghl("/conversations/messages", { method: "POST", body: JSON.stringify({
          type: "Email", contactId: cid, emailTo: email, subject: m.subject || title, html: emailHtml(title, m.body, m.link, business),
        }) }, "2021-04-15");
        await done({ status: "sent", ghl_contact_id: cid, sent_at: new Date().toISOString(), error: null });
      }
      sent++;
    } catch (e) {
      const msg = String((e as Error)?.message || e).slice(0, 500);
      await done({ status: m.attempts >= 3 ? "failed" : "pending", error: msg });
    }
  }
  return Response.json({ sent, of: batch.length });
});
