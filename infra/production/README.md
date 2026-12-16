# Production environment runbook (P6-C01)

Production runs a released CareerOS version on its own server, separate from staging: its own database, storage, Redis, secrets, tunnel and GitHub runner. Nothing is shared with staging. A release reaches production only from a `v*` tag on `main`, deployed by a person from GitHub Actions, with migrations before traffic and an automatic rollback when a check fails.

How it fits together:

```
develop -> PR to main -> merge -> tag vX.Y.Z on main -> careeros-image (GHCR: ghcr.io/<repo>:X.Y.Z)
                                                              |
                     Actions -> careeros-deploy-production -> Run workflow (action=deploy, tag=vX.Y.Z)
                                                              |  (job runs on the runner on the production server)
                                                              v
          visitors -> Cloudflare (HTTPS) -> tunnel -> cloudflared container -> app container (port 3000, internal only)
```

In this document `itscareeros.com` is the platform host and `{slug}.itscareeros.com` the organization hosts. The real values live in the GitHub `production` environment variables (`PRODUCTION_HOST`, `PRODUCTION_URL`) and the server `.env`; they are not written into any workflow or compose file.

Never paste secrets (tunnel token, `.env` contents, GitHub tokens, Paystack or Plunk keys) into chat, issues, pull requests or git.

This first version covers manual deploys and rollbacks. Still to come in a follow-up PR: the deploy that starts by itself on a new tag (after a required reviewer is set on the `production` environment), and the full smoke test with a dedicated smoke account. Custom domains are set up by hand with the staging script, see "Turning on AI, email, payments and custom domains" below.

## One-time setup

Steps 1 to 5 are done on the current server (2026-11-16). They are kept here so the server can be rebuilt.

### 1. Server, `deploy` user and Docker

Ubuntu 24.04 LTS, updated, with a swap file. Docker Engine with the Compose plugin. A user `deploy` with no password and no sudo, in the `docker` group. The stack folder:

```sh
sudo install -d -o deploy -g deploy -m 0750 /opt/careeros/production
```

Firewall: `ufw` denies all incoming traffic except `22/tcp`. Do not open 80 or 443; traffic comes in through the tunnel.

### 2. Self-hosted runner

Registered from **Settings -> Actions -> Runners -> New self-hosted runner** as user `deploy`, with the name `careeros-production` and the extra label `production` (labels: `self-hosted`, `Linux`, `X64`, `production`), installed as a service with `sudo ./svc.sh install deploy`. The deploy workflow runs only on `[self-hosted, production]`; the staging runner has the `staging` label and never picks up a production job.

### 3. Cloudflare Tunnel

A tunnel for production only (not the staging tunnel), with its token in `.env` as `TUNNEL_TOKEN`. Public hostnames, all pointing at service **HTTP** `app:3000`:

- `itscareeros.com` (the platform and the marketing home page)
- `www.itscareeros.com` (redirected to the apex, see "Domains" below)
- `*.itscareeros.com` (organization hosts; a wildcard CNAME to the tunnel)

Turn on **SSL/TLS -> Edge Certificates -> Always Use HTTPS** for the zone. Universal SSL covers the apex and first-level subdomains, which is why organization hosts are `{slug}.itscareeros.com` and never two levels deep.

### 4. Server `.env`

`/opt/careeros/production/.env`, owned by `deploy`, `chmod 600`, made from [`.env.production.example`](.env.production.example) with fresh values (never a staging value). The workflow copies the template next to it on every deploy but **never writes `.env`**. Points to check:

- `APP_URL` is `https://itscareeros.com`, `ORG_HOST_PATTERN` is `{slug}.itscareeros.com`.
- `DATABASE_URL` uses `careeros_app`, `DATABASE_MIGRATION_URL` uses `careeros_owner` (see "Database" below).
- `STRICT_SCHEMA_CHECK="true"`.
- Paystack live keys only (`sk_live_`, `pk_live_`), or `BILLING_PROVIDER="none"` until the live account is ready.
- None of `PAYSTACK_ALLOW_TEST_KEY`, `FLAG_ALLOW_UNSAFE_*`, `FLAG_ALLOW_FAKE_BILLING` or `FLAG_DISABLE_API_RATE_LIMIT` is true.

`preflight.sh` checks the last three points before every deploy and refuses to start if one fails. Run it by hand after editing `.env`:

```sh
cd /opt/careeros/production && ./preflight.sh
```

It prints only setting names, never values. Before the first deploy the script is not on the server yet; copy it from the repository or let the first run copy it (the run checks `.env` before it changes anything).

