# Irepo Estate

Estate management app for Irepo Estate. Administrators manage zones, streets,
properties, buildings, residents, households, vehicles, staff and security
officers, and run census campaigns with a zone → central approval workflow.

Built with React 19 + Vite, backed by Supabase (Postgres, Auth, Edge Functions).

## Roles

| Role | Access |
| --- | --- |
| `central_admin` | Whole estate, census campaigns, final approvals |
| `zone_admin` | Their own zone; first-stage approvals |
| `security_officer` | Dashboard only; signs in with a username, not an email |

## Local setup

1. `npm install`
2. Create `.env.local` (never commit it):

   ```
   VITE_SUPABASE_URL=https://<project-ref>.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=<publishable key>
   ```

3. `npm run dev`

Other scripts: `npm run build`, `npm run preview`, `npm run lint`.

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

## Gate access codes

- Each approved resident can be issued one random code (e.g. `K7P4-M2XQ`) with a
  QR code and printable card: Residents page → Access code.
- Security officers check codes on their dashboard; every check is written to
  `gate_access_logs` and shown on the Access Logs page.
- Database side: `supabase/migrations/20261215120000_add_resident_access_codes.sql`.
