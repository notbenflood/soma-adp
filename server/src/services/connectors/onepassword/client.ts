import { Worker } from "node:worker_threads";
import { HttpError } from "../../../errors.js";
import { onePasswordArguments, onePasswordVaultId } from "./catalog.js";
import type { OnePasswordField } from "./sdk.js";

const messages: Record<string, [number, string]> = {
  onepassword_request_failed: [502, "1Password could not complete the action. Check the existing service-account binding and vault access."],
  onepassword_auth_expired: [401, "The 1Password service account token expired or was revoked. Check the existing service-account binding."],
  onepassword_access_denied: [403, "1Password denied this action. Check the service account’s Read Items access to the approved vault."],
  onepassword_rate_limited: [429, "1Password's service account request limit was reached. Try again later."],
  onepassword_output_limit: [502, "The 1Password result exceeds the size limit."],
  onepassword_timeout: [504, "The 1Password action timed out."],
};
function failure(code: string) {
  const [status, message] = messages[code] ?? messages.onepassword_request_failed!;
  return new HttpError(status, message, { code: code in messages ? code : "onepassword_request_failed" });
}

function serviceAccountToken(authorization: string | undefined): string {
  const invalid = () => new HttpError(422, "Enter a valid 1Password service account token for a 1Password.com, .ca, or .eu account.", { code: "onepassword_credential_invalid" });
  if (!authorization?.startsWith("Bearer ops_") || authorization.length > 32_768 || /\s/.test(authorization.slice(7))) throw invalid();
  const token = authorization.slice(7);
  try {
    const { signInAddress } = JSON.parse(Buffer.from(token.slice(4), "base64url").toString("utf8"));
    if (typeof signInAddress !== "string") throw invalid();
    const url = new URL(signInAddress.includes("://") ? signInAddress : `https://${signInAddress}`);
    if (url.protocol !== "https:" || url.port || url.username || url.password || url.search || url.hash || url.pathname !== "/"
      || !/(^|\.)1password\.(com|ca|eu)$/.test(url.hostname)) throw invalid();
  } catch { throw invalid(); }
  return token;
}

export async function callOnePassword(headers: Record<string, string>, tool: string, parameters: unknown, timeoutMs = 30_000, signal?: AbortSignal): Promise<unknown> {
  return callOnePasswordWorker(headers.Authorization, { tool, parameters: onePasswordArguments(tool, parameters) }, timeoutMs, signal);
}

export function resolveOnePasswordProjectFields(input: {
  authorization: string; vaultId: string; fields: OnePasswordField[]; timeoutMs: number; signal?: AbortSignal;
}) {
  return callOnePasswordWorker(input.authorization, { mode: "project_fields", vaultId: input.vaultId, fields: input.fields }, input.timeoutMs, input.signal);
}

async function callOnePasswordWorker(authorization: string | undefined, request: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
  if (timeoutMs <= 0 || signal?.aborted) throw failure("onepassword_timeout");
  const token = serviceAccountToken(authorization);
  const workerData = { ...request, token };
  const source = import.meta.url.endsWith(".ts");
  const url = new URL(source ? "./worker.ts" : "./worker.js", import.meta.url);
  const worker = source
    ? new Worker(`import(${JSON.stringify(import.meta.resolve("tsx/esm/api"))}).then(({tsImport}) => tsImport(${JSON.stringify(url.href)}, ${JSON.stringify(import.meta.url)}));`, {
      eval: true, workerData, env: {}, execArgv: [], stdout: true, stderr: true,
    })
    : new Worker(url, { workerData, env: {}, execArgv: [], stdout: true, stderr: true });
  worker.stdout.resume(); worker.stderr.resume();
  let abort: (() => void) | undefined;
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(failure("onepassword_timeout")), Math.max(1, Math.min(timeoutMs, 30_000)));
      abort = () => { clearTimeout(timer); reject(failure("onepassword_timeout")); };
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
      worker.once("message", (message: { code?: string; result?: unknown }) => {
        clearTimeout(timer);
        if (message.code) reject(failure(message.code)); else resolve(message.result);
      });
      worker.once("error", () => { clearTimeout(timer); reject(failure("onepassword_request_failed")); });
      worker.once("exit", () => { clearTimeout(timer); reject(failure("onepassword_request_failed")); });
    });
  } finally {
    if (abort) signal?.removeEventListener("abort", abort);
    await worker.terminate();
  }
}

export function executeOnePasswordTool(input: {
  binding: { companyId: string; agentId?: string | null }; connection: { companyId: string; config?: Record<string, unknown> };
  headers: Record<string, string>; toolName: string; parameters: unknown; deadlineAt?: number; signal?: AbortSignal;
}) {
  if (!input.binding.agentId || input.binding.companyId !== input.connection.companyId) {
    throw new HttpError(404, "Connection not found", { code: "onepassword_connection_not_found" });
  }
  const args = onePasswordArguments(input.toolName, input.parameters);
  if (args.vaultId !== onePasswordVaultId(input.connection)) {
    throw new HttpError(403, "Vault is outside the approved 1Password scope.");
  }
  const remainingMs = (input.deadlineAt ?? Date.now() + 30_000) - Date.now();
  if (remainingMs <= 0 || input.signal?.aborted) throw failure("onepassword_timeout");
  return callOnePassword(input.headers, input.toolName, args, remainingMs, input.signal);
}
