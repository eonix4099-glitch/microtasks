import { httpServerHandler } from 'cloudflare:node';
import process from 'node:process';

const serverEnvironmentVariables = [
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'PAYSTACK_PUBLIC_KEY',
  'PAYSTACK_SECRET_KEY'
];
let expressHandlerPromise;

async function getExpressHandler(env) {
  const missingVariables = serverEnvironmentVariables.filter(
    (name) => typeof env[name] !== 'string' || !env[name].trim()
  );
  if (missingVariables.length) {
    throw new Error(`Missing required Worker environment variables: ${missingVariables.join(', ')}`);
  }

  for (const name of serverEnvironmentVariables) {
    process.env[name] = env[name];
  }
  if (!expressHandlerPromise) {
    expressHandlerPromise = import('../server.js')
      .then((serverModule) => httpServerHandler(serverModule.default.server))
      .catch((error) => {
        expressHandlerPromise = null;
        throw error;
      });
  }
  return expressHandlerPromise;
}

function getSupabaseOrigin(supabaseUrl) {
  if (!supabaseUrl) return '';
  try {
    const normalized = String(supabaseUrl)
      .trim()
      .replace(/^https?:\/\/https?:\/\//i, 'https://')
      .replace(/\/rest\/v1\/?$/i, '')
      .replace(/\/+$/, '');
    return new URL(normalized).origin;
  } catch {
    return '';
  }
}

function withSecurityHeaders(response, supabaseUrl) {
  const headers = new Headers(response.headers);
  const supabaseOrigin = getSupabaseOrigin(supabaseUrl);
  headers.set(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com https://cdn.jsdelivr.net https://js.paystack.co",
      "script-src-attr 'unsafe-inline'",
      "frame-src 'self' https://checkout.paystack.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://paystack.com https://cdn.jsdelivr.net",
      "font-src 'self' https://fonts.gstatic.com data:",
      `connect-src 'self' ${supabaseOrigin}`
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

function resolveAssetPathname(pathname) {
  if (pathname === '/admin' || pathname === '/admin/') return '/admin.html';
  if (pathname === '/invite' || pathname.startsWith('/invite/')) return '/';
  return pathname;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      try {
        const expressHandler = await getExpressHandler(env);
        return await expressHandler.fetch(request);
      } catch (error) {
        const errorMessage = error && error.message ? error.message : String(error);
        console.error('[Worker API error]', errorMessage);
        const missingVariables = /^Missing required Worker environment variables: (.+)$/.exec(errorMessage);
        return new Response(
          JSON.stringify({
            ok: false,
            error: missingVariables
              ? `Worker configuration is missing: ${missingVariables[1]}. Add these as Worker variables or secrets and redeploy.`
              : 'Server configuration error. Verify Worker environment variables and secrets.'
          }),
          {
            status: 500,
            headers: { 'Content-Type': 'application/json; charset=utf-8' }
          }
        );
      }
    }

    const assetPathname = resolveAssetPathname(url.pathname);
    const assetRequest = assetPathname === url.pathname
      ? request
      : new Request(new URL(assetPathname, request.url), request);
    const response = await env.ASSETS.fetch(assetRequest);
    return withSecurityHeaders(response, env.SUPABASE_URL);
  }
};
