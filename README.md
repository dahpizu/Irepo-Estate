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

Note: the base tables (`profiles`, `zones`, `streets`, `properties`, `buildings`,
`residents`, `households`, `vehicles`, `approvals`, `census_submissions`,
`zone_census_settings`) were created in the Supabase dashboard and are not yet in
`supabase/migrations`. Capture them with `supabase db pull` so the database can
be rebuilt from this repo.
