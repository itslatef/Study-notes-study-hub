/**
 * Folio — Self-Hostable Cloudflare Worker KV Sync Backend (Commercial Reference)
 *
 * Deploy in 2 minutes for private enterprise deployments:
 * 1. Create a Cloudflare KV namespace bound as `FOLIO_VAULT`
 * 2. Optionally set secret `SYNC_BEARER_TOKEN` in Worker Environment Variables
 * 3. Configure Folio -> Settings -> Cloud Sync -> Custom HTTPS REST
 *    with `https://your-worker.workers.dev/vault/<room-id>` and your Bearer Token.
 */
export default {
  async fetch(request, env) {
    const corsHeaders = {
      'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
      'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Cache-Control': 'no-store',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (env.SYNC_BEARER_TOKEN) {
      const auth = request.headers.get('Authorization') || '';
      if (auth !== `Bearer ${env.SYNC_BEARER_TOKEN}`) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }

    const url = new URL(request.url);
    const key = url.pathname.replace(/^\/+|\/+$/g, '') || 'default';
    if (!/^[a-zA-Z0-9/_-]{1,128}$/.test(key)) {
      return new Response(JSON.stringify({ error: 'Invalid vault key' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (request.method === 'GET') {
      const data = await env.FOLIO_VAULT.get(key);
      if (data === null) {
        return new Response('null', {
          status: 404,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      return new Response(data, {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (request.method === 'PUT') {
      const body = await request.text();
      if (body.length > 15 * 1024 * 1024) {
        return new Response(JSON.stringify({ error: 'Payload too large' }), {
          status: 413,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      await env.FOLIO_VAULT.put(key, body);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
  },
};
