export function sanitizeRuntimeServiceBaseEnv(baseEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv };
  for (const key of Object.keys(env)) {
    const normalized = key.toUpperCase();
    if (
      normalized.startsWith("SOMA_ADP_") ||
      normalized.startsWith("PAPERCLIP_") ||
      normalized === "BETTER_AUTH_URL" ||
      normalized === "BETTER_AUTH_BASE_URL" ||
      normalized === "DATABASE_URL" ||
      normalized === "NPM_CONFIG_TAILSCALE_AUTH" ||
      normalized === "NPM_CONFIG_AUTHENTICATED_PRIVATE"
    ) {
      delete env[key];
    }
  }
  return env;
}