### 5. GitHub `production` environment

**Settings -> Environments -> production**, with these variables:

| Variable                    | Value                                                                                    |
| --------------------------- | ---------------------------------------------------------------------------------------- |
| `PRODUCTION_HOST`           | `itscareeros.com`                                                                        |
| `PRODUCTION_URL`            | `https://itscareeros.com`                                                                |
| `PRODUCTION_ORG_SMOKE_HOST` | optional: an organization host to check after deploy, for example `demo.itscareeros.com` |

No secrets are needed: the workflow pulls the image from GHCR with its own short-lived `GITHUB_TOKEN` (the repository is private, so a login is required and the workflow does it). Add Stephen as a **required reviewer** before the automatic deploy on tag is switched on in the follow-up PR.

### 6. First deploy

1. Make the release (see "Releasing" below): merge `develop` into `main` through a PR, then tag the merge commit on `main`, for example `v0.9.0-rc.1`, and push the tag. Wait for the `careeros-image` run for that tag to finish green.
2. In GitHub open **Actions -> careeros-deploy-production -> Run workflow**. Choose `action` = `deploy` and enter `tag` = `v0.9.0-rc.1`.
3. The first start creates the volumes and pulls the image; it can take several minutes. When the run is green, `https://itscareeros.com/api/health` reports `"status":"healthy"` and the tag's commit in `revision`.

## Releasing

Every production release follows the same path:

1. Opus opens a PR from `develop` to `main` for the candidate commit. CI must pass.
2. After the merge, set an annotated tag on that `main` commit and push it:

   ```sh
   git fetch origin main
   git tag -a v1.0.0 -m "CareerOS 1.0.0" origin/main
   git push origin v1.0.0
   ```

   Pre-release tags (`v1.0.0-rc.1`) are tried on staging first.

3. The tag push runs `careeros-image`, which publishes `ghcr.io/king-cyberton/careeros:1.0.0` and `:sha-<commit>`.
4. Run **careeros-deploy-production** with `action` = `deploy` and `tag` = `v1.0.0`.

The workflow refuses a tag whose commit is not on `main`.

### What the deploy run does

1. Checks the inputs and that `/opt/careeros/production/.env` exists.
2. Checks out the tag and refuses it if its commit is not on `main`.
3. Copies `compose.production.yml`, `bootstrap-roles.sql`, the `.env` template and the scripts into `/opt/careeros/production` (never `.env`).
4. Runs `preflight.sh`. If it refuses, nothing has changed and nothing is rolled back.
5. Runs `deploy.sh X.Y.Z`: GHCR login, pull, `docker compose up -d`. `db_bootstrap` sets the database roles, then the app runs migrations at startup before it serves traffic; the script waits up to 5 minutes for the app to be healthy.
6. Checks that `/api/health` on `PRODUCTION_URL` reports the tag's commit, optionally the same on `PRODUCTION_ORG_SMOKE_HOST`, then that `/`, `/auth/login`, `/robots.txt` and `/sitemap.xml` load.
7. Runs `mark-good.sh X.Y.Z`, which records the version as verified.

If step 5 or 6 fails, the run redeploys the last verified version (`rollback.sh --last-good`) and is marked failed. On the very first deploy there is nothing to go back to, so a failure leaves the stack as it is.

## Everyday use

On the server, as `deploy`:

```sh
cd /opt/careeros/production
docker compose -p careeros_production -f compose.production.yml ps
docker compose -p careeros_production -f compose.production.yml logs --tail 100 app
docker compose -p careeros_production -f compose.production.yml logs --tail 100 cloudflared
cat .current_tag .previous_tag
```

`ps` must show no published host ports.

Slow first pull: pre-pull once as `deploy` with `docker login ghcr.io` (a personal token with `read:packages`) and `docker pull ghcr.io/king-cyberton/careeros:X.Y.Z`, log out, then run the workflow.

Runner trouble: `sudo ./svc.sh status` inside `/home/deploy/actions-runner`, and check that `careeros-production` is **Idle** in the repository's runner settings.

## Rollback

- Automatic: a failed deploy, health check or page check redeploys the last verified version.
- From GitHub: run **careeros-deploy-production** with `action` = `rollback` (the tag box is ignored). It redeploys the version in `.previous_tag` and records it as current.
- On the server (target: under 3 minutes): `cd /opt/careeros/production && ./rollback.sh`.

