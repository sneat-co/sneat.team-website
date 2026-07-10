// Fold the prebuilt Sneat.team Angular app into the Astro landing `dist/` so the
// single Cloudflare Worker (`sneat-team`) serves both from one origin.
//
//   dist/index.html      -> the Astro landing home (`/`) — never overwritten.
//   dist/index.app.html  -> the Angular SPA shell served for app deep links
//                           (/login, /space/..., /my, ...). See worker.js.
//   dist/<hashed js/css>, dist/assets/, dist/svg/ -> the app's own static files
//                           (hashed names never collide with Astro's _astro/).
//
// The app is BUILT IN A DIFFERENT REPO (sneat-co/sneat-team, project `team-app`
// — the product repo's composition root for team spaces, consuming the
// published @sneat/ext-scrumspace-* packages). Because CI here only builds the
// Astro landing, the app build is vendored into `app-dist/` and refreshed from
// that repo's vendor script (its source of truth for this bundle):
//   (in sneat-team/frontend)  node scripts/vendor-app-dist.mjs ../../sneat.team-website/app-dist
//   (== nx build team-app --configuration=production, then delete-then-copy
//    dist/apps/team-app/browser/ -> app-dist/ here)
// Committing the bundle keeps `pnpm build` here reproducible in CI (no
// cross-repo checkout needed) — mirrors the requoter/assetus root-mount fold,
// which build the app in-repo.
import { cp, access, rename } from 'node:fs/promises';
import { sep } from 'node:path';

const APP = './app-dist';
const DIST = './dist';

try {
  await access(`${APP}/index.html`);
} catch {
  console.warn(
    `[assemble-app] No app bundle at ${APP}/index.html — deploying landing only. ` +
      `Vendor the app build into app-dist/ to root-mount the Sneat.team app.`,
  );
  process.exit(0);
}

// Copy the app build into dist, but never clobber the landing's index.html.
await cp(APP, DIST, {
  recursive: true,
  force: true,
  filter: (src) => !src.endsWith(`${sep}index.html`),
});

// The app's index.html becomes the SPA shell served for application deep links.
await cp(`${APP}/index.html`, `${DIST}/index.app.html`, { force: true });

console.log(
  '[assemble-app] Folded Sneat.team app into landing dist (SPA shell: dist/index.app.html).',
);
