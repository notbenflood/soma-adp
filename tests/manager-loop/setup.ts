import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";

const output = process.env.PASEO_CHAT_OUTPUT_DIR;
if (!output) throw new Error("Missing PASEO_CHAT_OUTPUT_DIR.");

const root = mkdtempSync(join(output, "manager-loop-run-"));
const tmp = join(root, "tmp");
const home = join(root, "paperclip");
mkdirSync(tmp, { mode: 0o700 });
mkdirSync(home, { mode: 0o700 });
process.env.TMPDIR = tmp;
process.env.PAPERCLIP_HOME = home;
process.env.PAPERCLIP_CONFIG = join(home, "config.json");
process.env.PAPERCLIP_TEST_HOST_HOME = process.env.PAPERCLIP_HOME;
process.env.PAPERCLIP_INSTANCE_ID = "manager-loop-fixture";
process.env.PAPERCLIP_AGENT_JWT_SECRET = randomBytes(32).toString("hex");
process.env.PAPERCLIP_TEST_POSTGRES_TEMPLATE = "0";
process.env.PAPERCLIP_MANAGED_RUNTIME_HTTPS = "off";
process.env.CODEX_HOME = join(root, "codex");
delete process.env.DATABASE_URL;
delete process.env.PAPERCLIP_TEST_DATABASE_URL;
delete process.env.PAPERCLIP_SKILLS_ROOT;
