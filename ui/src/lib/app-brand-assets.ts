import { getConnectableAppDefinition } from "@paperclipai/shared";
export type AppBrandManifestProvider = {
  slug: string;
  provider: string;
  localAsset: string;
  darkAsset?: string;
  aliases?: string[];
};

export type AppBrandManifest = {
  schemaVersion: number;
  providers: AppBrandManifestProvider[];
};

export type LocalAppBrandAssets = {
  light: string;
  dark?: string;
};


function normalizedProviderKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function isLocalAppBrandAssetPath(value: unknown): value is string {
  return typeof value === "string" && /^\/brands\/apps\/[a-z0-9-]+\.(svg|png)$/.test(value);
}

export function resolveLocalAppBrandAssets(
  manifest: AppBrandManifest,
  providerName: string,
): LocalAppBrandAssets | null {
  const key = normalizedProviderKey(providerName);
  if (!key) return null;
  const provider = manifest.providers.find((candidate) =>
    candidate.slug === key || normalizedProviderKey(candidate.provider) === key
      || candidate.aliases?.some((alias) => normalizedProviderKey(alias) === key),
  );
  if (!provider || !isLocalAppBrandAssetPath(provider.localAsset)) return null;
  return {
    light: provider.localAsset,
    dark: isLocalAppBrandAssetPath(provider.darkAsset) ? provider.darkAsset : provider.localAsset,
  };
}

// Spelling aliases for exact saved-account/AI branding, never provider discovery.
const aliases = new Map([
  ["amazon-bedrock", "bedrock"], ["grok", "xai"], ["o-reilly", "oreilly"],
  ["telem-ai", "telem"], ["you-com", "youcom"], ["monday-com", "monday"],
  ["local-endpoint", "local"], ["huggingface", "hugging-face"], ["gcal", "google-calendar"],
  ["google-contacts", "google-people"], ["workspace-search", "google-workspace-search"],
  ["teams", "microsoft-teams"], ["jam", "jam-dev"],
]);

export async function loadLocalAppBrandAssets(providerName: string): Promise<LocalAppBrandAssets | null> {
  const key = normalizedProviderKey(providerName);
  if (!key) return null;
  const branding = getConnectableAppDefinition(aliases.get(key) ?? key)?.branding;
  if (!branding || !isLocalAppBrandAssetPath(branding.logoUrl)) return null;
  return { light: branding.logoUrl, dark: isLocalAppBrandAssetPath(branding.darkLogoUrl) ? branding.darkLogoUrl : branding.logoUrl };
}
