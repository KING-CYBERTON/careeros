import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { resetAnalyticsForTests, startAnalytics, syncAnalyticsUser, trackMutation, trackPageView } from "./posthog";

function fakeClient(distinctId = "anon-1") {
	let id = distinctId;
	return {
		init: vi.fn(),
		register: vi.fn(),
		identify: vi.fn((next: string) => {
			id = next;
		}),
		capture: vi.fn(),
		reset: vi.fn(() => {
			id = "anon-2";
		}),
		get_distinct_id: vi.fn(() => id),
	};
}

const settings = { posthogKey: "phc_test", posthogHost: "https://eu.i.posthog.com" };
const now = Date.parse("2026-12-30T10:00:00Z");

async function started(distinctId?: string) {
	const client = fakeClient(distinctId);
	// oxlint-disable-next-line typescript/no-explicit-any -- a partial fake of the PostHog client
	await startAnalytics(settings, async () => client as any);
	return client;
}

afterEach(() => resetAnalyticsForTests());

describe("startAnalytics", () => {
	it("stays off without a key", async () => {
		const client = fakeClient();
		// oxlint-disable-next-line typescript/no-explicit-any -- a partial fake of the PostHog client
		await startAnalytics(undefined, async () => client as any);
		trackPageView("https://app.test/dashboard");
		expect(client.init).not.toHaveBeenCalled();
		expect(client.capture).not.toHaveBeenCalled();
	});

	it("starts with recording and autocapture off and tags every event with the app", async () => {
		const client = await started();
		expect(client.init).toHaveBeenCalledWith(
			"phc_test",
			expect.objectContaining({
				api_host: "https://eu.i.posthog.com",
				autocapture: false,
				disable_session_recording: true,
				capture_pageview: false,
			}),
		);
		expect(client.register).toHaveBeenCalledWith({ app: "careeros" });
	});
});

describe("syncAnalyticsUser", () => {
	it("counts a sign-in for an older account and identifies it by id", async () => {
		const client = await started();
		syncAnalyticsUser({ id: "u1", createdAt: "2026-01-01T00:00:00Z", organizationId: "org1" }, now);
		expect(client.identify).toHaveBeenCalledWith("u1", { app: "careeros", guest: false });
		expect(client.register).toHaveBeenCalledWith({ app: "careeros", organization_id: "org1" });
		expect(client.capture).toHaveBeenCalledWith("user_logged_in", { guest: false });
	});

	it("counts a sign-up for an account made minutes ago", async () => {
		const client = await started();
		syncAnalyticsUser({ id: "u1", createdAt: new Date(now - 60_000) }, now);
		expect(client.capture).toHaveBeenCalledWith("user_signed_up", { guest: false });
	});

	it("counts nothing when the browser was already this account", async () => {
		const client = await started("u1");
		syncAnalyticsUser({ id: "u1", createdAt: "2026-01-01T00:00:00Z" }, now);
		expect(client.identify).toHaveBeenCalled();
		expect(client.capture).not.toHaveBeenCalled();
	});

	it("starts a fresh visitor after sign-out", async () => {
		const client = await started();
		syncAnalyticsUser({ id: "u1" }, now);
		syncAnalyticsUser(null, now);
		expect(client.reset).toHaveBeenCalledOnce();
		expect(client.register).toHaveBeenLastCalledWith({ app: "careeros" });
	});

	it("sends nothing during a support session", async () => {
		const client = await started();
		syncAnalyticsUser({ id: "u1", impersonated: true }, now);
		trackPageView("https://app.test/dashboard");
		trackMutation([["resume", "create"], { type: "mutation" }]);
		expect(client.identify).not.toHaveBeenCalled();
		expect(client.capture).not.toHaveBeenCalled();
	});
});

describe("events", () => {
	it("sends one page view per address", async () => {
		const client = await started();
		trackPageView("https://app.test/dashboard");
		trackPageView("https://app.test/dashboard");
		expect(client.capture).toHaveBeenCalledOnce();
		expect(client.capture).toHaveBeenCalledWith("$pageview", { $current_url: "https://app.test/dashboard" });
	});

	it("names tracked mutations and ignores the rest", async () => {
		const client = await started();
		trackMutation([["resume", "create"], { type: "mutation" }]);
		trackMutation([["resume", "update"], { type: "mutation" }]);
		trackMutation(undefined);
		expect(client.capture).toHaveBeenCalledOnce();
		expect(client.capture).toHaveBeenCalledWith("resume_created");
	});
});
