import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { nativeCodexProtocol } from "./native-app-server.js";

describe("Codex App Server voice policy", () => {
  it.each([null, "saved-thread"])("sends developer instructions separately from the turn (resume=%s)", (resumeSessionId) => {
    const developerInstructions = "Apply the operator's voice preferences.\nUse compact tables for comparisons.";
    const prompt = "Review the assigned task.";
    const requests: Array<{ method: string; params: Record<string, unknown> }> = [];
    const stdin = new PassThrough();
    stdin.on("data", (chunk) => {
      requests.push(JSON.parse(chunk.toString()));
    });
    const protocol = nativeCodexProtocol({
      settings: {
        auth: { accessToken: "fixture-token", chatgptAccountId: "fixture-account" },
        env: {},
        args: [],
        gateways: new Map(),
        skillsRoot: null,
        bypass: false,
      },
      cwd: "/fixture",
      model: "gpt-6.2-sol",
      resumeSessionId,
      developerInstructions,
      prompt,
    });
    const respond = (id: number, result: Record<string, unknown>) => {
      protocol.receive(JSON.stringify({ id, result }) + "\n");
    };

    protocol.start(stdin);
    respond(1, {});
    respond(2, { type: "chatgptAuthTokens" });
    respond(3, { authMethod: "chatgptAuthTokens" });
    respond(4, { config: {} });
    const threadId = resumeSessionId ?? "new-thread";
    respond(6, { thread: { id: threadId } });

    const session = requests.find(({ method }) => method === (resumeSessionId ? "thread/resume" : "thread/start"));
    expect(session?.params).toMatchObject({ developerInstructions, model: "gpt-6.2-sol" });
    expect(session?.params).not.toHaveProperty("baseInstructions");
    expect(requests.find(({ method }) => method === "turn/start")?.params).toEqual({
      threadId,
      input: [{ type: "text", text: prompt }],
    });
    stdin.destroy();
  });
});
