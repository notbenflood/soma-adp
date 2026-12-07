import { describe, expect, it } from "vitest";
import {
  findPaperclipConfigKeyWarnings,
  mergePaperclipConfig,
  paperclipConfigSchema,
  secretsConfigSchema,
} from "./config-schema.js";

describe("paperclip config schema", () => {
  it("accepts a shared vault and a distinct reference-only vault per project", () => {
    const projectId = "22222222-2222-4222-8222-222222222222";
    const field = { name: "Production", itemId: "b".repeat(26), fieldId: "password" };
    const binding = {
      companyId: "11111111-1111-4111-8111-111111111111",
      grantId: "33333333-3333-4333-8333-333333333333",
      shared: { name: "Shared", vaultId: "a".repeat(26), fields: { SERVICE_TOKEN: [field] } },
      projects: { [projectId]: { name: "Alto", vaultId: "c".repeat(26), fields: { SERVICE_TOKEN: [field] } } },
      toolTemplates: ["approved.tool"],
    };
    expect(secretsConfigSchema.parse({ onePassword: [binding] }).onePassword).toEqual([binding]);
    expect(secretsConfigSchema.safeParse({ onePassword: [binding, binding] }).success).toBe(false);
    expect(secretsConfigSchema.safeParse({ onePassword: [{ ...binding, projects: { [projectId]: binding.shared } }] }).success).toBe(false);
    for (const fields of [{ OP_SERVICE_ACCOUNT_TOKEN: [field] }, { SERVICE_TOKEN: [{ ...field, value: "synthetic" }] }]) {
      expect(secretsConfigSchema.safeParse({
        onePassword: [{ ...binding, shared: { ...binding.shared, fields } }],
      }).success).toBe(false);
    }
  });

  it("defaults omitted runtime paths to legacy instance-root locations", () => {
    const parsed = paperclipConfigSchema.parse({
      $meta: {
        version: 1,
        updatedAt: "2026-05-10T00:00:00.000Z",
        source: "configure",
      },
      database: {
        mode: "embedded-postgres",
      },
      logging: {
        mode: "file",
      },
      server: {},
    });

    expect(parsed.database.embeddedPostgresDataDir).toBe("~/.paperclip/instances/default/db");
    expect(parsed.database.backup.dir).toBe("~/.paperclip/instances/default/data/backups");
    expect(parsed.logging.logDir).toBe("~/.paperclip/instances/default/logs");
    expect(parsed.storage.localDisk.baseDir).toBe("~/.paperclip/instances/default/data/storage");
    expect(parsed.secrets.localEncrypted.keyFilePath).toBe("~/.paperclip/instances/default/secrets/master.key");
  });

  it("retains extension keys at the top level and every nested config boundary", () => {
    const parsed = paperclipConfigSchema.parse({
      $meta: {
        version: 1,
        updatedAt: "2026-05-10T00:00:00.000Z",
        source: "configure",
        extensionMeta: "keep",
      },
      database: {
        mode: "embedded-postgres",
        backup: {
          backupExtension: "keep",
        },
      },
      logging: {
        mode: "file",
      },
      server: {
        serverExtension: "keep",
      },
      storage: {
        localDisk: {
          driverExtension: "keep",
        },
        s3: {
          s3Extension: "keep",
        },
      },
      secrets: {
        localEncrypted: {
          providerExtension: "keep",
        },
      },
      topLevelExtension: {
        enabled: true,
      },
    });

    expect(parsed).toMatchObject({
      $meta: { extensionMeta: "keep" },
      database: { backup: { backupExtension: "keep" } },
      server: { serverExtension: "keep" },
      storage: {
        localDisk: { driverExtension: "keep" },
        s3: { s3Extension: "keep" },
      },
      secrets: { localEncrypted: { providerExtension: "keep" } },
      topLevelExtension: { enabled: true },
    });
  });

  it("merges retained extensions without resurrecting removed known fields", () => {
    const source = paperclipConfigSchema.parse({
      $meta: {
        version: 1,
        updatedAt: "2026-05-10T00:00:00.000Z",
        source: "configure",
      },
      llm: {
        provider: "openai",
        apiKey: "remove-me",
        providerExtension: "keep",
      },
      database: { mode: "embedded-postgres" },
      logging: { mode: "file" },
      server: { port: 3100, serverExtension: "keep" },
      topLevelExtension: "keep",
    });
    const update = paperclipConfigSchema.parse({
      ...source,
      llm: {
        provider: "openai",
      },
      server: {
        ...source.server,
        port: 3200,
      },
    });

    const merged = mergePaperclipConfig(source, update);

    expect(merged.server.port).toBe(3200);
    expect(merged.server.serverExtension).toBe("keep");
    expect(merged.topLevelExtension).toBe("keep");
    expect(merged.llm?.providerExtension).toBe("keep");
    expect(merged.llm).not.toHaveProperty("apiKey");
  });

  it("warns about likely misspellings while leaving arbitrary extensions alone", () => {
    expect(findPaperclipConfigKeyWarnings({
      servr: {},
      server: {
        ports: 3100,
        pluginOptions: {
          arbitrary: true,
        },
      },
      extensionNamespace: {
        port: 9999,
      },
    })).toEqual([
      { path: "servr", suggestion: "server" },
      { path: "server.ports", suggestion: "server.port" },
    ]);
  });
});
