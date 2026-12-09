# Matside

Rostering, time and attendance for shift-based teams, starting with martial arts academies.
This is Phase 1 (MVP) of the Deputy rebuild brief.

## Features

**Phase 1: roster to payroll**
- Six access levels (Super Admin, System Administrator, Location Manager, Supervisor, Employee, Advisor) enforced with row-level security, scoped by location and area
- Locations, areas and staff profiles; contact and pay details hidden from lower roles; email invites
- Drag-and-drop roster by area or staff (day, week, fortnight), open shifts, "until required" shifts, copy last week, conflict warnings
- Publish changes only, notify staff, staff confirm they've seen shifts
- Phone clock in/out with breaks and a GPS geofence; timesheets matched to shifts; edits need a reason; approvals; CSV export
- Today board with live updates; full audit log

**Phase 2: staff self-service**
- Availability (recurring and one-off, can't work or prefer to work)
- Leave types, balances, accrual from approved hours, requests, approvals, supporting documents
- Claim open shifts, shift offers (first to accept), giveaways and swaps, with eligibility checks and optional auto-approval
- Newsfeed with audiences, pinning and read confirmations

**Phase 3: pay accuracy**
- Pay rules engine: penalty rates by day and time, casual loading, public holidays, daily and weekly overtime, junior percentages, minimum engagement, allowances (unit tested: `npx tsx tests/pay.test.mjs`)
- Editable pay rule templates per business, assigned per person; one-click adult rate override for juniors
- NSW public holidays for 2026 and 2027 pre-loaded; local holidays can be added
- Award-aware wage costs on the roster and timesheets; plain-English "how this pay was worked out" for managers and staff; pay lines export for Xero, MYOB or Employment Hero

**Phase 4: attendance controls**
- Shared tablet kiosk at `/kiosk` authenticated by a device link (no one signed in), staff PINs, optional photos, lockout after repeated wrong PINs
- Late alerts every five minutes (pg_cron) to managers and the staff member
- Auto-approve timesheets that match the roster within a tolerance
- Break rule with a "did you take your break?" question at clock-out

**Phase 5: team tools**
- Messaging: direct messages, groups, a channel per location and an automatic "Everyone on today" channel (realtime)
- Task checklists by location or area, repeating on chosen days, ticked off on phones
- Qualifications with expiry, certificate upload, manager verification, daily expiry reminders, and area requirements that block shift claims and warn on the roster
- Document library with location and manager-only scoping, read confirmations, and onboarding sharing

**Phase 6: smarts**
- Reports: labour cost by day and area, hours by staff (rostered vs worked, overtime), attendance (late, no-shows), leave and Bradford Factor, onboarding progress and expiring qualifications, CSV exports
- Sales import (CSV or paste), half-hourly forecast from the previous four weeks with per-day adjustments, staffing targets per area
- Build open shifts from the forecast, and auto-fill open shifts using availability, leave, qualifications, fair hours and cost

**Phase 7: advanced**
- Signed webhooks for shift.published, timesheet.approved and leave.approved
- Personal iCal calendar feed (`rs-ical` edge function)
- Onboarding checklist for new staff
- End-of-day summary for owners at 9pm
- The Supabase REST API (with row-level security) is the public API

### Not built, and why
- **Built-in payroll, payslips and Single Touch Payroll**: needs ATO STP certification and a registered payroll product. Use the pay lines export with Xero, MYOB or Employment Hero.
- **Direct Xero/MYOB sync**: needs a registered developer app and OAuth credentials for your accounts.
- **VEVO visa checks**: needs an ImmiAccount organisation login; can't be automated from here.
- **SMS**: needs an SMS provider account (for example Twilio) and sender ID. Notifications are in-app; email is used for invites.
- **SSO**: needs your identity provider (Google Workspace or Microsoft Entra) configured in Supabase Auth.
- **Facial recognition and biometrics**: privacy law and consent issues; kiosk photos are used instead.
- **Job board posting and hiring**: needs job board partner APIs.
- **Collecting TFNs and bank details**: tax file numbers have strict legal handling rules; collect these in your payroll system's onboarding.
- **Custom roles**: the six built-in roles cover the brief; custom permission sets would need every security rule rewritten.
- **Pay on demand**: requires a financial services licence or partner.

## Stack

- Next.js (static export) + React, plain CSS
- Supabase: Postgres, Auth, row-level security, Realtime, one Edge Function (`rs-invite`)
- All database objects are prefixed `rs_` and live in the shared Supabase project

## Running locally

```bash
cp .env.example .env.local
npm install
npm run dev
```

## Deploying

Pushing to `main` builds and deploys to GitHub Pages at `https://australian-martial-arts.github.io/matside/`
(enable Pages with source "GitHub Actions" in the repo settings first).

In Supabase, Authentication > URL Configuration, add `https://australian-martial-arts.github.io/matside/**`
to the redirect URLs so invite and sign-in links land back in the app.

## Database

Migrations are in `supabase/migrations`. They have already been applied to the project.
Scheduled jobs (pg_cron): `rs-late-alerts` every 5 minutes, `rs-qual-alerts` daily at 9am, `rs-daily-summary` daily at 9pm (Sydney, AEDT).
Edge functions: `rs-invite` (staff invites) and `rs-ical` (calendar feeds).