The scripts are the same as staging: `deploy.sh <version>` deploys and waits for health; `mark-good.sh <version>` records a verified version (`.current_tag`, the older one moves to `.previous_tag`); `rollback.sh` redeploys `.previous_tag`, or `.current_tag` with `--last-good`. Released images already on the server are reused, so a rollback needs no registry login. If you run `deploy.sh` by hand, run `./mark-good.sh <version>` once you have checked it.

### Migrations and rollback

A rollback puts back the old app image; it does not undo schema changes. So from now on every release follows one rule: **a migration must not break the previous release's code.** Add first (new columns nullable or with defaults, new tables), and remove or rename only in a later release, once no running version uses the old shape (expand, then contract). Then `rollback.sh` is always safe.

A release that cannot meet the rule says so in its PR. For that release the rollback is a database restore from backup (P6-C02), not `rollback.sh`.

## Database

The same role split as staging (P1-C01): migrations as `careeros_owner` (`DATABASE_MIGRATION_URL`), serving as `careeros_app` (`DATABASE_URL`, no superuser, no `BYPASSRLS`). The one-shot `db_bootstrap` service runs `bootstrap-roles.sql` on every deploy before the app starts, so the roles are always correct. The server refuses to start in production if `DATABASE_URL` points at a role that owns tables or can bypass row-level security. Check:

```sh
docker compose -p careeros_production -f compose.production.yml exec postgres psql -U postgres -c "select rolname, rolsuper, rolbypassrls from pg_roles where rolname like 'careeros_%'"
```

Backups, a restore drill and alerts are P6-C02.

## Storage

SeaweedFS runs in the stack, as on staging, on the server's 96 GB disk.

### Moving storage to an external bucket

When the disk gets tight, switch to an S3-compatible bucket at another provider without a code change:

1. Create the bucket and an access key limited to it.
2. Copy the existing objects across (for example with `aws s3 sync` from `http://seaweedfs:8333` to the new endpoint, run in a container on the stack's storage network).
3. In `.env` set `STORAGE_BACKEND="s3"`, `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, and `S3_FORCE_PATH_STYLE` as the provider requires.
4. Redeploy the current version. SeaweedFS can be removed from the compose file in a later release.

## Domains

- `itscareeros.com` serves the platform and the marketing home page.
- `www.itscareeros.com` redirects to the apex: in Cloudflare, **Rules -> Redirect Rules**, a rule for hostname `www.itscareeros.com` with a 301 to `https://itscareeros.com${path}` keeping the query string.
- Organization hosts `{slug}.itscareeros.com` reach the app through the wildcard hostname on the tunnel.
- Custom domains use Cloudflare for SaaS on the `itscareeros.com` zone; until `CF_SAAS_*` are set the feature stays off. Setup: "Turning on AI, email, payments and custom domains" below.

## Turning on AI, email, payments and custom domains

Each feature stays off while its settings are empty, and the server refuses to start when a feature is switched on with a setting missing. Edit `/opt/careeros/production/.env` on the server only; never paste a value into chat, an issue or a pull request. Do the account steps first, put every value in `.env` in one edit, then restart once (see "Apply and check" below).

### 1. Platform AI (Claude)

Used by resume and cover letter writing, the assistant and the AI job review in discovery, for organizations whose plan has `platform_ai` (every seeded plan has it) when the member has no key of their own.

1. In the Claude Console create a key in its own workspace (for example `careeros-production`) and set a monthly spend limit on that workspace.
2. `.env`: `ANTHROPIC_API_KEY`. Keep `CAREEROS_AI_MODEL_GENERATION="claude-sonnet-5-5"` and `CAREEROS_AI_MODEL_FAST="claude-haiku-5-5"`; a model without a price in `@careeros/ai-metering` is not metered correctly.

### 2. Email (Plunk)

Every email depends on this: sign-up verification, password reset, invitations, branded and per-stage emails. Until it is set, emails are only written to the app log.

1. In Plunk use a project for production (not the staging one) and add the sending domain `itscareeros.com` (Settings, Domains). Create the records Plunk shows in Cloudflare DNS: the 3 DKIM `CNAME` records **DNS only (grey cloud)**, the SPF `TXT` (merge it into an existing SPF record, there must be only one) and the feedback `MX`. Add DMARC too: `TXT` on `_dmarc` with `v=DMARC1; p=none; rua=mailto:<a mailbox you read>`, and move to `p=quarantine` after a few clean weeks. Wait until Plunk shows the domain as verified.
2. Plunk, Settings, API Keys: copy the secret key (starts with `sk_`).
3. On the server: `openssl rand -hex 32` for the webhook secret.
4. `.env`: `EMAIL_PROVIDER="plunk"`, `PLUNK_SECRET_KEY`, `EMAIL_FROM_ADDRESS` (for example `no-reply@itscareeros.com`, on the verified domain), `PLUNK_WEBHOOK_SECRET`. Keep `PLUNK_API_URL` at its default.
5. In Plunk create a workflow triggered by `email.bounce` and `email.complaint` with a Webhook step to `https://itscareeros.com/api/email/webhook/plunk` and the header `x-careeros-webhook-secret: <the secret from step 3>`.

### 3. Payments (Paystack, live)

1. The Paystack business must be activated for live payments (compliance approved), with card and M-Pesa (mobile money) enabled as channels.
2. Paystack dashboard, **Settings -> API Keys & Webhooks**, live mode: copy the live secret key (`sk_live_`) and public key (`pk_live_`). Set **Live Webhook URL** to `https://itscareeros.com/api/billing/webhook/paystack`. The callback URL is built by the server per payment, so the dashboard callback can stay empty. The webhook is verified with the secret key; there is no separate webhook secret.
3. `.env`: `BILLING_PROVIDER="paystack"`, `PAYSTACK_SECRET_KEY`, `PAYSTACK_PUBLIC_KEY`. Remove `BILLING_FAKE_SECRET` and never set `PAYSTACK_ALLOW_TEST_KEY`; `preflight.sh` refuses test keys.
4. Prices come from the `plan` table (decision D2) and Paystack plans are created by the app on first checkout, so nothing else is set up in Paystack.

### 4. Organization custom domains (Cloudflare for SaaS)

Organization hosts (`{slug}.itscareeros.com`) already work through the wildcard. Custom domains need three things: Cloudflare for SaaS on the zone, a fallback origin, and a tunnel rule that lets unknown host names through to the app.

1. Cloudflare, zone `itscareeros.com`: **SSL/TLS -> Custom Hostnames**, enable Cloudflare for SaaS (the zone needs a payment method on file; the first 100 custom hostnames are included).
2. Pick the CNAME target customers will point at. It must **not** match `ORG_HOST_PATTERN`, so with `{slug}.itscareeros.com` any one-label name is out; use a two-label name such as `origin.saas.itscareeros.com`.
3. Create two API tokens (**My Profile -> API Tokens**), each with exactly these permissions:
   - `CF_SAAS_API_TOKEN`: zone `itscareeros.com`, **SSL and Certificates: Edit**. Goes in the server `.env`; the app uses it.
   - A one-time infra token: account **Cloudflare Tunnel: Edit**, zone `itscareeros.com` **DNS: Edit**. Used only in step 5, then deleted.
4. `.env`: `CF_SAAS_API_TOKEN`, `CF_ZONE_ID` (zone Overview page, 32 characters), `CF_SAAS_CNAME_TARGET` (the name from step 2).
5. Run `infra/staging/cloudflare.mjs` once with the production values; it is self-contained (Node built-ins only) and a dry run unless `--apply` is given. On the server, put the settings in a temporary file `/root/cf-prod.env` (`chmod 600`):

   ```sh
   CF_STAGING_INFRA_TOKEN=<the one-time infra token>
   CF_SAAS_API_TOKEN=<same as .env>
   CF_ACCOUNT_ID=<account id>
   CF_ZONE_ID=<zone id>
   CF_TUNNEL_ID=<the production tunnel id, Zero Trust -> Networks -> Tunnels>
   STAGING_HOST=itscareeros.com
   ORG_HOST_PATTERN={slug}.itscareeros.com
   CF_SAAS_CNAME_TARGET=origin.saas.itscareeros.com
   ```

   Then, from a checkout of the release tag (the `STAGING_*` names are the script's; the values are production's):

   ```sh
   run() { docker run --rm --env-file /root/cf-prod.env -v "$PWD/infra/staging:/s:ro" node:24-alpine node /s/cloudflare.mjs "$@"; }
   run tunnel-ingress            # read the plan
   run tunnel-ingress --apply    # itscareeros.com -> app:3000, then a catch-all -> app:3000
   run fallback-origin           # read the plan
   run fallback-origin --apply   # proxied CNAME for the target, then sets it as the fallback origin
   run status                    # the fallback origin should become active
   shred -u /root/cf-prod.env
   ```

   `tunnel-ingress` replaces the tunnel's public hostnames with the platform host plus a catch-all. The catch-all covers `www` and the organization hosts as well, and the `www` redirect rule runs at the Cloudflare edge before the tunnel. After this, do not edit the tunnel's public hostnames in the dashboard. Delete the infra token in Cloudflare when done.

### Apply and check

As `deploy` (or fix ownership afterwards with `chown deploy:deploy .env && chmod 600 .env`):

```sh
cd /opt/careeros/production
./preflight.sh
./deploy.sh "$(cat .current_tag)"      # same version, recreates the containers with the new .env
docker compose -p careeros_production -f compose.production.yml logs --tail 100 app
```

Do not run `mark-good.sh` for a restart of the same version; it would overwrite `.previous_tag`. If the app does not become healthy, the log names the missing or wrong setting; fix `.env` and run `deploy.sh` again.

Then check each feature:

- **Email:** sign in to `/admin` as a platform admin, Email, Send test email: expect `Queued` and the message in your inbox. Then request a password reset for a test account.
- **AI:** in an organization on a plan with platform AI, as a member without their own key, run an AI rewrite on a resume. The call should work and appear in the admin AI usage.
- **Payments:** subscribe a test organization to the smallest paid option, pay with M-Pesa or card, and check that the organization's plan changes. In Paystack, **Logs** (or the transaction's webhook section) shows the webhook answered 200. Refund the payment from the Paystack dashboard afterwards.
- **Custom domains:** add a domain you control to a test organization (organization settings, Domains), create the TXT and CNAME records it lists, and wait for the status to become active (a few minutes). Open the domain: it serves the organization's brand.

