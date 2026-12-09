# Matside

Rostering, time and attendance for shift-based teams, starting with martial arts academies.
This is Phase 1 (MVP) of the Deputy rebuild brief.

## What's in Phase 1

- **Accounts and roles:** Super Admin, System Administrator, Location Manager, Supervisor, Employee, Advisor. Enforced in the database with row-level security, scoped by location and area.
- **Locations and areas:** each location has areas (front desk, class groups, privates). Optional GPS geofence per location.
- **People:** profiles, contact and emergency details, base pay rate (only visible to people with the pay permission), email invites.
- **Roster:** drag-and-drop grid by area or by staff, day / week / fortnight, open shifts, "until required" shifts, copy previous week, live hours and wage cost, conflict warnings (double-booking, rest gaps, long shifts, weekly overtime, wrong location).
- **Publish:** publishes drafts and changes only, notifies affected staff in the app, staff confirm they have seen their shifts.
- **Clock in and out:** from a phone, with breaks and GPS geofence check, matched to the rostered shift automatically.
- **Timesheets:** rostered vs actual, flags (late, unscheduled, no break, variance), edit with a required reason, approve one / selected / all matching roster, CSV export for payroll.
- **Today board:** who's on, who's late, what's coming up, live as staff clock in.
- **Audit log:** every change to shifts, timesheets, staff and pay is recorded in `rs_audit`.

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
Key RPCs: `rs_create_business`, `rs_claim_invites`, `rs_clock_in`, `rs_break`, `rs_clock_out`,
`rs_publish`, `rs_confirm_shifts`, `rs_end_shift_now`.

## Next phases

2. Staff self-service: availability, leave, swaps, claiming open shifts, newsfeed
3. Pay accuracy: award rules, penalties, overtime, junior rates, public holidays, Xero
4. Attendance controls: kiosk, late alerts, auto-approve, break compliance
5. Team tools: messaging, tasks, qualifications, documents
6. Smarts: reports, forecasting, auto-scheduling
7. Advanced: hiring, onboarding, payroll and STP, API, SSO, custom roles
