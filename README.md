# sneat.team — redirect to Sneat.work Team

**Sneat.team is no longer a standalone product.** It has been merged into the
**Team module of Sneat.work**. The redirects are **Cloudflare zone Single
Redirect rules** on the `sneat.team` zone — no Worker, nothing deploys from
this repo:

| From | To | Rule |
|------|----|------|
| `sneat.team/*`, `www.sneat.team/*` | `https://sneat.work/team/` (301, query preserved) | `b1b0b91e593347afb1e4b8d64a637f32` |
| `app.sneat.team/*` | `https://app.sneat.work/<path>` (301, path + query preserved) | `ecd4424b8e394c5f983fe76e191a3755` |

- The `/__/*` paths on the apex are excluded from the redirect; they belong to
  the shared Firebase auth proxy route.
- `app.sneat.team` has no DNS record yet, so its rule is dormant; add a proxied
  `AAAA app.sneat.team 100::` to activate it.
- The redirect Worker (`worker.js`, `wrangler.jsonc`, deploy workflow) was
  retired on 2026-10-16 to stay within the Workers Free plan; it is in git
  history. The former Astro landing + waitlist/Stripe backend are also in
  history; the `WAITLIST` / `PURCHASES` KV data is retained in Cloudflare.

**Canonical homes (since 2026-12-10, [backstage ADR 0039](https://github.com/sneat-co/backstage/blob/main/docs/decisions/0039-sneat-app-and-sneat-work-domain-layout.md)):**
Sneat Work is root-mounted on `sneat.work` — marketing → [sneat.work/en/team/](https://sneat.work/en/team/),
app → `sneat.work/<app path>`. `app.sneat.work` only redirects to `sneat.work`.

The two rules above still target the pre-ADR addresses. They keep working
through one extra hop (`sneat.work/team/` → `/en/team/`, `app.sneat.work/<path>`
→ `sneat.work/<path>`). Retarget them (zone Rulesets edit) to
`https://sneat.work/en/team/` and `https://sneat.work/<path>` to drop the hop.

Decisions: [`sneat-work` idea](https://github.com/sneat-co/backstage/blob/main/spec/ideas/sneat-work.md),
[hosting ADR 0005](https://github.com/sneat-co/sneat-specs/blob/main/spec/decisions/0005-sneat-work-hosting-and-team-merge.md)
(app hosting superseded by ADR 0039).
