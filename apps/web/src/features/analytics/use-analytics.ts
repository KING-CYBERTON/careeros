// CAREEROS (P6-T03): wires PostHog to the router: starts it from the server flags, keeps the account in step with the
// session and sends a page view after each navigation.
import type { AuthSession } from "@reactive-resume/auth/types";
import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { type AnalyticsSettings, startAnalytics, syncAnalyticsUser, trackPageView } from "./posthog";

function toAnalyticsUser(session: AuthSession | null) {
	if (!session) return null;
	const user = session.user as AuthSession["user"] & { isAnonymous?: boolean | null };
	const record = session.session as AuthSession["session"] & {
		activeOrganizationId?: string | null;
		impersonatedBy?: string | null;
	};
	return {
		id: user.id,
		createdAt: user.createdAt,
		isAnonymous: user.isAnonymous,
		organizationId: record.activeOrganizationId,
		impersonated: Boolean(record.impersonatedBy),
	};
}

export function useAnalytics(settings: AnalyticsSettings | undefined, session: AuthSession | null) {
	const router = useRouter();
	const user = toAnalyticsUser(session);
	const userKey = user ? `${user.id}:${user.organizationId ?? ""}:${user.impersonated}` : "";

	useEffect(() => {
		let cancelled = false;
		void startAnalytics(settings).then(() => {
			if (cancelled) return;
			syncAnalyticsUser(user);
			trackPageView(window.location.href);
		});
		return () => {
			cancelled = true;
		};
		// oxlint-disable-next-line react/exhaustive-deps -- starts once per key; the effect below follows the session
	}, [settings?.posthogKey, settings?.posthogHost]);

	useEffect(() => {
		syncAnalyticsUser(user);
		// oxlint-disable-next-line react/exhaustive-deps -- userKey changes exactly when the fields sent change
	}, [userKey]);

	useEffect(
		() =>
			router.subscribe("onResolved", ({ hrefChanged }) => {
				if (hrefChanged) trackPageView(window.location.href);
			}),
		[router],
	);
}
