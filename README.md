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

## Standalone early-access interest form

The Dockerized form in `interest-form/` is separate from the existing Supabase-backed platform. It runs as a single Node.js container, stores responses and durable email jobs in `./data/kazipulse.db`, and sends mail through the Gmail HTTPS API using OAuth refresh credentials.

The signup link points directly to the account-creation form at `https://microtasks.kazipulse.workers.dev/?signup=1`.

1. Copy `.env.example` to `.env`, set `ADMIN_PASSWORD` to a strong unique password, and configure the signup URL and Gmail OAuth variables: `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, and `FROM_EMAIL`. The sender address must be the Gmail account that authorized the app or one of its verified send-as aliases.
2. Start the form with `docker compose up --build -d`.
3. Open `http://localhost:3000` for the form and `http://localhost:3000/admin` for the protected submissions table and CSV export. Use `admin` as the HTTP Basic Auth username and the configured `ADMIN_PASSWORD`; if `PORT` is changed in `.env`, use that port instead.

To obtain the Gmail values, create a Google Cloud project, enable the Gmail API, configure the OAuth consent screen, and create an OAuth client. Authorize only the `https://www.googleapis.com/auth/gmail.send` scope (the app only sends messages). Use the OAuth 2.0 Playground with your own OAuth client credentials to authorize the Gmail account and exchange the authorization code for a refresh token. Keep the client secret and refresh token private. Add these values to Railway Variables for production, with `FROM_EMAIL` set to the authorized Gmail sender address.

Google OAuth apps left in Testing mode issue refresh tokens that expire after 7 days for Gmail scopes. A long-running production configuration may require publishing and verifying the OAuth app; Google can require an app website and privacy-policy links on a domain you own. Without a domain, treat this Gmail setup as a limited test rather than guaranteed permanent email delivery.

Email jobs are retried with increasing delays if Gmail API delivery fails. The admin page shows their current status, attempts, and most recent error. `SECOND_EMAIL_DELAY_MINUTES=0` makes the follow-up eligible immediately. The SQLite database is persisted in the mounted `data` directory across container restarts.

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
