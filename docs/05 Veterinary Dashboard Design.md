---
title: "Veterinary Dashboard Design"
type: product-design
project: FurFeel
created: 2026-07-09
updated: 2026-10-04
tags: [furfeel, dashboard, veterinary]
---

# Veterinary Dashboard Design (React — Clinic)

Full clinic-app spec covering the manuscript's three vet modules plus Admin. Style: follow [[19 Design System]] (blue brand, clinical Design 2 density, shadcn/ui + Tremor). Anon key only; RLS-scoped to the staff member's `clinic_id`. No diagnosis language.

## Navigation
Left sidebar: **Overview · Monitoring Board · Alerts · Reports · Vet Review · Handover · Devices · Teams · Dogs · Patient Intake · Admin**. Admin-only tools stay role-gated; clinic pages stay scoped to the staff member's `clinic_id`.

## Modules (manuscript)

### 1. Veterinary Dashboard Module (Monitoring Board)
- Multi-dog live board = **all dogs where `dogs.clinic_id` = the staff member's clinic** (RLS `is_clinic_member`). When an owner creates/links a dog to this clinic, it appears here **live via Realtime** with no refresh. Stress-sorted so above-calm floats up.
- **Photo dog-cards (make it feel full-fledged):** each dog shows as a rich card with its **profile photo** (`dogs.photo_path`), name, a status gradient (with a ring for moderate and high), and heart and breathing rates. Breed, owner, ward, temperature and posture show on hover or focus. A clinic can **upload/replace a dog's photo** from the dashboard (Storage), so monitored dogs are recognizable at a glance, not just rows. Offer both a **card grid** and a compact table view (toggle).
- Vet **account menu + settings** (theme, profile photo via `users.avatar_path`, sign out) so the dashboard is a real signed-in product too.
- Columns: dog, device status (online dot), current stress pill, HR, RR, motion, last reading, open-alert count.
- Live via Realtime. Filter: all / needs attention.
- **Dog detail:** a status hero matching mobile Home (ADR-023), vital cards, a monthly stress calendar matching mobile with open alerts and the latest note beside it, then section tabs defaulting to live telemetry, ending with the dog's Messages conversation. The **Vet review** tab holds confirm/override stress; Messages replaced the owner-media half of review (ADR-026). Thresholds are no longer on this page, because they belong to the temporary rule-based model. Also vitals trend chart (Tremor), stress classification timeline, a **14-day stress-mix chart** (same 100%-stacked composition as the owner app, via `stress_daily_summary`), open alerts, vet-notes panel, and a **Thresholds tab** (`ThresholdEditor`) letting clinic staff override this dog's classifier score cutoffs and per-variable tiers (heart rate, respiratory rate, motion, ambient heat), falling back to the clinic-wide default when left blank — see `08 AI Classification Pipeline` and [[09 Database Schema]] (`dog_baselines`).
- **Overview page:** greets the vet, a **"Calm today" KPI**, and a **clinic-wide 14-day stress-mix** chart aggregated across the clinic's dogs.

**Schema caveat:** ward/admission/intervention UI exists in dashboard source, but the later rollback migration drops `dogs.ward_location`, `dogs.admission_status`, and `clinical_interventions`. Keep this feature marked unresolved until a new forward migration restores or removes that contract.

### 2. Vet Review Module
- Review biometrics + stress history + **owner-submitted media** (`media_submissions`): view, mark reviewed, annotate.
- **Confirm/override stress**: a control letting a vet confirm or correct a classification. Writes a **ground-truth label** (see `stress_labels` in [[09 Database Schema]]) — this is the data that will train the future Random Forest. Highest-value new feature.
  - It sits on the dog page's Vet review tab. No level is preselected, so a label is always the vet's own choice. The label keeps the reading that was newest when the vet picked a level, not one that arrived while they typed. With no current reading it saves without one.

