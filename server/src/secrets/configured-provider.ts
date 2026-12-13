import { SECRET_PROVIDERS, type SecretProvider } from "@soma-adp/shared";

export function getConfiguredSecretProvider(): SecretProvider {
  const configuredProvider = process.env.SOMA_ADP_SECRETS_PROVIDER;
  return configuredProvider && SECRET_PROVIDERS.includes(configuredProvider as SecretProvider)
    ? configuredProvider as SecretProvider
    : "local_encrypted";
}
