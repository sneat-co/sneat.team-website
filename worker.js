// Redirect worker for the merged sneat.team domain.
//
// Sneat.team is no longer a standalone product — it is the Team module of
// Sneat.work (see sneat-co/backstage spec/ideas/sneat-work.md and sneat-specs
// spec/decisions/0005-sneat-work-hosting-and-team-merge.md). This worker retires
// the old landing/app and 301-redirects the domain:
//
//   sneat.team/*        -> https://sneat.work/team/        (query preserved)
//   www.sneat.team/*    -> https://sneat.work/team/        (query preserved)
//   app.sneat.team/*    -> https://app.sneat.work/<path>   (path + query preserved)
//
// Paths collapse to the canonical Team landing rather than fabricating deep links
// that don't exist (there is a single /team/ page). Query strings are preserved
// so invitation / campaign / onboarding params survive the redirect.
//
// The former Astro landing + waitlist/Stripe backend live in this repo's git
// history; the WAITLIST / PURCHASES KV data is retained in Cloudflare.

const TEAM_URL = 'https://sneat.work/team/';
const APP_ORIGIN = 'https://app.sneat.work';

export default {
  fetch(request) {
    const url = new URL(request.url);

    // app.sneat.team -> app.sneat.work, preserving the deep-link path + query.
    if (url.hostname.startsWith('app.')) {
      return Response.redirect(`${APP_ORIGIN}${url.pathname}${url.search}`, 301);
    }

    // Everything else (apex + www) -> the canonical Team landing. Preserve the
    // query string (invite/campaign/onboarding context); collapse the path.
    return Response.redirect(`${TEAM_URL}${url.search}`, 301);
  },
};
