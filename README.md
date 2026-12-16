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

**Residents, tenants and landlords** (role `resident`) use the resident portal, not the
estate app. They sign in with phone number + password after an admin gives them an
activation code (Residents → Access & portal). In the portal they see their gate pass
(QR), their household and vehicles, and create visitor codes (single or multiple entry,
up to 7 days, 10 per day). Landlords also see every unit in their buildings and the
names of the people living there. Residents never read census tables directly; the
portal reads only through `my_portal()`.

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
role (central admin, Zone A admin, Zone A census officer, security officer,
security chief) with a shared random password, and a demo census campaign so the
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
    create-staff-account/              invite an admin/staff account by email
    create-security-account/           create a username-based security login
    security-login/                    username + password login for security officers (rate limited)
    complete-security-password-change/ forced first-login password change
    _shared/rate-limit.ts              shared rate limiting helper
```

## Deploying backend changes

```
supabase db push                      # apply migrations
supabase functions deploy <name>      # deploy an edge function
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
| `create-staff-account` | on | Invite admin / census staff by email |
| `create-security-account` | on | Create a username-based security login |
| `security-login` | off | Username + password login for security (rate limited) |
| `complete-security-password-change` | on | Forced first-login password change |
| `activate-resident-account` | off | Phone + activation code → resident login (rate limited) |

## Gate access codes

- Each approved resident can be issued one random code (e.g. `K7P4-M2XQ`) with a
  QR code and printable card: Residents page → Access code.
- Security officers check codes on their dashboard; every check is written to
  `gate_access_logs` and shown on the Access Logs page.
- Database side: `supabase/migrations/20261215120000_add_resident_access_codes.sql`.
