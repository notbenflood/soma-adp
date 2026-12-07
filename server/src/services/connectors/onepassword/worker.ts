import { parentPort, workerData } from "node:worker_threads";
import { AuthExpiredError, RateLimitExceededError } from "@1password/sdk";
import { executeOnePasswordSdk, readOnePasswordFields } from "./sdk.js";

try {
  const internal = workerData.mode === "project_fields";
  const result = internal
    ? await readOnePasswordFields(workerData.token, workerData.vaultId, workerData.fields)
    : await executeOnePasswordSdk(workerData.token, workerData.tool, workerData.parameters);
  const json = JSON.stringify(result ?? null);
  if (json.length > 1024 * 1024) {
    parentPort!.postMessage({ code: "onepassword_output_limit" });
  } else if (internal && json.includes(workerData.token)) {
    parentPort!.postMessage({ code: "onepassword_request_failed" });
  } else {
    const result = JSON.parse(internal ? json : json.split(workerData.token).join("[REDACTED]"));
    parentPort!.postMessage({ result });
  }
} catch (error) {
  parentPort!.postMessage({ code: error instanceof RateLimitExceededError ? "onepassword_rate_limited"
    : error instanceof AuthExpiredError ? "onepassword_auth_expired"
    : error instanceof Error && /403|forbidden|permission|access denied|not authorized/i.test(error.message)
      ? "onepassword_access_denied" : "onepassword_request_failed" });
}
