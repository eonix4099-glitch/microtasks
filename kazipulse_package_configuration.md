# KaziPulse package configuration

`package.json` is the source of truth for the Node.js package configuration.

- Runtime: Node.js, CommonJS, Express
- Persistence and authentication: Supabase Auth and Postgres
- Browser authentication: Supabase JavaScript client, served locally from `node_modules`
- Tests: `npm test`
- Local server: `npm run dev` or `npm start`

## Supabase setup

1. Keep `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` in the project-root `.env`.
2. Never expose the service-role key to browser code or commit `.env`.
3. Apply the SQL migration in `supabase/migrations/` to the Supabase project before starting the app.
4. Create and confirm an account, then grant the first administrator role from the Supabase SQL editor:

   ```sql
   update public.profiles
   set role = 'admin'
   where email = 'owner@example.com';
   ```

The local SQLite tables were empty when checked, so there are no existing records to migrate.