### 3. Vet Reports Module (DSS)
- Per-dog period summary: stress distribution, abnormal-pattern highlights, vitals trends.
- The period is a preset (last 24 hours, 7 days or 30 days) or a first and last day picked on one calendar (shadcn's range picker, `components/ui/calendar.tsx`). Both days count in full, in the viewer's local time. Everything follows it: summary, stress mix, vitals, calendar, alerts, full record and PDF. Every reading in the period is counted: the API returns at most 1,000 rows per request, so the queries read page by page. The calendar underlines the days in the report. Long charts draw fewer points but keep every high and low; the numbers still use every reading.
- Printable/exportable (PDF/print stylesheet).

### 4. Admin (as built) — full CRUD on Users, Clinics, Devices
Four tabs, offered to the `admin` role only as UX. RLS (`users_update_admin` / `clinics_admin_manage` / `devices_admin_all`) is the real gate for Clinics/Devices and for role/clinic updates on Users; Users create/delete need the service role (Auth admin API), so those two go through dedicated Edge Functions instead of a client-held service key.
- **Users — Create, Read, Update, Delete:**
  - Create: **`admin-create-user`** Edge Function creates the account **pre-confirmed** (`email_confirm: true`) and sets role + clinic in one call. Auto-confirming is safe specifically because the *admin* is picking the email, not the account owner — self-signup in the mobile/dashboard apps still requires confirmation. The function re-checks the caller is `admin` server-side (never trusts the client), so the UI call is a convenience, not the gate.
  - Update: role + clinic via the plain anon-key client — the permissive `users_update_admin` policy ORs with `users_update_own`, and self-promotion by non-admins stays blocked (verified end-to-end).
  - Delete: **`admin-delete-user`** Edge Function. Guards: an admin can't delete their own account through this panel (this alone also prevents ever locking Admin out — the caller is always a *different*, still-existing admin than the target, so a separate "last admin" head-count would be dead code and isn't implemented); a user who still owns dog profiles is refused (`dogs.owner_user_id` is `NOT NULL` with no cascade, and ADR-003 rules out cascading through monitoring history); any other remaining FK reference (authored vet notes, acknowledged alerts, reviewed media) surfaces as a generic "still has linked records" error.
- **Clinics — Create, Read, Update, Delete:** plain RLS-backed CRUD (`clinics_admin_manage` is `for all`). Update edits name/address/contact via a dialog; delete is blocked with a friendly message when the clinic is still referenced by a user or a dog (Postgres FK violation `23503`, reworded client-side rather than shown raw).
- **Devices — Create, Read, Update, Delete:** register, assign to a dog, set status (Update), plus dog ↔ clinic assignment. Delete is blocked the same way when the device has telemetry history (`telemetry_readings.device_id` is `NOT NULL` with no cascade, protecting ADR-003) — the message points at setting status to inactive/maintenance instead, since a never-used device deletes cleanly.
- **System Health** (docs/03 "view system health", read-only): device fleet online/offline counts (from `devices.status`, which pg_cron already maintains), telemetry ingest volume (last hour / 24 h + last-received time), open-alert count, and user/clinic/dog totals. Fleet + totals derive from the already-loaded admin data; only telemetry and alerts add queries (`fetchSystemHealth`).
- **Audit Logs:** append-only admin/clinic-visible operational events from dashboard/mobile helpers, Edge Functions, and selected database triggers (`audit_logs`).
- **Bug Reports:** triage queue for mobile/dashboard issue reports (`bug_reports`) with status, severity, category, and admin notes.

Every delete in the UI routes through a shared confirmation dialog (`ConfirmDeleteDialog`) — the one Admin action that can't be undone doesn't fire on a single click.

## Sign-in
- **Forgot password?** emails a link through Supabase Auth. The link returns to the site root, which the live project's allow-list accepts, and the app opens `/reset-password` from there. A used or expired link never shows the form, even with someone else signed in on that computer.
- Supabase's built-in email service only writes to members of the project's Supabase team. Vets get this email only when the project sends through its own mail account (Supabase → Authentication → SMTP settings). The live project has that turned on (2026-12-28).
- The reset email's design is `supabase/templates/recovery.html`, in the same style as the OTP email. The phone app sends this email too. Supabase does not read the file: a change goes live when it is pasted into Authentication → Emails → Reset password. The live email has had this design since 2026-12-29.

