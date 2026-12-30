# P6-T03: PostHog product analytics

**Status:** Approved (Opus, 2026-12-30). Requested by Stephen on 2026-12-30: one PostHog project for all his apps, each
event tagged with the app's name. Stephen asked for the code directly, so Opus wrote it in this task; review it as usual.

## Change

1. Server env: `POSTHOG_KEY` (optional, the public `phc_` project key; unset means analytics is off) and `POSTHOG_HOST`
   (https, default `https://us.i.posthog.com`). Documented in `.env.example` and the self-hosting env table, and passed
   through Turborepo.
2. `flags.get` returns `analytics: { posthogKey, posthogHost }` only when the key is set. Runtime config, so one image
   serves staging and production with different projects.
3. Web (`apps/web/src/features/analytics`): `posthog-js` loads lazily, only with a key. Every event carries
   `app=careeros`. The account is identified by its id (no email or name), with `organization_id` as an event property.
   Page views on every router navigation. `user_logged_in` / `user_signed_up` (account made in the last 15 minutes) the
   first time a browser sees an account signed in, which covers email, passkey, guest and social sign-in. A fixed
   allow-list of successful mutations sends feature events (`resume_created`, `cover_letter_created`,
   `job_application_added`, `ats_review_run`, ...); frequent writes such as resume saves are left out.
4. Privacy: no autocapture, no session recording, no surveys, no external scripts (the page CSP allows only own
   scripts), text and attributes masked. Nothing is sent during a platform-admin support session.

## Out of scope

Mobile app (analytics is not a user-facing feature, so parity does not apply; a follow-up can add `posthog-react-native`),
server-side events, PostHog groups (a paid add-on), cookie banner wording in the Privacy page.

## Acceptance

- With `POSTHOG_KEY` unset nothing loads or is sent.
- With it set, PostHog's Activity shows `$pageview`, `user_logged_in` and feature events with `app = careeros`.
- Unit tests in `apps/web/src/features/analytics/posthog.test.ts`; typecheck, lint and branding gate green.
