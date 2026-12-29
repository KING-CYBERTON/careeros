// CAREEROS (MCP-T01): CareerOS's own features on the MCP server.
//
// The upstream server already exposes resumes, cover letters, applications, documents, the assistant and Career data.
// This file adds what CareerOS built on top: job discovery, email templates, the member's organization view, and the
// Org Admin console for owners and admins. parity.ts spreads these lists into its own allowlist, so every tool runs
// through the same oRPC procedure, permission check and organization context as the web app.
//
// Scoping is the procedures' own: each one runs in the organization the MCP request resolved (the host and the
// credential, apps/server/src/mcp/handler.ts) under row-level security, and the Org Admin, audit and AI usage
// procedures answer FORBIDDEN to anyone but an owner or admin. Nothing here widens what a caller can reach.
//
// Left out on purpose, so they stay in the browser:
// - billing (payments), and the Super Admin, impersonation and announcement procedures (platform staff only);
// - branding, organization settings and custom domains (live configuration and DNS);
// - the Job Clipper's sign-in procedures and the organization-host join page (browser sign-in flows);
// - the private application profile (upstream keeps it out of model results, see auth.exportData in parity.ts);
// - the Org Admin CSV exports (the analytics tools return the same rows without writing a file).
// Sending invitations is a browser hand-off: it emails real people, so the owner confirms it in the app.
import type { BehaviorAnnotations } from "./annotations";
import type { AnyProcedure } from "@orpc/server";
import z from "zod";
import router from "@reactive-resume/api/routers";
import {
	READ_IDEMPOTENT,
	WRITE_DESTRUCTIVE,
	WRITE_EXTERNAL,
	WRITE_IDEMPOTENT,
	WRITE_NON_IDEMPOTENT,
} from "./annotations";

export const CAREEROS_PARITY_PROCEDURES: Record<string, [AnyProcedure, BehaviorAnnotations]> = {
	// Job discovery (P4-T01): the member's own automations and the jobs they found. Needs the job_discovery plan feature.
	"discovery.sources.list": [router.discovery.sources.list, READ_IDEMPOTENT],
	"discovery.sources.create": [router.discovery.sources.create, WRITE_NON_IDEMPOTENT],
	"discovery.sources.update": [router.discovery.sources.update, WRITE_DESTRUCTIVE],
	"discovery.sources.delete": [router.discovery.sources.delete, WRITE_DESTRUCTIVE],
	"discovery.runNow": [router.discovery.runNow, WRITE_EXTERNAL],
	"discovery.runs.list": [router.discovery.runs.list, READ_IDEMPOTENT],
	"discovery.jobs.list": [router.discovery.jobs.list, READ_IDEMPOTENT],
	"discovery.jobs.get": [router.discovery.jobs.get, READ_IDEMPOTENT],
	"discovery.jobs.accept": [router.discovery.jobs.accept, WRITE_IDEMPOTENT],
	"discovery.jobs.dismiss": [router.discovery.jobs.dismiss, WRITE_IDEMPOTENT],
	// Email templates per stage (P5-T04): the member's own, plus the organization's defaults for owners and admins.
	"emailTemplates.list": [router.emailTemplates.list, READ_IDEMPOTENT],
	"emailTemplates.create": [router.emailTemplates.create, WRITE_NON_IDEMPOTENT],
	"emailTemplates.update": [router.emailTemplates.update, WRITE_DESTRUCTIVE],
	"emailTemplates.archive": [router.emailTemplates.archive, WRITE_DESTRUCTIVE],
	"emailTemplates.render": [router.emailTemplates.render, READ_IDEMPOTENT],
	"emailTemplates.orgCreate": [router.emailTemplates.orgCreate, WRITE_NON_IDEMPOTENT],
	"emailTemplates.orgUpdate": [router.emailTemplates.orgUpdate, WRITE_DESTRUCTIVE],
	"emailTemplates.orgArchive": [router.emailTemplates.orgArchive, WRITE_DESTRUCTIVE],
	// The member's view of their organization (P3-T01, P3-T08).
	"organization.entitlements": [router.organization.entitlements, READ_IDEMPOTENT],
	"organization.myCohort": [router.organization.myCohort, READ_IDEMPOTENT],
	// Owners and admins only; everyone else gets FORBIDDEN from the procedure.
	"organization.audit": [router.organization.audit, READ_IDEMPOTENT],
	"aiUsage.summary": [router.aiUsage.summary, READ_IDEMPOTENT],
	"orgAdmin.cohorts.list": [router.orgAdmin.cohorts.list, READ_IDEMPOTENT],
	"orgAdmin.cohorts.create": [router.orgAdmin.cohorts.create, WRITE_NON_IDEMPOTENT],
	"orgAdmin.cohorts.update": [router.orgAdmin.cohorts.update, WRITE_DESTRUCTIVE],
	"orgAdmin.cohorts.archive": [router.orgAdmin.cohorts.archive, WRITE_DESTRUCTIVE],
	"orgAdmin.members.list": [router.orgAdmin.members.list, READ_IDEMPOTENT],
	"orgAdmin.members.setCohort": [router.orgAdmin.members.setCohort, WRITE_DESTRUCTIVE],
	"orgAdmin.invitations.dryRun": [router.orgAdmin.invitations.dryRun, READ_IDEMPOTENT],
	"orgAdmin.analytics.summary": [router.orgAdmin.analytics.summary, READ_IDEMPOTENT],
	"orgAdmin.analytics.members": [router.orgAdmin.analytics.members, READ_IDEMPOTENT],
};

type CareerOsHandoff = {
	title: string;
	description: string;
	inputSchema: z.ZodObject;
	url: (input: Record<string, string>) => string;
};

export const CAREEROS_HANDOFFS: Record<string, CareerOsHandoff> = {
	"orgAdmin.invitations.confirm": {
		title: "Send invitations in the app",
		description:
			"Sending invitations emails real people and uses seats, so the owner or admin confirms it in the browser. Check the CSV first with `api_org_admin_invitations_dry_run`, then open this link to upload and send it under Members & invites → Invite from a CSV file. No change is made by this tool.",
		inputSchema: z.object({}),
		url: () => "/dashboard/settings/members",
	},
};

/** Procedures CareerOS keeps off the MCP server, checked by careeros-tools.test.ts. */
export const CAREEROS_MCP_EXCLUDED_ROUTERS = [
	"admin",
	"announcements",
	"applicationProfile",
	"billing",
	"branding",
	"clipper",
	"customDomain",
	"impersonation",
	"organizationDomain",
	"organizationHost",
	"settings",
] as const;