## Additional as-built clinic modules
- **Dogs / Dog Management:** clinic-scoped dog records, photos, clinic assignment, and admin-supported maintenance actions.
- **Patient Intake** (sidebar: Patient Admission): one short form. Only the dog's name and an owner are required; photo and breed are optional, sex, birthdate, weight and notes sit behind *More details*, and the collar defaults to *Pair later*. The clinic field shows for admins only; vets admit to their own clinic. It creates/links a patient dog and device, then can seed realistic baseline telemetry through `seed_dog_biotelemetry` so charts are not empty during intake/demo.
- **Devices:** fleet management, one-device-per-dog assignment, status/battery/last-seen visibility, and deletion-request audit support.
- **Teams:** clinic team/member view using user role + clinic scoping.
- **Heatmap Analytics:** exploratory clinic analytics over stress patterns; still decision-support only.

## Alerts queue
Triage list sorted by severity, with repeats of one alert for one dog collapsed into a row (acknowledging it covers the repeats) and plain wording matching mobile. Each row leads with the dog's photo, name and profile line (breed, sex, age, weight). The last-seen time reads on a 12-hour clock with its stored zone label; the stored message itself stays 24-hour because the mobile app parses it. Acknowledge (sets `acknowledged_by`/`acknowledged_at`); device-offline + stress alerts. **Bulk-acknowledge** (2026-07-19): "Acknowledge all open (n)" flips every open alert in one guarded update (same open-status race guard + RLS as the per-card button).

## Monitoring board filters (2026-07-19)
Search by dog/breed plus **saved quick filters** — All / Needs attention / Offline devices / Moderate / High — persisted per browser (localStorage) like the grid↔table toggle.

## Per-dog threshold customization (2026-07-24)
(Removed from the dashboard on 2026-11-05; saved values still apply until the Random Forest replaces rule-v1.) Dog detail → **Thresholds** tab (`ThresholdEditor`): a vet asked to set the classifier threshold for each variable per dog rather than live with one clinic-wide cutoff. Two independent controls, tabbed by category (score cutoffs, then one tab per variable) so the editor never becomes a long scroll: score cutoffs (how many points reach mild/moderate/high) and per-variable tiers (when heart rate, respiratory rate, motion, or ambient temperature itself starts scoring). Every field shows "Default · x" or "Custom · effective x" and can be reset individually; blank = clinic-wide default from `classifier_config.json`. See `08 AI Classification Pipeline` and ADR-015/ADR-016.

## MVP priority order
As-built: Board, Dog detail, Alerts queue, Vet notes, Reports, Vet Review media + confirm/override, Admin CRUD, System Health, Handover, Devices, Teams, Dog Management, Patient Intake, Bug Reports, and Audit Logs are present. Ward/admission/interventions remain schema-unresolved because of the rollback migration noted above.

## Related
- [[19 Design System]]
- [[03 User Roles and Permissions]]
- [[07 Sensor Data Pipeline]]
- [[11 Alerts and Notifications]]
- [[09 Database Schema]]

## Existing patient: add registered owners
On the dog detail page, Manage owners beside Registered Owners opens an editor for existing patients. Display current linked owners, search registered active owner accounts by name/email, select one or more additional accounts, and save to dog_owners. Preserve existing links and the compatibility owner_user_id field. Owner accounts must already exist. Only show success after writes and a refreshed owner list confirm the additions. Supabase RLS and foreign keys remain enforced; rejected writes stay visible for retry.

### Harness battery visibility
On the Monitoring Board, cards show battery only when it is low (15% or under) or the harness is offline, to keep tiles scannable. The table view and dog detail display battery percentage using telemetry_readings.battery_percent with devices.battery_percent as last-reported fallback. Existing Device Management battery display remains available. Missing/invalid values display Unavailable; zero is a valid value; <=15% uses the existing Low indication. Offline status and reported-value tooltip prevent interpreting offline values as live. Device battery is separate from canine stress status. No firmware or schema change is required for these displays.

### Messages (ADR-026)
Sidebar page `/messages`: every dog's conversation with its owners, latest first with unread counts, reading attached alerts and media and replying in place. Each dog page links to its conversation. New owner messages raise a toast. This replaces per-submission media review; stress confirmation (`stress_labels`) is unchanged.
