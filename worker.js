// Edge router for the single sneat.team origin.
//
//   POST /waitlist        -> validate an email, store {email, ts, source, plan}
//                            in KV, return JSON for the inline thank-you state.
//   reserved public path  -> the static Astro landing (or its own 404).
//   everything else        -> the root-mounted Angular SPA (index.app.html shell).
//
// The Astro landing owns `/` (dist/index.html); the Sneat.team Angular app is
// mounted at the root and its SPA shell is stored as dist/index.app.html so the
// two never collide (see scripts/assemble-app.mjs). Mirrors the requoter.app /
// rsvp.express root-mount fold (sneat-libs docs/extension-standards, ADR 0001).
//
// The app build lives in sneat-co/sneat-apps (project `team-app`) and is
// vendored into app-dist/ here — see scripts/assemble-app.mjs for why.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

async function handleWaitlist(request, env) {
  let email = '';
  let source = 'landing';
  let plan = '';
  try {
    const ct = request.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      const body = await request.json();
      email = String(body.email || '');
      if (body.source) source = String(body.source);
      if (body.plan) plan = String(body.plan);
    } else {
      const form = await request.formData();
      email = String(form.get('email') || '');
      if (form.get('source')) source = String(form.get('source'));
      if (form.get('plan')) plan = String(form.get('plan'));
    }
  } catch {
    return json({ ok: false, error: 'bad_request' }, 400);
  }

  email = email.trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return json({ ok: false, error: 'invalid_email' }, 422);
  }
  source = source.slice(0, 64);
  plan = plan.trim().toLowerCase().slice(0, 32);

  const entry = { email, ts: new Date().toISOString(), source };
  if (plan) entry.plan = plan;
  if (env.WAITLIST) {
    // Keyed by email: re-submitting the same address just refreshes the entry.
    await env.WAITLIST.put(`waitlist:${email}`, JSON.stringify(entry));
  } else {
    // Fallback if the KV binding is ever missing (e.g. local preview without KV).
    console.log('waitlist signup (no KV binding):', JSON.stringify(entry));
  }
  return json({ ok: true });
}

// Reserved public paths are landing-owned: an asset miss there 404s as the
// landing rather than falling through to the app shell. The Astro landing is a
// single-locale one-pager, so this is small. KEEP IN SYNC with the landing's
// static output (@sneat/core reserved-public-path.ts is the canonical contract).
function isReservedPublicPath(pathname) {
  let p = pathname || '/';
  if (p.length > 1 && p.endsWith('/')) p = p.replace(/\/+$/, '') || '/';
  if (p === '/') return true;
  if (p === '/waitlist') return true;
  if (p === '/robots.txt') return true;
  if (/^\/sitemap[-\w]*\.xml$/.test(p)) return true;
  if (p === '/favicon.svg' || p === '/favicon.ico') return true;
  if (p === '/og.png') return true;
  if (p === '/manifest.webmanifest') return true;
  if (p === '/.well-known' || p.startsWith('/.well-known/')) return true;
  return false;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;

    if (p === '/waitlist') {
      if (request.method === 'POST') return handleWaitlist(request, env);
      return json({ ok: false, error: 'method_not_allowed' }, 405);
    }

    // Serve a matching static asset: landing pages + the app's JS/CSS/assets.
    const res = await env.ASSETS.fetch(request);
    if (res.status !== 404) return res;

    // Asset miss. Reserved public space never falls back to the app shell — a
    // missing landing page or static file 404s as itself.
    if (isReservedPublicPath(p)) return res;

    // Application deep link (e.g. /login, /space/..., /my) -> serve the Angular
    // SPA shell so the client router can take over, keeping the requested URL.
    const shellUrl = new URL('/index.app.html', url.origin);
    let shell = await env.ASSETS.fetch(new Request(shellUrl, request));
    if (shell.status >= 301 && shell.status <= 308) {
      const loc = shell.headers.get('location');
      if (loc) {
        shell = await env.ASSETS.fetch(
          new Request(new URL(loc, url.origin), request),
        );
      }
    }
    // If the app shell isn't present (landing-only deploy), fall back to the
    // landing so `/` still works and deep links show the landing home.
    if (shell.status === 404) return res;
    return new Response(shell.body, { status: 200, headers: shell.headers });
  },
};
