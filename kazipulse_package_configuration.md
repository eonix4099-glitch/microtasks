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

## Paystack setup

1. Add `PAYSTACK_SECRET_KEY` as a Cloudflare Worker secret. Keep the secret key out of `wrangler.jsonc`, source control, and browser code.
2. Use a matching test or live secret key for the desired Paystack environment. The app detects the secret-key mode and labels the credit purchase screen. A public key is not needed because the app uses Paystack's hosted checkout.
3. Configure the Paystack dashboard callback URL as the deployed app's HTTPS root as a fallback. Browser-initiated transactions pass their validated same-origin HTTPS root during initialization.
4. Configure the Paystack webhook URL as `https://<your-worker-domain>/api/paystack/webhook`. The webhook verifies Paystack's HMAC signature, and transaction verification checks the reference, successful status, KES currency, and that the paid amount is at least the expected amount before credits are applied.
5. Test deposits using Paystack test credentials before switching the secret to a live key. A browser redirect or callback alone does not credit a purchase.

Payout requests are recorded as `Processing` for administrator review and CSV export; they do not automatically send money through Paystack or M-Pesa.

Application data, including the task catalog and payment records, is stored in Supabase Postgres. This Worker does not use a local SQLite database.
