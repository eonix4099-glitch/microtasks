# KaziPulse

KaziPulse is a microtask platform built with Node.js, Express, and Supabase. It includes a browser-based freelancer app, an admin interface, task catalog imports, and Paystack checkout integration.

## Requirements

- Node.js and npm
- A Supabase project
- A Paystack secret key for payment processing

## Setup

1. Install dependencies:

   ```sh
   npm install
   ```

2. Create a root `.env` file with the server-side settings:

   ```dotenv
   SUPABASE_URL=https://your-project.supabase.co
   SUPABASE_ANON_KEY=your-supabase-anon-key
   SUPABASE_SERVICE_ROLE_KEY=your-supabase-service-role-key
   PAYSTACK_PUBLIC_KEY=pk_test_your-paystack-public-key
   PAYSTACK_SECRET_KEY=your-paystack-secret-key
   ```

   Keep `.env` and the service-role and Paystack secret keys private. Never put secret keys in browser code or commit them.

3. Apply the SQL migrations in `supabase/migrations/` to the new Supabase project in filename order. They create the app schema and seed its task catalog; they do not contain project credentials.

4. Start the Express server:

   ```sh
   npm start
   ```

## Useful commands

| Command | Purpose |
| --- | --- |
| `npm start` | Start the Express server |
| `npm test` | Run the automated tests |
| `npm run build` | Generate Worker assets in `public/` |
| `npm run import-task-catalogs` | Validate task catalog JSON and regenerate its SQL migration |
| `npm run dev` | Start a local Cloudflare Worker with Wrangler |
| `npm run deploy` | Deploy the Cloudflare Worker |

Wrangler is configured in `wrangler.jsonc` to serve `src/index.js` and the generated `public/` assets. Local `.env` values are not uploaded to Cloudflare. Before deploying, configure `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `PAYSTACK_PUBLIC_KEY`, and `PAYSTACK_SECRET_KEY` as Worker variables or secrets. Store the service-role and Paystack secret keys as secrets; the public key is browser-safe.

Create or update the secret values interactively with:

```sh
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_ANON_KEY
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put PAYSTACK_PUBLIC_KEY
npx wrangler secret put PAYSTACK_SECRET_KEY
```

Deploy again after setting the values. The API reports the names of any required Worker variables that are still missing without exposing their values.

## Supabase administration

After creating and confirming an account, grant the first administrator role from the Supabase SQL editor:

```sql
update public.profiles
set role = 'admin'
where email = 'owner@example.com';
```

Application data, including task, payment, and payout records, is stored in Supabase Postgres. Payout requests are submitted for administrator review and do not automatically send money.

## Paystack

Configure the Paystack webhook URL as:

```text
https://<your-domain>/api/paystack/webhook
```

Use Paystack test credentials before switching to live payments. A browser redirect alone does not credit a purchase; the server verifies the transaction before applying credits.
