// Matside: personal calendar feed (iCal) of a staff member's published shifts.
// Subscribe with https://<project>.supabase.co/functions/v1/rs-ical?token=<token>
import { createClient } from "jsr:@supabase/supabase-js@2";

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
const stamp = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

Deno.serve(async (req) => {
  const token = new URL(req.url).searchParams.get("token") || "";
  if (!/^[0-9a-f]{20,64}$/.test(token)) return new Response("Missing or invalid token", { status: 400 });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  const { data: tok } = await db.from("rs_calendar_tokens").select("member_id").eq("token", token).maybeSingle();
  if (!tok) return new Response("Calendar link not found. Get a new one from the Matside app.", { status: 404 });
  const { data: member } = await db.from("rs_members").select("id, display_name, business_id, status").eq("id", tok.member_id).maybeSingle();
  if (!member || member.status === "archived") return new Response("Not found", { status: 404 });

  const from = new Date(Date.now() - 14 * 864e5).toISOString();
  const to = new Date(Date.now() + 90 * 864e5).toISOString();
  const [{ data: shifts }, { data: biz }] = await Promise.all([
    db.from("rs_shifts").select("id, start_at, end_at, until_required, notes, area_id, location_id, updated_at")
      .eq("member_id", member.id).not("published_at", "is", null).gte("start_at", from).lt("start_at", to).order("start_at"),
    db.from("rs_businesses").select("name").eq("id", member.business_id).maybeSingle(),
  ]);
  const areaIds = [...new Set((shifts || []).map((s) => s.area_id))];
  const locIds = [...new Set((shifts || []).map((s) => s.location_id))];
  const [{ data: areas }, { data: locs }] = await Promise.all([
    areaIds.length ? db.from("rs_areas").select("id, name").in("id", areaIds) : Promise.resolve({ data: [] }),
    locIds.length ? db.from("rs_locations").select("id, name, address").in("id", locIds) : Promise.resolve({ data: [] }),
  ]);
  const area = (id: string) => (areas || []).find((a: { id: string }) => a.id === id) as { name: string } | undefined;
  const loc = (id: string) => (locs || []).find((l: { id: string }) => l.id === id) as { name: string; address: string | null } | undefined;

  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Matside//Roster//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    `X-WR-CALNAME:${esc(`${biz?.name || "Work"} shifts`)}`, "X-PUBLISHED-TTL:PT1H",
  ];
  for (const s of shifts || []) {
    const a = area(s.area_id), l = loc(s.location_id);
    lines.push("BEGIN:VEVENT", `UID:${s.id}@matside`, `DTSTAMP:${stamp(s.updated_at)}`, `DTSTART:${stamp(s.start_at)}`, `DTEND:${stamp(s.end_at)}`,
      `SUMMARY:${esc(`${biz?.name || "Work"}: ${a?.name || "Shift"}${s.until_required ? " (until required)" : ""}`)}`,
      `LOCATION:${esc([l?.name, l?.address].filter(Boolean).join(", "))}`,
      ...(s.notes ? [`DESCRIPTION:${esc(s.notes)}`] : []), "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return new Response(lines.join("\r\n"), {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "max-age=900", "Content-Disposition": 'inline; filename="shifts.ics"' },
  });
});
