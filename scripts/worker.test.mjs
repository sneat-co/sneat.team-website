// Unit tests for the worker's pure, security-sensitive logic:
//   - Stripe webhook signature verification (constant-time, 5-min tolerance)
//   - the dark-launch config-missing path for POST /checkout/lifetime
//
// Run: node --test  (or `pnpm test`). No network, no KV, no wrangler needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import worker, {
  parseStripeSigHeader,
  timingSafeEqualHex,
  verifyStripeSignature,
} from '../worker.js';

const enc = new TextEncoder();

// Produce a valid Stripe-style v1 signature for a payload/timestamp/secret.
async function sign(payload, t, secret) {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(`${t}.${payload}`));
  return [...new Uint8Array(mac)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

test('parseStripeSigHeader extracts t and all v1 values', () => {
  const parsed = parseStripeSigHeader('t=1690000000,v1=aaa,v1=bbb,v0=zzz');
  assert.equal(parsed.t, 1690000000);
  assert.deepEqual(parsed.v1, ['aaa', 'bbb']);
});

test('parseStripeSigHeader is safe on empty/garbage input', () => {
  assert.deepEqual(parseStripeSigHeader(''), { t: null, v1: [] });
  assert.deepEqual(parseStripeSigHeader(null), { t: null, v1: [] });
  assert.deepEqual(parseStripeSigHeader('nonsense'), { t: null, v1: [] });
});

test('timingSafeEqualHex compares by value and length', () => {
  assert.equal(timingSafeEqualHex('abcd', 'abcd'), true);
  assert.equal(timingSafeEqualHex('abcd', 'abce'), false);
  assert.equal(timingSafeEqualHex('abcd', 'abcde'), false);
  assert.equal(timingSafeEqualHex('', ''), true);
});

test('verifyStripeSignature accepts a fresh, correctly-signed payload', async () => {
  const secret = 'whsec_test_secret';
  const payload = JSON.stringify({ type: 'checkout.session.completed' });
  const t = 1_700_000_000;
  const sig = await sign(payload, t, secret);
  const header = `t=${t},v1=${sig}`;
  assert.equal(await verifyStripeSignature(payload, header, secret, t), true);
});

test('verifyStripeSignature rejects a wrong secret', async () => {
  const payload = 'body';
  const t = 1_700_000_000;
  const sig = await sign(payload, t, 'whsec_right');
  const header = `t=${t},v1=${sig}`;
  assert.equal(await verifyStripeSignature(payload, header, 'whsec_wrong', t), false);
});

test('verifyStripeSignature rejects a tampered payload', async () => {
  const secret = 'whsec_test_secret';
  const t = 1_700_000_000;
  const sig = await sign('original', t, secret);
  const header = `t=${t},v1=${sig}`;
  assert.equal(await verifyStripeSignature('tampered', header, secret, t), false);
});

test('verifyStripeSignature rejects a stale timestamp (> 5 min)', async () => {
  const secret = 'whsec_test_secret';
  const payload = 'body';
  const t = 1_700_000_000;
  const sig = await sign(payload, t, secret);
  const header = `t=${t},v1=${sig}`;
  // now is 6 minutes after the signed timestamp -> outside tolerance.
  assert.equal(await verifyStripeSignature(payload, header, secret, t + 360), false);
});

test('verifyStripeSignature rejects a missing secret or header', async () => {
  assert.equal(await verifyStripeSignature('body', 't=1,v1=aa', '', 1), false);
  assert.equal(await verifyStripeSignature('body', null, 'whsec', 1), false);
  assert.equal(await verifyStripeSignature('body', 't=1', 'whsec', 1), false);
});

test('POST /checkout/lifetime returns 503 when Stripe is unconfigured (dark)', async () => {
  const req = new Request('https://sneat.team/checkout/lifetime', { method: 'POST' });
  const res = await worker.fetch(req, {}); // empty env => no STRIPE_* config
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.deepEqual(body, { ok: false, error: 'checkout_not_configured' });
});

test('GET /checkout/lifetime is method-not-allowed', async () => {
  const req = new Request('https://sneat.team/checkout/lifetime', { method: 'GET' });
  const res = await worker.fetch(req, {});
  assert.equal(res.status, 405);
});
