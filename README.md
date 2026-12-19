# Irepo Estate

Estate management app for Irepo Estate. Administrators manage zones, streets,
properties, buildings, residents, households, vehicles, staff and security
officers, and run census campaigns with a zone → central approval workflow.

Built with React 19 + Vite, backed by Supabase (Postgres, Auth, Edge Functions).

## Who can do what

| | Central admin | Zone admin | Census officer | Security officer |
| --- | --- | --- | --- | --- |
| Zones covered | All | Own zone only | Own zone, only while assigned to an active census campaign | Whole estate (gate only) |
| See census records (properties, buildings, people, households, vehicles) | ✅ | ✅ | ✅ | ❌ |
| Add / edit census records | ✅ | ✅ | ✅ drafts only; can't change reviewed records | ❌ |
| Approve / reject records | ✅ | ✅ | ❌ | ❌ |
| Delete records | ✅ | ✅ | ❌ | ❌ |
| Street management | ✅ | ✅ | ❌ | ❌ |
| Census campaigns | ✅ | ❌ | ❌ | ❌ |
| Staff & security accounts | ✅ | ✅ own zone | ❌ | ❌ |
| Issue / cancel resident access codes (approved residents only) | ✅ | ✅ | ❌ | ❌ |
| Check access codes at the gate | ✅ | ❌ | ❌ | ✅ |
| Read gate logs | ✅ all | ✅ own zone | ❌ | own checks (chief: all) |
| Change own role, zone or account status | ❌ | ❌ | ❌ | ❌ |

**One sign-in for everyone.** There is a single login page: phone number + password.
The app looks up whose number it is and opens the right place: the admin dashboard,
the census tools, the security gate check, or the resident/landlord portal. Each
phone number belongs to one active account. Admins create staff and security accounts
with a phone number and a temporary password; the person chooses their own password
at first sign-in. A forgotten staff password is reset by an admin (Staff → Reset
password), and a resident's from their record (Access code → New temporary password).

**Residents, tenants and landlords** (role `resident`) use the resident portal, not the
estate app. When an admin approves a resident who has a phone number, their account
is created with a 6-character temporary password (capital letters and digits) for the
admin to hand over; they choose their own password at first sign-in. People sharing
one phone number share one account. In the portal they see their gate pass (QR),
their household and vehicles, and create visitor codes: single or multiple entry, for
1–30 people (e.g. a family visit), up to 7 days, 10 per day. Admins can also create
visitor codes for residents without a smartphone (Residents → Access code). Landlords also see every unit in their buildings and the
names of the people living there. Residents never read census tables directly; the
portal reads only through `my_portal()`.

**Buildings.** Every property is a flat, shop or unit inside a registered building
(Buildings page). A new property must name its building, and a person can only be
registered to a property that has one, so every resident traces to a building on a
street. Admins can assign a building to older properties (Properties → Assign).

**Notifications.** The bell (staff top bar and resident portal) shows live alerts, and
phone/browser pop-ups once the person allows them:
- residents and landlords: their pass used or refused at the gate, visitors arriving,
  leaving or turned away, visitor codes made or cancelled by the office, gate pass
  ready or cancelled, a welcome message, and (landlords) new residents in their building;
- security: every new visitor code (who is expected, for whom, when);
- zone admins: records waiting for approval (central admins if the zone has none);
  central admins: records waiting for final approval;
- whoever registered a record: when it is approved or rejected.

They are written by database triggers into `public.notifications`, which each person
can read only for themselves; older than 90 days are cleared.

**Phone alerts (Web Push).** In the bell, "Turn on phone alerts" saves the device to
`public.push_subscriptions`; each new notification is then pushed to it by the
`send-push` edge function (called by a trigger through `pg_net`), so it arrives even
when the app is closed. Android/desktop: works in Chrome, Edge and Firefox. iPhone
(iOS 16.4+): first Share → Add to Home Screen, open the app from the home screen, then
turn alerts on. Signing out removes the device.
Setup (once): Supabase secrets `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`,
`PUSH_WEBHOOK_SECRET`, and the same webhook secret in Vault as `push_webhook_secret`.
The VAPID public key is also in `src/lib/push.js`.

**Gate history.** The portal's History tab lists the person's own entries and exits and
their visitors' (last 60 days). Nobody else's movements are shown.

- Gate log entries are written only by the code-check function, so nobody can add a fake entry.
- A resident who stops being approved loses their access code automatically.
- There is no public sign-up. Staff accounts are created by admins; accounts with
  role `pending` see only a "waiting for setup" message.
- These rules are enforced in the database (RLS policies, triggers and functions),
  not just hidden in the app.

## Local setup

1. `npm install`
2. Create `.env.local` (never commit it):

   ```
   VITE_SUPABASE_URL=https://<project-ref>.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=<publishable key>
   ```

3. `npm run dev`

Other scripts: `npm run build`, `npm run preview`, `npm run lint`.

### Demo logins for testing

`SUPABASE_SERVICE_ROLE_KEY=<key> npm run demo:create` creates one login per staff
role with a shared random password: central admin `07000000001`, Zone A admin
`07000000002`, Zone A census officer `07000000003`, security officer `07000000004`,
security chief `07000000005`. It also creates a demo census campaign so the
census officer can see Zone A. `npm run demo:disable` blocks them again.

