// CAREEROS (MCP-T01): the CareerOS tools on the MCP server.
import type { RouterClient } from "@orpc/server";
import type { RequestAuthentication } from "@reactive-resume/api/context";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ORPCError } from "@orpc/server";
import router from "@reactive-resume/api/routers";

const storage = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@reactive-resume/api/features/storage", () => ({
	getStorageService: () => ({ read: storage.read }),
}));

import type { MCP_ROUTER } from "./parity";
import { CAREEROS_HANDOFFS, CAREEROS_MCP_EXCLUDED_ROUTERS, CAREEROS_PARITY_PROCEDURES } from "./careeros-tools";
import { buildMcpServerCard } from "./mcp-server-card";
import { PARITY_TOOL_META, registerParityTools } from "./parity";

const calls = {
	discovery: { jobs: { list: vi.fn(), accept: vi.fn() } },
	emailTemplates: { render: vi.fn() },
	organization: { myCohort: vi.fn() },
	orgAdmin: {
		members: { list: vi.fn() },
		invitations: { dryRun: vi.fn(), confirm: vi.fn() },
	},
};

let client: Client | undefined;
let server: McpServer | undefined;

async function connect(permissions: string[] = ["read", "write", "delete"]) {
	server = new McpServer({ name: "careeros-test", version: "1.0.0" });
	registerParityTools(server, calls as unknown as RouterClient<typeof MCP_ROUTER>, new Headers(), {
		authentication: {
			user: {
				id: "member-1",
				name: "Member",
				email: "member@example.test",
				emailVerified: true,
				createdAt: new Date(0),
				updatedAt: new Date(0),
			},
			method: "bearer",
			permissions,
		} as RequestAuthentication,
		resHeaders: new Headers(),
		locale: "en-US" as const,
		trustedClient: "127.0.0.1",
	});
	client = new Client({ name: "careeros-client", version: "1.0.0" });
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	await server.connect(serverTransport);
	await client.connect(clientTransport);
	return client;
}

afterEach(async () => {
	vi.clearAllMocks();
	await client?.close();
	await server?.close();
	client = undefined;
	server = undefined;
});

const toolName = (path: string) =>
	`api_${path
		.replaceAll(".", "_")
		.replace(/([a-z])([A-Z])/g, "$1_$2")
		.toLowerCase()}`;

