import { CONNECTION_METADATA_BY_SLUG } from "../connection-metadata.generated.js";
import { getConnectableAppDefinition } from "../connection-metadata.js";

export const PROVIDER_METADATA_FIXTURES = Object.values(CONNECTION_METADATA_BY_SLUG);
export const SAVED_PROVIDER_METADATA_FIXTURES = PROVIDER_METADATA_FIXTURES.filter((app) => getConnectableAppDefinition(app.slug));
