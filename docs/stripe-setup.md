# Stripe checkout — Team Lifetime (activation runbook)

The **Team Lifetime** checkout ($299 launch offer, first 100 teams, then $499)
ships **dark**: all the code is deployed, but the endpoint stays inert until the
founder wires Stripe up. Until then:

- `POST /checkout/lifetime` → `503 {"ok":false,"error":"checkout_not_configured"}`
- The landing's "Reserve for $299" button falls back to the waitlist
  (`plan=lifetime`) with a "checkout opening soon — waitlist locks your price"
  note. **No fake buy button is ever shown.**

This is the first payment instrument in the Sneat ecosystem. Keep it boring and
verifiable.

## What's in the code

| Piece | Where | Notes |
| --- | --- | --- |
| `POST /checkout/lifetime` | `worker.js` → `handleCheckoutLifetime` | Creates a Stripe Checkout Session via the REST API (fetch + Bearer key, no SDK). `mode=payment`, price from `STRIPE_PRICE_LIFETIME`, `allow_promotion_codes`, metadata `{tier:"lifetime", offer:"first-100-299"}`. |
| `GET /thanks` | `src/pages/thanks.astro` + `worker.js` | Static branded thank-you page. `success_url = https://sneat.team/thanks?session_id={CHECKOUT_SESSION_ID}`. |
| `POST /stripe/webhook` | `worker.js` → `handleStripeWebhook` | Verifies the `Stripe-Signature` (HMAC-SHA256, constant-time compare, 5-min tolerance) and, on `checkout.session.completed`, writes `{email, ts, session_id, tier}` to the `PURCHASES` KV. |
| Config gate | `worker.js` → `isCheckoutConfigured` | Needs both `STRIPE_SECRET_KEY` and `STRIPE_PRICE_LIFETIME`. Missing either → 503. |

`cancel_url = https://sneat.team/#pricing`.

## Config it needs

| Name | Kind | Set with |
| --- | --- | --- |
| `STRIPE_SECRET_KEY` | secret | `wrangler secret put STRIPE_SECRET_KEY` |
| `STRIPE_WEBHOOK_SECRET` | secret | `wrangler secret put STRIPE_WEBHOOK_SECRET` |
| `STRIPE_PRICE_LIFETIME` | plaintext var | `wrangler.jsonc` → `vars` (currently `""`) or the dashboard |
| `PURCHASES` | KV binding | already wired in `wrangler.jsonc` (namespace `sneat_team_purchases`, id `c0b002b6dcb04052b95608a0186144d1`) |

Run wrangler from the repo root (it reads `wrangler.jsonc`), with
`CLOUDFLARE_API_TOKEN` set and `CLOUDFLARE_ACCOUNT_ID=01c8a86fc1064f063eb5dd9d101d7001`.

## Activation — production

1. **Create the product + price in Stripe (live mode).**
   - Dashboard → Products → *Add product*: name **Sneat.team — Team Lifetime**.
   - Price: **$299.00 USD**, **One time**. Copy the price id (`price_...`).
   - The "first 100 teams" limit is **manual for v1**: watch the
     `sneat_team_purchases` KV / Stripe payments and flip the price to $499 (a
     new price id, swap `STRIPE_PRICE_LIFETIME`) once 100 have sold. No automatic
     inventory cap in this version.

2. **Set the secret key.**
   ```sh
   wrangler secret put STRIPE_SECRET_KEY
   # paste sk_live_...
   ```

3. **Set the price id.** Edit `wrangler.jsonc`:
   ```jsonc
   "vars": { "STRIPE_PRICE_LIFETIME": "price_liveXXXXXXXX" }
   ```
   (Commit + push so CI redeploys, or `wrangler deploy` directly.)

4. **Create the webhook endpoint in Stripe.**
   - Dashboard → Developers → Webhooks → *Add endpoint*.
   - URL: `https://sneat.team/stripe/webhook`
   - Events: **`checkout.session.completed`** (only).
   - Copy the signing secret (`whsec_...`).

5. **Set the webhook secret.**
   ```sh
   wrangler secret put STRIPE_WEBHOOK_SECRET
   # paste whsec_...
   ```

6. **Redeploy** (push to `main` triggers the Cloudflare deploy workflow, or
   `wrangler deploy`).

7. **Smoke test live:** `POST /checkout/lifetime` should now return
   `{"ok":true,"url":"https://checkout.stripe.com/..."}` instead of the 503.
   Complete a real (or promo-code-discounted) purchase and confirm a
   `purchase:<session_id>` key appears in the `sneat_team_purchases` KV.

## Test-mode walkthrough (before going live)

Use Stripe **test mode** keys (`sk_test_...`, `price_test_...`, a test webhook
`whsec_...`) to rehearse end-to-end without real charges.

1. Set the test secret + price id + a **separate** deploy or `wrangler dev`
   session (don't put test keys on the production worker).
2. Drive checkout from the landing (or `curl -X POST https://.../checkout/lifetime`)
   → follow the returned `url`, pay with test card `4242 4242 4242 4242`, any
   future expiry, any CVC.
3. Land on `/thanks?session_id=cs_test_...` (should be a 200 branded page).
4. Forward webhooks locally with the Stripe CLI:
   ```sh
   stripe login
   stripe listen --forward-to https://<your-test-host>/stripe/webhook
   # in another shell, or just complete the test checkout above:
   stripe trigger checkout.session.completed
   ```
   `stripe listen` prints a `whsec_...` — that's the `STRIPE_WEBHOOK_SECRET` for
   the CLI-forwarded events. Confirm the worker logs a stored purchase and the
   KV key is written.
5. A bad signature (wrong secret / replayed old timestamp) must return
   `400 invalid_signature` — covered by `scripts/worker.test.mjs`.

## Local unit tests

```sh
pnpm test   # node --test — signature verify, tolerance, config-missing 503
```

No network, KV, or wrangler needed; safe to run in CI.

## Refund policy (founder decision 2026-07-10)

Team Lifetime carries a **90-day money-back guarantee — full refund, no questions**. Runbook: Stripe Dashboard → Payments → refund the payment in full (Stripe does not return its original processing fee — accepted cost); then delete the purchase record from the `sneat_team_purchases` KV namespace and, if a team was provisioned, downgrade it to Free. Refund requests arrive via alex@sneat.co until support tooling exists.