## Project layout

```
src/
  main.jsx                 entry point
  Auth.jsx                 sign-in, session and profile gate
  App.jsx                  main app shell and pages
  components/              extracted components (census campaigns, tables, badges)
  lib/supabase.js          Supabase client
supabase/
  config.toml              local config and edge function settings
  migrations/              SQL migrations
  functions/
    phone-login/                       phone + password sign-in for everyone (rate limited)
    create-staff-account/              create a zone admin / census officer account
    create-security-account/           create a security officer account
    reset-staff-password/              admin gives staff a new temporary password
    complete-security-password-change/ first-sign-in password change (any role)
    resident-login/                    resident account on approval / new temporary password
    security-login/                    legacy username login, no longer used
    _shared/                           rate limiting and account helpers
```

## Deploying backend changes

Migrations are applied by pasting each new file from `supabase/migrations/` into the
Supabase SQL Editor, in filename order. Edge functions deploy without Docker:

```
supabase functions deploy --project-ref <project-ref> --use-api
```

`supabase/schema_snapshot.sql` is a schema-only dump of the live database
(15 Dec 2026). Several base tables were created in the Supabase dashboard rather
than through migrations, so treat the snapshot as the reference for the full
schema. Refresh it after schema changes with:

```
/usr/local/opt/libpq/bin/pg_dump --schema-only --schema=public --schema=private \
  --no-owner --no-privileges "<session pooler URI without password>" > supabase/schema_snapshot.sql
```

## Edge functions

| Function | JWT verification | Purpose |
| --- | --- | --- |
| `phone-login` | off | Phone + password sign-in for every role (rate limited) |
| `create-staff-account` | on | Create a zone admin / census officer with a temporary password |
| `create-security-account` | on | Create a security officer with a temporary password |
| `reset-staff-password` | on | Admin sets a new temporary password for staff in their scope |
| `complete-security-password-change` | on | First-sign-in password change (any role) |
| `security-login` | off | Legacy username login; unused, can be deleted |
| `resident-login` | on | Admin creates a resident's account, or gives a new temporary password |

## Gate access codes

- Each approved resident can be issued one random 6-character code (e.g. `K7P4M2`; letters and digits without look-alikes such as 0/O and 1/I; visitor codes use the same format) with a
  QR code and printable card: Residents page → Access code.
- Security officers check codes on their dashboard; every check is written to
  `gate_access_logs` and shown on the Access Logs page.
- Database side: `supabase/migrations/20261215120000_add_resident_access_codes.sql`.

### Vehicles at the gate

- There is no separate vehicle code. Drivers use their normal gate pass.
- Each vehicle is registered to a resident and their home: Vehicles page → Add vehicle → choose the home, then the driver, then plate, type, colour and make.
- When security checks a pass, the result lists that resident's registered cars (plate, colour, make, type), so the guard can match the car at the vehicle gate. A visitor code shows the plate the host gave, if any. The offline gate list carries the same details.
- Database side: `supabase/migrations/20261218220000_gate_shows_vehicles.sql`.

### Security gate screen

Built for guards who may not read well: pictures, colours, sound and very large buttons.

- Choose **IN / OUT** and **WALKING / CAR** with big picture buttons (the choice is remembered).
- **SCAN** opens the camera and reads the QR code on a gate pass or visitor code; a torch button appears on phones that have one. Phones without a built-in QR reader use the small `jsqr` library, downloaded only when the camera opens.
- **TYPE CODE** shows a large keypad with only the 32 characters a code can contain; it checks automatically after the 6th character.
- Language switch at the top: **English, Yorùbá, Hausa, Pidgin** (remembered on the phone). Words live in `src/lib/gateLanguage.js`; spoken words use a matching phone voice when there is one, otherwise English.
- The answer fills the screen: green **LET IN** or red **STOP**, with a beep, a vibration and a spoken word (sound can be switched off). It shows the name, the home, group size as person icons, and car plates.

### Site visits (owner only)

- Every time the site is opened, someone signs in, or a page/tab is opened, the app records it with a random id for that browser and the kind of device and browser. No IP address or location is stored.
- The site owner (the account in `private.site_owners`, set to 08000000000) gets a bell alert, and a phone alert if those are on, when someone opens the site or signs in. The owner's own devices are recognised and never trigger alerts.
- **Site Visits** page (Management menu, owner only): opens, devices and sign-ins for today / 7 / 30 days; each visit as a card showing the steps taken; last sign-in per account.
- Database side: `supabase/migrations/20261218240000_site_visits.sql`.

### Buildings page and app updates

- **Buildings** shows totals (buildings, homes, shops, empty units, people, cars), then every building grouped by street in gate order: landlord, an occupancy bar, each flat/shop with who lives there, and people/car counts. Tap a card for phones, roles and plates. "Needs attention" filters buildings with no landlord, empty units or no approval yet. A table view is still there.
- **Update app** (top bar) replaces the old "Live data" label. It checks for a newer release every 10 minutes and when the app comes back to the screen; tapping it fetches the newest version, clears the offline copy and reloads.
