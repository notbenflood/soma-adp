import { models as anthropic } from "@soma-adp/adapter-claude-local";
import { models as openai } from "@soma-adp/adapter-codex-local";
import { models as google } from "@soma-adp/adapter-gemini-local";
import { models as xai } from "@soma-adp/adapter-grok-local";
import type { AiConnectionMetadata } from "@soma-adp/shared";

/** Catalogs follow the saved API connection, never the host CLI's credentials or environment. */
export function fastResponseCatalogModels(connection: Pick<AiConnectionMetadata, "provider" | "routing">) {
  if (connection.routing) return connection.routing.models ?? [];
  return { anthropic, openai, google, xai, openrouter: [], github: [] }[connection.provider];
}
