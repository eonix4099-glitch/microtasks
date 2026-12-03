import { httpServerHandler } from 'cloudflare:node';
import { env as processEnv } from 'node:process';

const serverEnvironmentVariables = [
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'PAYSTACK_SECRET_KEY',
  'PAYSTACK_PUBLIC_KEY'
];
let expressHandlerPromise;

async function getExpressHandler(env) {
  for (const name of serverEnvironmentVariables) {
    if (typeof env[name] === 'string') processEnv[name] = env[name];
  }
  if (!expressHandlerPromise) {
    expressHandlerPromise = import('../server.js').then((serverModule) =>
      httpServerHandler(serverModule.default.server)
    );
  }
  return expressHandlerPromise;
}

function withSecurityHeaders(response, supabaseUrl) {
  const headers = new Headers(response.headers);
  const supabaseOrigin = supabaseUrl ? new URL(supabaseUrl).origin : '';
  headers.set(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com https://js.paystack.co",
      "script-src-attr 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://paystack.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      `connect-src 'self' ${supabaseOrigin} https://api.paystack.co`,
      "frame-src 'self' https://checkout.paystack.com",
      "form-action 'self' https://api.paystack.co https://checkout.paystack.com"
    ].join('; ')
  );
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Frame-Options', 'SAMEORIGIN');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const expressHandler = await getExpressHandler(env);
      return expressHandler.fetch(request);
    }

    const response = await env.ASSETS.fetch(request);
    return withSecurityHeaders(response, env.SUPABASE_URL);
  }
};
