import { httpServerHandler } from 'cloudflare:node';
import serverModule from '../server.js';

const expressHandler = httpServerHandler(serverModule.server);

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
      return expressHandler.fetch(request);
    }

    const response = await env.ASSETS.fetch(request);
    return withSecurityHeaders(response, env.SUPABASE_URL);
  }
};
