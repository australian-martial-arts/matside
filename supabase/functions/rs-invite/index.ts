// Matside: email a staff member an invite link.
// The caller must be signed in and allowed to manage that staff member.
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const auth = req.headers.get("Authorization") ?? "";

  let body: { member_id?: string; redirect_to?: string };
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  const memberId = body.member_id;
  if (!memberId || !/^[0-9a-f-]{36}$/i.test(memberId)) return json({ error: "member_id is required" }, 400);

  // Act as the caller so row-level security decides what they can do
  const asUser = createClient(url, anon, { global: { headers: { Authorization: auth } } });
  const { data: who } = await asUser.auth.getUser();
  if (!who?.user) return json({ error: "Not signed in" }, 401);

  const { data: allowed, error: permErr } = await asUser.rpc("rs_manages_member", { mid: memberId });
  if (permErr || !allowed) return json({ error: "You can't invite this person" }, 403);

  const { data: priv } = await asUser.from("rs_member_private").select("email").eq("member_id", memberId).maybeSingle();
  const { data: member } = await asUser.from("rs_members").select("display_name, user_id, business_id").eq("id", memberId).maybeSingle();
  const email = priv?.email?.trim();
  if (!member) return json({ error: "Staff member not found" }, 404);
  if (member.user_id) return json({ status: "already_joined" });
  if (!email) return json({ error: "Add an email address for this person first" }, 400);

  const admin = createClient(url, service, { auth: { persistSession: false } });
  await admin.from("rs_members").update({ status: "invited" }).eq("id", memberId).is("user_id", null);

  let redirectTo: string | undefined;
  try { if (body.redirect_to) redirectTo = new URL(body.redirect_to).toString(); } catch { /* ignore bad URL */ }

  const { data: biz } = await admin.from("rs_businesses").select("name").eq("id", member.business_id).maybeSingle();
  const { data: phoneRow } = await admin.from("rs_member_private").select("phone").eq("member_id", memberId).maybeSingle();
  const useGhl = !!(Deno.env.get("GHL_TOKEN") && Deno.env.get("GHL_LOCATION_ID"));

  if (useGhl) {
    // Make a sign-in link ourselves and send it through GoHighLevel (email and text)
    let link: string | undefined;
    let existing = false;
    const inv = await admin.auth.admin.generateLink({ type: "invite", email, options: { redirectTo, data: { display_name: member.display_name } } });
    if (inv.error) {
      if (!/already|registered|exists/i.test(inv.error.message)) return json({ error: inv.error.message }, 400);
      existing = true;
      const ml = await admin.auth.admin.generateLink({ type: "magiclink", email, options: { redirectTo } });
      if (ml.error) return json({ error: ml.error.message }, 400);
      link = ml.data.properties?.action_link;
    } else link = inv.data.properties?.action_link;
    if (!link) return json({ error: "Could not create the invite link" }, 500);
    const title = `You're invited to ${biz?.name || "Matside"}`;
    const body = `Hi ${member.display_name.split(" ")[0]},\n\n${biz?.name || "Your employer"} uses Matside for rosters, clocking in and leave. Tap the button to ${existing ? "sign in" : "set up your account"}. The link works once and expires in 24 hours.\n\nOnce you're in, set a password under Account and add Matside to your home screen.`;
    const rows = [{ business_id: member.business_id, member_id: memberId, channel: "email", to_name: member.display_name, to_address: email, subject: `${title} · ${biz?.name || "Matside"}`, body, link }];
    if (phoneRow?.phone) rows.push({ business_id: member.business_id, member_id: memberId, channel: "sms", to_name: member.display_name, to_address: phoneRow.phone,
      subject: null as unknown as string, body: `${biz?.name || "Matside"}: you're invited to Matside for rosters and clocking in. Check your email (${email}) for your sign-in link.`, link: null as unknown as string });
    const { error: qe } = await admin.from("rs_outbox").insert(rows);
    if (qe) return json({ error: qe.message }, 500);
    return json({ status: existing ? "existing_account" : "invited", via: "ghl" });
  }

  const { error } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo,
    data: { display_name: member.display_name },
  });
  if (error) {
    // Existing accounts join automatically the next time they sign in
    if (/already|registered|exists/i.test(error.message)) return json({ status: "existing_account" });
    return json({ error: error.message }, 400);
  }
  return json({ status: "invited" });
});
