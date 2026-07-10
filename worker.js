// Edge router for the single sneat.team origin.
//
//   POST /waitlist         -> validate an email, store {email, ts, source, plan}
//                             in KV, return JSON for the inline thank-you state.
//   POST /checkout/lifetime -> create a Stripe Checkout Session for the Team
//                             Lifetime tier. Returns {ok,url} or, when Stripe is
//                             not yet configured, 503 {ok:false,
//                             error:"checkout_not_configured"} so the landing
//                             falls back to the waitlist (dark launch).
//   GET  /thanks           -> the static post-purchase thank-you page.
//   POST /stripe/webhook   -> verify the Stripe signature and record a completed
//                             purchase into the sneat_team_purchases KV.
//   reserved public path   -> the static Astro landing (or its own 404).
//   everything else        -> the root-mounted Angular SPA (index.app.html shell).
//
// The Astro landing owns `/` (dist/index.html); the Sneat.team Angular app is
// mounted at the root and its SPA shell is stored as dist/index.app.html so the
// two never collide (see scripts/assemble-app.mjs). Mirrors the requoter.app /
// rsvp.express root-mount fold (sneat-libs docs/extension-standards, ADR 0001).
//
// The app build lives in sneat-co/sneat-team (product repo, project `team-app`)
// and is vendored into app-dist/ here via that repo's scripts/vendor-app-dist.mjs
// — see scripts/assemble-app.mjs for why the bundle is committed.
//
// PAYMENTS ARE DARK-LAUNCHED: the checkout + webhook code ships complete but
// stays inert until the founder sets STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET
// (wrangler secrets) and the STRIPE_PRICE_LIFETIME var. See docs/stripe-setup.md.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Stripe rejects webhook events whose timestamp is more than this many seconds
// from now — matches Stripe's own recommended 5-minute replay tolerance.
const STRIPE_SIG_TOLERANCE_SECONDS = 5 * 60;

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

// ---------------------------------------------------------------------------
// Stripe Checkout — Team Lifetime ($299 launch offer, first 100 teams).
// ---------------------------------------------------------------------------

// True only when every piece of Stripe config the checkout needs is present.
// Missing anything -> the endpoint 503s and the landing falls back to waitlist.
function isCheckoutConfigured(env) {
  return Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_PRICE_LIFETIME);
}

async function handleCheckoutLifetime(request, env) {
  if (!isCheckoutConfigured(env)) {
    // Dark-launch state: endpoint is live but Stripe isn't wired yet. The
    // landing treats this as "join the waitlist instead".
    return json({ ok: false, error: 'checkout_not_configured' }, 503);
  }

  // Stripe's Checkout Session create endpoint is form-encoded, incl. nested
  // keys like line_items[0][price]. No SDK — plain fetch with a Bearer key,
  // which is all Workers can run.
  const params = new URLSearchParams();
  params.set('mode', 'payment');
  params.set('line_items[0][price]', env.STRIPE_PRICE_LIFETIME);
  params.set('line_items[0][quantity]', '1');
  params.set('success_url', 'https://sneat.team/thanks?session_id={CHECKOUT_SESSION_ID}');
  params.set('cancel_url', 'https://sneat.team/#pricing');
  params.set('allow_promotion_codes', 'true');
  params.set('metadata[tier]', 'lifetime');
  params.set('metadata[offer]', 'first-100-299');

  let res;
  try {
    res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });
  } catch (err) {
    console.error('stripe checkout create failed (network):', err);
    return json({ ok: false, error: 'checkout_unavailable' }, 502);
  }

  const session = await res.json().catch(() => null);
  if (!res.ok || !session || !session.url) {
    console.error('stripe checkout create failed:', res.status, session && session.error);
    return json({ ok: false, error: 'checkout_unavailable' }, 502);
  }

  return json({ ok: true, url: session.url });
}

// ---------------------------------------------------------------------------
// Stripe webhook signature verification (constant-time, 5-minute tolerance).
// ---------------------------------------------------------------------------

