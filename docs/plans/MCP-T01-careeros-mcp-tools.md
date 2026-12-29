# MCP-T01: CareerOS tools on the MCP server

**Status:** Draft, built at Stephen's request on 2026-12-29 (draft PR). Needs Stephen's approval before merge.

## Finding

CareerOS already serves an MCP server at `/mcp`, inherited from upstream (`packages/mcp`, `apps/server/src/mcp`). P1-T02
and P2-T03 made it organization-scoped: the request host and the credential decide the organization, every call runs in
`withOrgContext` under RLS, and a key from another organization is refused (P1-Q03 fuzzed its 106 tools, no leaks). It
covers resumes, cover letters, applications, documents, the assistant and Career data. It did not expose anything CareerOS
built after Phase 1: job discovery, email templates, the organization view and the Org Admin console.

## Change

1. `packages/mcp/src/careeros-tools.ts` lists the CareerOS procedures and their behaviour annotations. `parity.ts` spreads
   them into its allowlist, so each becomes an `api_*` tool that calls the same oRPC procedure with the same permission
   check (`api:read|write|delete`), organization context and role checks as the app.
   - Members: `discovery.*` (needs the `job_discovery` plan feature), `emailTemplates.list|create|update|archive|render`,
     `organization.entitlements|myCohort`.
   - Owners and admins (the procedures refuse others): `emailTemplates.orgCreate|orgUpdate|orgArchive`,
     `orgAdmin.cohorts.*`, `orgAdmin.members.list|setCohort`, `orgAdmin.invitations.dryRun`,
     `orgAdmin.analytics.summary|members`, `organization.audit`, `aiUsage.summary`.
2. `orgAdmin.invitations.confirm` is a browser hand-off (it emails people and uses seats).
3. Left out: `billing`, `admin`, `impersonation`, `announcements`, `branding`, `settings`, `customDomain`,
   `organizationDomain`, `organizationHost`, `clipper`, `applicationProfile`, and the two Org Admin CSV exports.
4. The server instructions name the CareerOS tools and say how they are scoped.
5. `mcpSyntheticPath` in `@careeros/testing` maps the new tools to their id kinds, so the cross-org fuzz covers them.
6. New guide `docs/guides/connecting-careeros-to-claude.mdx`.

## Tests

- `packages/mcp/src/careeros-tools.test.ts`: every CareerOS tool is listed and on the server card; each entry is the real
  procedure; the excluded routers have no tools; the invitation hand-off calls no API; the CSV dry run receives a file;
  a call is forwarded; a read-only key is refused a write before the procedure runs; a FORBIDDEN answer carries no data.
- `packages/mcp/src/tool-annotations.test.ts` (existing) checks the 32 new rows in `fixtures/tool-annotations.md`.
- `tests/e2e/specs/cross-org-id-fuzz.spec.ts` (existing) calls every id-taking tool as Organization B with A's ids.

## Not in this task

Deploying, a coach role (PRODUCT.md v1.1), and listing the server in a public MCP registry (`server.json` still names the
upstream server and is not used by CareerOS).
