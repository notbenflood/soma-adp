import fs from "node:fs/promises";
import path from "node:path";
import { readCodexToml } from "@paperclipai/adapter-utils/codex-toml";
import { asString, parseObject } from "@paperclipai/adapter-utils/server-utils";
import type { ManagedCodexMcpGateway } from "./codex-home.js";

export type NativeCodexSettings = {
  auth: { accessToken: string; chatgptAccountId: string };
  env: Record<string, string>;
  args: string[];
  gateways: Map<string, string>;
  skillsRoot: string | null;
  bypass: boolean;
};

async function sharedSkillFiles(root: string): Promise<string[]> {
  const entries = await fs.readdir(root).catch(error => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  });
  const files = await Promise.all(entries.map(async entry => {
    if (entry === ".system") return sharedSkillFiles(path.join(root, entry));
    if (entry.startsWith(".")) return [];
    const candidate = path.join(root, entry, "SKILL.md");
    return await fs.stat(candidate).then(stat => stat.isFile() ? [candidate] : [], () => []);
  }));
  return files.flat();
}

export async function prepareNativeCodexSettings(input: {
  nativeHome: string;
  credentialHome: string;
  skillsRoot: string;
  gateways: ManagedCodexMcpGateway[];
  apiBaseUrl: string;
  networkAccess: boolean;
  bypass: boolean;
}): Promise<NativeCodexSettings> {
  const credential = parseObject(JSON.parse(await fs.readFile(path.join(input.credentialHome, "auth.json"), "utf8")));
  const tokens = parseObject(credential.tokens);
  const accessToken = asString(tokens.access_token, "");
  const chatgptAccountId = asString(tokens.account_id, "");
  if (!accessToken || !chatgptAccountId) throw new Error("The selected Codex subscription is unavailable");

  const host = await readCodexToml(path.join(input.nativeHome, "config.toml"));
  const reserved = new Set(Object.keys(parseObject(host.mcp_servers)));
  const args: string[] = [];
  const set = (key: string, value: string) => { args.push("-c", `${key}=${value}`); };
  const string = (key: string, value: string) => set(key, JSON.stringify(value));
  const env: Record<string, string> = { CODEX_HOME: input.nativeHome };
  const gateways = new Map<string, string>();

  string("cli_auth_credentials_store", "ephemeral");
  string("model_provider", "openai");
  string("chatgpt_base_url", "https://chatgpt.com/backend-api/");
  // Pin the built-in subscription route because the shared home can override it.
  string("openai_base_url", "https://chatgpt.com/backend-api/codex");
  string("approval_policy", "never");
  string("shell_environment_policy.set.CODEX_HOME", input.credentialHome);
  for (const name of ["apps", "plugins", "hooks", "shell_snapshot"]) set(`features.${name}`, "false");

  for (const name of reserved) {
    if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw new Error("The shared Codex configuration contains an unsupported MCP name");
    set(`mcp_servers.${name}.enabled`, "false");
  }
  for (const [index, gateway] of input.gateways.entries()) {
    const base = gateway.name.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "").slice(0, 80) || `gateway-${index + 1}`;
    let name = reserved.has(base) ? `paperclip-${base}` : base;
    let suffix = 2;
    while (reserved.has(name) || gateways.has(name)) name = `paperclip-${base}-${suffix++}`;
    const url = new URL(gateway.endpointPath, input.apiBaseUrl).toString();
    const key = `PAPERCLIP_NATIVE_CODEX_MCP_TOKEN_${index}`;
    env[key] = gateway.bearerToken;
    gateways.set(name, url);
    string(`mcp_servers.${name}.url`, url);
    string(`mcp_servers.${name}.bearer_token_env_var`, key);
    string(`mcp_servers.${name}.default_tools_approval_mode`, "approve");
    set(`mcp_servers.${name}.required`, "true");
  }

  const disabledSkills = await sharedSkillFiles(path.join(input.nativeHome, "skills"));
  if (disabledSkills.length) {
    set("skills.config", `[${disabledSkills.map(file => `{path=${JSON.stringify(file)},enabled=false}`).join(",")}]`);
  }
  const skillsRoot = await fs.stat(input.skillsRoot).then(stat => stat.isDirectory() ? input.skillsRoot : null, () => null);

  // Codex itself opens the durable thread. The sandbox for model-selected
  // commands must not expose the shared store or the credential staging home.
  const deniedPaths = [input.nativeHome, input.credentialHome].map(root => `${JSON.stringify(root)}="none"`);
  if (!input.bypass) {
    string("default_permissions", "paperclip-codex-local");
    set("permissions.paperclip-codex-local.filesystem",
      `{":root"="read",${deniedPaths.join(",")},":workspace_roots"={"."="write"}}`);
    set("permissions.paperclip-codex-local.network.enabled", String(input.networkAccess));
  }
  return { args, env, auth: { accessToken, chatgptAccountId }, gateways, skillsRoot, bypass: input.bypass };
}

/** exec switches become equivalent configuration or are supplied via RPC. */
export function codexExecConfigArgs(args: string[]): string[] {
  const output = [];
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (flag === "-c") {
      const value = args[++index]!;
      if (!value.startsWith("sandbox_mode=") && !value.startsWith("sandbox_workspace_write.")) {
        output.push("-c", value);
      }
    } else if (flag === "--model") {
      index++;
    } else if (flag === "--search") {
      output.push("-c", 'web_search="live"');
    } else if (flag === "resume" || flag === "-") {
      break;
    } else if (flag !== "exec" && flag !== "--json" && flag !== "--skip-git-repo-check" && flag !== "--dangerously-bypass-approvals-and-sandbox") {
      throw new Error("The selected Codex CLI flag is unsupported by direct App Server execution");
    }
  }
  return output;
}
