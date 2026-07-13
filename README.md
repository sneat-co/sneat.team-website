# sneat.team — redirect to Sneat.work Team

**Sneat.team is no longer a standalone product.** It has been merged into the
**Team module of Sneat.work**. This repo is now a **Cloudflare redirect worker**:

| From | To |
|------|----|
| `sneat.team/*`, `www.sneat.team/*` | `https://sneat.work/team/` (301, query preserved) |
| `app.sneat.team/*` | `https://app.sneat.work/<path>` (301, path + query preserved) |

- Redirect logic: [`worker.js`](worker.js). Deploy config: [`wrangler.jsonc`](wrangler.jsonc).
- The former Astro landing + waitlist/Stripe backend are in this repo's **git
  history**; the `WAITLIST` / `PURCHASES` KV data is retained in Cloudflare.
- Enable the zone routes once `sneat.team` nameservers point to Cloudflare (see
  `wrangler.jsonc`).

**Canonical homes:** marketing → [sneat.work/team/](https://sneat.work/team/) ·
app → [app.sneat.work](https://app.sneat.work).
Decisions: [`sneat-work` idea](https://github.com/sneat-co/backstage/blob/main/spec/ideas/sneat-work.md),
[hosting ADR 0005](https://github.com/sneat-co/sneat-specs/blob/main/spec/decisions/0005-sneat-work-hosting-and-team-merge.md).
