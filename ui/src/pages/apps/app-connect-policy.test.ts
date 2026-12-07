import { SAVED_PROVIDER_METADATA_FIXTURES as CONNECTABLE_APP_DEFINITIONS } from "@paperclipai/shared/__fixtures__/connection-metadata";
import {  aiConnectionRouterAppDefinition, appSupportsCatalogSetup } from "@paperclipai/shared";
import { describe, expect, it } from "vitest";
import {
  appSourceConnectHref,
  appSourceResumeHref,
  canEnterAppsConnect,
  isMcpDirectOAuthConnectSlug,
  resolveAppsConnectRouteKey,
  vercelConnectSourceHref,
} from "./app-connect-policy";

describe("app connect policy", () => {
  it("derives automatic OAuth entry points from app capabilities", () => {
    expect(isMcpDirectOAuthConnectSlug("notion")).toBe(true);
    expect(isMcpDirectOAuthConnectSlug("jira")).toBe(true);
    // Asana and GitHub need an available Paperclip-managed profile for
    // one-click sign-in. The static catalog defaults to their custom-app path.
    expect(isMcpDirectOAuthConnectSlug("asana")).toBe(false);
    expect(isMcpDirectOAuthConnectSlug("github")).toBe(false);
    // Slack requires a customer-registered OAuth client.
    expect(isMcpDirectOAuthConnectSlug("slack")).toBe(false);
    expect(isMcpDirectOAuthConnectSlug(null)).toBe(false);
  });

  it("admits built-in tool setup and keeps dedicated channels and generic templates out of it", () => {
    for (const source of ["anthropic", "agentmail", "discord", "oauth-generic", "api-key-generic", "vercel"]) {
      expect(canEnterAppsConnect(new URLSearchParams({ source })), source).toBe(false);
    }
    expect(canEnterAppsConnect(new URLSearchParams("source=unknown"))).toBe(false);
    expect(canEnterAppsConnect(new URLSearchParams("source=model-provider"))).toBe(false);
    for (const source of ["1password", "google-workspace", "notion", "jira", "asana", "context7", "zapier", "slack"]) {
      expect(canEnterAppsConnect(new URLSearchParams({ source })), source).toBe(true);
    }
    expect(canEnterAppsConnect(new URLSearchParams("source=anthropic&reconnect=existing"))).toBe(true);
    for (const source of ["github", "openai", "responses-api", "messages-api", "chat-completions-api", "bedrock", "local", "google", "openrouter", "google-ai", "gateway"]) {
      expect(canEnterAppsConnect(new URLSearchParams({ source })), source).toBe(true);
    }
    expect(canEnterAppsConnect(new URLSearchParams("byo=1"))).toBe(false);
    expect(canEnterAppsConnect(new URLSearchParams("byo=1&source=zapier"))).toBe(false);
  });

  it("keeps only exact custom MCP reconnects on the legacy BYO query contract", () => {
    expect(canEnterAppsConnect(new URLSearchParams(
      "byo=1&reconnect=connection-1&applicationId=application-1&link=https%3A%2F%2Fmcp.example.com",
    ))).toBe(true);
    expect(canEnterAppsConnect(new URLSearchParams(
      "byo=1&reconnect=connection-1&applicationId=application-1",
    ))).toBe(false);
  });

  it("keeps exact known-provider reconnects and resumes for existing tool connections", () => {
    expect(canEnterAppsConnect(new URLSearchParams("source=agentmail"))).toBe(false);
    expect(canEnterAppsConnect(new URLSearchParams("source=slack&reconnect=connection-1"))).toBe(true);
    // GitHub also supplies an AI-purpose Copilot login; keep that auth path.
    expect(canEnterAppsConnect(new URLSearchParams("source=github"))).toBe(true);
    expect(canEnterAppsConnect(new URLSearchParams("source=github&reconnect=connection-1"))).toBe(true);
    expect(canEnterAppsConnect(new URLSearchParams("source=github&resume=connection-1"))).toBe(true);
    expect(canEnterAppsConnect(new URLSearchParams("source=unknown&reconnect=connection-1"))).toBe(false);
  });

  it("retains exact known-provider routes for adapters and draft accounts", () => {
    expect(canEnterAppsConnect(new URLSearchParams("source=anthropic"))).toBe(false);
    expect(canEnterAppsConnect(new URLSearchParams("source=anthropic&resume=connection-1"))).toBe(true);
    expect(canEnterAppsConnect(new URLSearchParams("source=anthropic&reconnect=connection-1"))).toBe(true);
    expect(canEnterAppsConnect(new URLSearchParams("source=unknown&resume=connection-1"))).toBe(false);
  });

  it("builds a generic source deep link", () => {
    expect(appSourceConnectHref("notion")).toBe("/apps/connect?source=notion");
    expect(appSourceConnectHref("notion", "intent-1"))
      .toBe("/apps/connect?source=notion&intent=intent-1");
    expect(appSourceResumeHref("notion", "11111111-1111-4111-8111-111111111111")).toBe(
      "/apps/connect?source=notion&resume=11111111-1111-4111-8111-111111111111",
    );
    expect(vercelConnectSourceHref()).toBe("/apps/vercel-connect");
    expect(vercelConnectSourceHref("notion")).toBe("/apps/vercel-connect?source=notion");
  });

  it("lets installed router connectors reach host catalog validation", () => {
    const pool = aiConnectionRouterAppDefinition("example.pool", { name: "AI connection pool", description: "Use saved connections" });
    const params = new URL(appSourceConnectHref(pool.slug), "http://paperclip.test").searchParams;
    expect(canEnterAppsConnect(params)).toBe(true);
    expect(canEnterAppsConnect(new URLSearchParams("source=ai-router-invalid"))).toBe(false);
    expect(canEnterAppsConnect(new URLSearchParams("source=ai-router-1"))).toBe(false);
  });

  it("admits supported fresh setup links and reconnects for every saved provider", () => {
    const connectableApps = CONNECTABLE_APP_DEFINITIONS.filter(appSupportsCatalogSetup);
    const aiApps = connectableApps.filter((app) => app.methods.some((method) => method.purpose === "ai"));

    expect(aiApps.length).toBeGreaterThan(0);
    expect(connectableApps.length).toBeGreaterThan(aiApps.length);
    for (const app of connectableApps) {
      const href = appSourceConnectHref(app.slug);
      const searchParams = new URL(href, "http://paperclip.test").searchParams;
      const options = { chatConnectorsEnabled: true, githubReviewBotsEnabled: true };

      const toolMethods = app.methods.filter(method => method.purpose !== "channel" && method.transport !== "chat_sdk");
      expect(canEnterAppsConnect(searchParams, options), app.slug).toBe(aiApps.includes(app)
        || appSupportsCatalogSetup({ ...app, methods: toolMethods }));
      expect(canEnterAppsConnect(new URL(appSourceResumeHref(app.slug, "connection-1"), "http://paperclip.test").searchParams, options), app.slug).toBe(true);
      expect(resolveAppsConnectRouteKey({ sourceSlug: searchParams.get("source") }), app.slug).toBe(app.slug);
    }
  });

  it("preserves explicit route precedence while accepting every authentication mode", () => {
    expect(resolveAppsConnectRouteKey({ serviceSlug: "jira", appKey: "asana", sourceSlug: "mem0" })).toBe("jira");
    expect(resolveAppsConnectRouteKey({ appKey: "asana", sourceSlug: "mem0" })).toBe("asana");
    expect(resolveAppsConnectRouteKey({ sourceSlug: "mem0" })).toBe("mem0");
    expect(resolveAppsConnectRouteKey({ sourceSlug: "context7" })).toBe("context7");
    expect(resolveAppsConnectRouteKey({ sourceSlug: "supabase" })).toBe("supabase");
    expect(resolveAppsConnectRouteKey({})).toBeUndefined();
  });

  it("gates GitHub bot reconnects independently of chat setup and denies fresh bot setup", () => {
    const bot = new URLSearchParams("source=github-code-review-bot&reconnect=connection-1");
    expect(canEnterAppsConnect(bot, { chatConnectorsEnabled: true })).toBe(false);
    expect(canEnterAppsConnect(bot, { githubReviewBotsEnabled: true })).toBe(true);
    expect(canEnterAppsConnect(new URLSearchParams("source=github-code-review-bot"), { githubReviewBotsEnabled: true })).toBe(false);
    expect(canEnterAppsConnect(new URLSearchParams("source=discord&reconnect=connection-1"), { githubReviewBotsEnabled: true })).toBe(false);
  });
  it("denies chat-only deep links, including reconnects, while chat connectors are disabled", () => {
    for (const source of ["discord", "telegram", "microsoft-teams"]) {
      expect(canEnterAppsConnect(new URLSearchParams({ source })), source).toBe(false);
      expect(canEnterAppsConnect(new URLSearchParams({ source, reconnect: "connection-1" })), source).toBe(false);
    }
  });
});