## Rotating secrets

Rotate a secret at once if it was ever pasted outside the server. Generate each new value on the server with `openssl rand -hex 32`, keep a copy of the old file until the restart is verified (`cp -p .env .env.before-rotation`, then `shred -u` it), and restart once with the steps in "Apply and check". Some secrets protect stored data, so read the effect before rotating:

| Setting                                            | How                                                                                                                                                                                                                               | Effect                                                                                                                                                                                                                    |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TUNNEL_TOKEN`                                     | Zero Trust -> Networks -> Tunnels -> the production tunnel: refresh (rotate) its token, then put the new token in `.env`. Rotating keeps the tunnel id, its routes and DNS.                                                       | The old token stops working; the site is down from the rotation until the restart.                                                                                                                                        |
| `POSTGRES_PASSWORD`                                | Change it in the database **first**: `docker compose -p careeros_production -f compose.production.yml exec postgres psql -U postgres -c '\password postgres'` (prompts, nothing in shell history). Then the same value in `.env`. | None for users. Changing only `.env` breaks `db_bootstrap`: the variable is read only when the volume is first created.                                                                                                   |
| `CAREEROS_OWNER_PASSWORD`, `CAREEROS_APP_PASSWORD` | New values in `.env`, and the same values inside `DATABASE_MIGRATION_URL` and `DATABASE_URL`. `db_bootstrap` applies them on the restart.                                                                                         | None for users.                                                                                                                                                                                                           |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`         | New values in `.env`; SeaweedFS and the app both read them on the restart.                                                                                                                                                        | None; stored files stay.                                                                                                                                                                                                  |
| `AUTH_SECRET`                                      | New value in `.env`.                                                                                                                                                                                                              | Everyone is signed out, and open verification, reset and invitation links stop working. Two-factor secrets are encrypted with it, so every user with two-factor on must turn it off and on again (an admin can reset it). |
| `ENCRYPTION_SECRET`                                | New value in `.env`.                                                                                                                                                                                                              | Saved personal AI provider keys and web-access keys can no longer be decrypted; their owners must enter them again. Platform AI is not affected.                                                                          |

To see what an `AUTH_SECRET` or `ENCRYPTION_SECRET` rotation will touch:

```sh
docker compose -p careeros_production -f compose.production.yml exec postgres psql -U postgres -c \
  'select (select count(*) from "user") as users, (select count(*) from two_factor) as two_factor, (select count(*) from ai_providers) as ai_keys, (select count(*) from web_access_credentials) as web_keys'
```

Rotate the Cloudflare, Plunk and Paystack keys in their own dashboards if one of them leaks: create the new key, update `.env`, restart, then revoke the old key.

## Security notes

- No container publishes host ports; only `cloudflared` makes outbound connections. The firewall allows only SSH in.
- The tunnel token and `.env` exist only on the server (`chmod 600`, owner `deploy`). If the token leaks, delete the tunnel in Zero Trust and create a new one.
- The registry token is the workflow's short-lived `GITHUB_TOKEN`, passed to `docker login` through stdin.
- `preflight.sh` stops a deploy with test keys or unsafe flags; it never prints values.
- The runner is registered to this repository only and runs as `deploy`, which has no sudo.