// Parse a `Stripe-Signature` header: "t=1690000000,v1=abc...,v1=def...".
// Returns { t: <number|null>, v1: <string[]> }.
export function parseStripeSigHeader(header) {
  const out = { t: null, v1: [] };
  if (!header) return out;
  for (const part of header.split(',')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key === 't') {
      const n = Number(value);
      if (Number.isFinite(n)) out.t = n;
    } else if (key === 'v1') {
      out.v1.push(value);
    }
  }
  return out;
}

// Length-independent constant-time compare of two hex strings.
export function timingSafeEqualHex(a, b) {
  const enc = new TextEncoder();
  const ab = enc.encode(a || '');
  const bb = enc.encode(b || '');
  // Mixing the lengths in prevents leaking the compared length via early exit.
  let diff = ab.length ^ bb.length;
  const len = Math.max(ab.length, bb.length);
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] || 0) ^ (bb[i] || 0);
  }
  return diff === 0;
}

function toHex(buffer) {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

// Verify a Stripe webhook payload against its signature header.
//   payload   raw request body text (must be the exact bytes Stripe signed)
//   header    the Stripe-Signature header value
//   secret    the endpoint's signing secret (whsec_...)
//   nowSeconds current unix time in seconds (injectable for tests)
// Returns true only when a v1 signature matches AND the timestamp is fresh.
export async function verifyStripeSignature(payload, header, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!secret) return false;
  const { t, v1 } = parseStripeSigHeader(header);
  if (t === null || v1.length === 0) return false;
  if (Math.abs(nowSeconds - t) > STRIPE_SIG_TOLERANCE_SECONDS) return false;

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(`${t}.${payload}`));
  const expected = toHex(mac);

  // A signature header may carry several v1 values (during secret rotation);
  // accept if any matches, but always compare constant-time.
  let matched = false;
  for (const candidate of v1) {
    if (timingSafeEqualHex(expected, candidate)) matched = true;
  }
  return matched;
}

async function handleStripeWebhook(request, env) {
  const payload = await request.text();
  const sig = request.headers.get('stripe-signature');
  const ok = await verifyStripeSignature(payload, sig, env.STRIPE_WEBHOOK_SECRET);
  if (!ok) {
    return json({ ok: false, error: 'invalid_signature' }, 400);
  }

  let event;
  try {
    event = JSON.parse(payload);
  } catch {
    return json({ ok: false, error: 'bad_request' }, 400);
  }

  if (event && event.type === 'checkout.session.completed') {
    const session = (event.data && event.data.object) || {};
    const record = {
      email:
        (session.customer_details && session.customer_details.email) ||
        session.customer_email ||
        '',
      ts: new Date().toISOString(),
      session_id: session.id || '',
      tier: (session.metadata && session.metadata.tier) || 'lifetime',
    };
    if (env.PURCHASES && record.session_id) {
      // Keyed by session id: the durable, idempotent purchase record.
      await env.PURCHASES.put(`purchase:${record.session_id}`, JSON.stringify(record));
    } else {
      console.log('purchase (no KV binding):', JSON.stringify(record));
    }
  }

  // Always 200 a verified event so Stripe stops retrying.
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
  if (p === '/thanks') return true;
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

    if (p === '/checkout/lifetime') {
      if (request.method === 'POST') return handleCheckoutLifetime(request, env);
      return json({ ok: false, error: 'method_not_allowed' }, 405);
    }

    if (p === '/stripe/webhook') {
      if (request.method === 'POST') return handleStripeWebhook(request, env);
      return json({ ok: false, error: 'method_not_allowed' }, 405);
    }

    // The thank-you page is a real landing asset (built to dist/thanks/). The
    // asset layer 307-redirects both `/thanks` and `/thanks/index.html` to the
    // canonical `/thanks/`, so fetch that directly and return it as a clean 200
    // — success_url `/thanks?session_id=...` must not bounce through a redirect.
    if (p === '/thanks' && request.method === 'GET') {
      const asset = await env.ASSETS.fetch(
        new Request(new URL('/thanks/', url.origin), request),
      );
      if (asset.status === 200) {
        return new Response(asset.body, {
          status: 200,
          headers: asset.headers,
        });
      }
      // Fall through to normal asset handling if the page isn't built yet.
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