describe("CareerOS MCP tools", () => {
	it("lists every CareerOS tool and its browser hand-off, in tools/list and on the server card", async () => {
		const mcp = await connect();
		const { tools } = await mcp.listTools();
		const listed = new Set(tools.map((tool) => tool.name));
		const card = new Set(buildMcpServerCard("1.0.0").tools.map((tool) => tool.name));
		for (const path of [...Object.keys(CAREEROS_PARITY_PROCEDURES), ...Object.keys(CAREEROS_HANDOFFS)]) {
			expect(listed.has(toolName(path)), path).toBe(true);
			expect(card.has(toolName(path)), path).toBe(true);
		}
	});

	it("points at real API procedures", () => {
		for (const [path, [procedure]] of Object.entries(CAREEROS_PARITY_PROCEDURES)) {
			let value: unknown = router;
			for (const part of path.split(".")) value = (value as Record<string, unknown>)[part];
			expect(value, path).toBe(procedure);
		}
	});

	it("keeps billing, platform staff, configuration and sign-in procedures off the server", () => {
		const names = Object.keys(PARITY_TOOL_META);
		for (const excluded of CAREEROS_MCP_EXCLUDED_ROUTERS) {
			expect(excluded in router, excluded).toBe(true);
			const prefix = toolName(excluded);
			expect(
				names.filter((name) => name === prefix || name.startsWith(`${prefix}_`)),
				excluded,
			).toEqual([]);
		}
		// The CSV exports write audit entries and duplicate the analytics tools.
		expect(names).not.toContain("api_org_admin_analytics_export_members");
		expect(names).not.toContain("api_org_admin_analytics_export_summary");
	});

	it("hands sending invitations to the browser without calling the API", async () => {
		const mcp = await connect();
		const result = await mcp.callTool({ name: "api_org_admin_invitations_confirm", arguments: {} });
		expect(result.isError).not.toBe(true);
		expect(result.structuredContent).toMatchObject({ action: "orgAdmin.invitations.confirm", requiresBrowser: true });
		expect(new URL((result.structuredContent as { url: string }).url).pathname).toBe("/dashboard/settings/members");
		expect(calls.orgAdmin.invitations.confirm).not.toHaveBeenCalled();
	});

	it("checks an invitation CSV as a file without sending anything", async () => {
		calls.orgAdmin.invitations.dryRun.mockImplementationOnce(async ({ file }: { file: File }) => {
			expect(file).toBeInstanceOf(File);
			expect(await file.text()).toBe("email\nlearner@example.test\n");
			return {
				rows: [{ line: 2, email: "learner@example.test", role: null, cohort: null, status: "ok" }],
				counts: { ok: 1 },
				seatLimit: 50,
				seatsUsed: 3,
				sent: 0,
			};
		});
		const mcp = await connect();
		const result = await mcp.callTool({
			name: "api_org_admin_invitations_dry_run",
			arguments: {
				file: {
					name: "invites.csv",
					contentType: "text/csv",
					dataBase64: Buffer.from("email\nlearner@example.test\n").toString("base64"),
				},
			},
		});
		expect(result.isError).not.toBe(true);
		expect(result.structuredContent).toMatchObject({ sent: 0, counts: { ok: 1 } });
		expect(calls.orgAdmin.invitations.dryRun).toHaveBeenCalledOnce();
	});

	it("forwards a member's call to the procedure and returns its answer", async () => {
		calls.emailTemplates.render.mockResolvedValueOnce({
			subject: "Thank you, Northwind",
			body: "Hi Priya, thank you for your time today.",
			to: "priya@example.test",
			missing: [],
		});
		const mcp = await connect();
		const result = await mcp.callTool({
			name: "api_email_templates_render",
			arguments: { templateId: "builtin:thank_you", applicationId: "application-1" },
		});
		expect(result.isError).not.toBe(true);
		expect(calls.emailTemplates.render).toHaveBeenCalledWith(
			expect.objectContaining({ templateId: "builtin:thank_you", applicationId: "application-1" }),
		);
		expect(result.structuredContent).toMatchObject({ subject: "Thank you, Northwind", missing: [] });
	});

	it("refuses a write with a read-only credential before calling the procedure, and still allows reads", async () => {
		calls.organization.myCohort.mockResolvedValueOnce({ cohortName: "Cohort 4" });
		const mcp = await connect(["read"]);
		const write = await mcp.callTool({ name: "api_discovery_jobs_accept", arguments: { id: "job-1" } });
		expect(write.isError).toBe(true);
		expect(JSON.stringify(write.content)).toContain("api:write");
		expect(calls.discovery.jobs.accept).not.toHaveBeenCalled();
		const read = await mcp.callTool({ name: "api_organization_my_cohort", arguments: {} });
		expect(read.isError).not.toBe(true);
		expect(read.structuredContent).toEqual({ cohortName: "Cohort 4" });
	});

	it("passes on the procedure's refusal of a member who is not an owner or admin, with no data", async () => {
		calls.orgAdmin.members.list.mockRejectedValueOnce(
			new ORPCError("FORBIDDEN", { message: "Only an owner or admin of an organization can do this." }),
		);
		const mcp = await connect();
		const result = await mcp.callTool({ name: "api_org_admin_members_list", arguments: {} });
		expect(result.isError).toBe(true);
		expect(result.structuredContent).toBeUndefined();
		expect(JSON.stringify(result.content)).toContain("Only an owner or admin");
	});

	it("marks a discovery run as reaching outside CareerOS and a dry run as read-only", () => {
		expect(PARITY_TOOL_META.api_discovery_run_now?.annotations).toMatchObject({
			openWorldHint: true,
			readOnlyHint: false,
		});
		expect(PARITY_TOOL_META.api_org_admin_invitations_dry_run?.annotations).toMatchObject({ readOnlyHint: true });
		expect(PARITY_TOOL_META.api_discovery_sources_delete?.annotations).toMatchObject({ destructiveHint: true });
	});
});
