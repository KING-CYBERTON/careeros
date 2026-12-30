// CAREEROS (P6-T03): product analytics with PostHog. One PostHog project can hold several apps, so every event carries
// app=careeros. Analytics stays off until the server sends a project key (POSTHOG_KEY), and nothing typed into a
// resume, cover letter or application is sent: no autocapture, no session recording, no text.
import type { PostHog } from "posthog-js";

export const APP_NAME = "careeros";

export type AnalyticsSettings = { posthogKey: string; posthogHost: string };

/** The part of the session that analytics reads. */
export type AnalyticsUser = {
	id: string;
	createdAt?: Date | string | null | undefined;
	isAnonymous?: boolean | null | undefined;
	organizationId?: string | null | undefined;
	/** True while a platform admin is in a support session as this user; nothing is sent then. */
	impersonated?: boolean;
};

/** A new account is one made this recently when the browser first sees it signed in. */
const NEW_ACCOUNT_MS = 15 * 60_000;

/**
 * Successful mutations worth an event, by oRPC procedure path. Saving a resume and other frequent writes stay out, so
 * the event count tracks real use. Only the event name and the app are sent, never the mutation's input or result.
 */
export const TRACKED_MUTATIONS: Record<string, string> = {
	"resume.create": "resume_created",
	"resume.import": "resume_imported",
	"resume.duplicate": "resume_duplicated",
	"coverLetters.create": "cover_letter_created",
	"coverLetters.draft": "cover_letter_drafted",
	"coverLetters.export": "cover_letter_exported",
	"applications.create": "job_application_added",
	"applications.import": "job_applications_imported",
	"applications.addInterview": "interview_added",
	"ai.atsReview": "ats_review_run",
	"ai.improve": "ai_improve_used",
	"discovery.runNow": "job_discovery_run",
};

type Client = Pick<PostHog, "init" | "register" | "identify" | "capture" | "reset" | "get_distinct_id">;

let client: Client | null = null;
let currentUserId: string | null = null;
let paused = false;
let lastPageView: string | null = null;

/** Starts PostHog once. Later calls do nothing, and so does a missing key. */
export async function startAnalytics(
	settings: AnalyticsSettings | undefined,
	load: () => Promise<Client> = async () => (await import("posthog-js")).default,
) {
	if (client || !settings?.posthogKey) return;
	const posthog = await load();
	posthog.init(settings.posthogKey, {
		api_host: settings.posthogHost,
		// The router sends page views, so single-page navigations count too.
		capture_pageview: false,
		capture_pageleave: true,
		autocapture: false,
		disable_session_recording: true,
		disable_surveys: true,
		// The page's script policy allows only this site's own scripts, so PostHog loads nothing from outside.
		disable_external_dependency_loading: true,
		mask_all_text: true,
		mask_all_element_attributes: true,
		person_profiles: "identified_only",
	});
	posthog.register({ app: APP_NAME });
	client = posthog;
}

/**
 * Links events to the signed-in account (by id only) or, after sign-out, starts a fresh anonymous visitor. A browser
 * that wasn't already this account counts a sign-in, or a sign-up when the account is new; that covers email,
 * passkey, guest and social sign-in alike, since the session is what every route sees.
 */
export function syncAnalyticsUser(user: AnalyticsUser | null, now: number = Date.now()) {
	if (!client) return;
	paused = Boolean(user?.impersonated);
	if (paused) return;

	if (!user) {
		if (currentUserId) {
			client.reset();
			client.register({ app: APP_NAME });
		}
		currentUserId = null;
		return;
	}

	if (user.id === currentUserId) return;
	const alreadyThisUser = client.get_distinct_id() === user.id;
	currentUserId = user.id;

	client.identify(user.id, { app: APP_NAME, guest: Boolean(user.isAnonymous) });
	client.register({ app: APP_NAME, organization_id: user.organizationId ?? null });
	if (alreadyThisUser) return;

	const created = user.createdAt ? new Date(user.createdAt).getTime() : Number.NaN;
	const isNew = Number.isFinite(created) && now - created < NEW_ACCOUNT_MS;
	client.capture(isNew ? "user_signed_up" : "user_logged_in", { guest: Boolean(user.isAnonymous) });
}

export function trackPageView(href: string) {
	if (!client || paused || href === lastPageView) return;
	lastPageView = href;
	client.capture("$pageview", { $current_url: href });
}

/** Sends the event for a tracked mutation, given its TanStack mutation key ([path, options] from oRPC). */
export function trackMutation(mutationKey: readonly unknown[] | undefined) {
	if (!client || paused || !mutationKey) return;
	const [path] = mutationKey;
	if (!Array.isArray(path)) return;
	const event = TRACKED_MUTATIONS[path.join(".")];
	if (event) client.capture(event);
}

/** Test hook: forget the started client and user. */
export function resetAnalyticsForTests() {
	client = null;
	currentUserId = null;
	paused = false;
	lastPageView = null;
}
