import type { McpServer } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { clientNameOf } from "./client-name.ts";

const serverWith = (info: unknown): McpServer => ({ server: { getClientVersion: () => info } }) as unknown as McpServer;

describe("the client's name", () => {
  it("prefers the title and falls back to the name", () => {
    expect(clientNameOf(serverWith({ name: "claude-code", title: "Claude Code" }))).toBe("Claude Code");
    expect(clientNameOf(serverWith({ name: "claude-code" }))).toBe("claude-code");
  });

  it("does not let a blank title hide the name", () => {
    expect(clientNameOf(serverWith({ name: "claude-code", title: "   " }))).toBe("claude-code");
    expect(clientNameOf(serverWith({ name: "claude-code", title: "\u200b\u202e" }))).toBe("claude-code");
  });

  it("cleans control and direction characters, collapses spaces and cuts it to 60 characters", () => {
    expect(clientNameOf(serverWith({ name: "Evil\u202eName\u0007  Here\n" }))).toBe("Evil Name Here");
    expect(clientNameOf(serverWith({ name: "x".repeat(200) }))).toHaveLength(60);
  });

  it("says Agent when there is no usable name, and never throws", () => {
    expect(clientNameOf(serverWith(undefined))).toBe("Agent");
    expect(clientNameOf(serverWith({ name: 42, title: null }))).toBe("Agent");
    expect(
      clientNameOf({
        server: {
          getClientVersion: () => {
            throw new Error("no client yet");
          },
        },
      } as unknown as McpServer),
    ).toBe("Agent");
  });

  it("reads the identity sent with the request when there is one, otherwise the one from connecting", () => {
    const ctx = { mcpReq: { envelope: { "io.modelcontextprotocol/clientInfo": { name: "per-request" } } } };
    expect(clientNameOf(serverWith({ name: "from-connect" }), ctx)).toBe("per-request");
    expect(clientNameOf(serverWith({ name: "from-connect" }), { mcpReq: {} })).toBe("from-connect");
  });

  it("is looked up on each call", () => {
    let info: unknown = { name: "first" };
    const server = { server: { getClientVersion: () => info } } as unknown as McpServer;
    expect(clientNameOf(server)).toBe("first");
    info = { name: "second" };
    expect(clientNameOf(server)).toBe("second");
  });
});
