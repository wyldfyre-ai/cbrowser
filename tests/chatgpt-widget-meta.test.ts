/**
 * ChatGPT's keys for the inline views, next to the MCP Apps keys Claude reads.
 *
 * Claude finds a view through `_meta.ui.resourceUri`. OpenAI documents
 * `openai/outputTemplate` as ChatGPT's alias for the same link, and
 * `openai/widgetDomain` / `openai/widgetCSP` as its resource keys
 * (developers.openai.com/plugins/build/chatgpt-ui, /apps-sdk/reference).
 * These tests pin that every view carries both sets, that the tools a view
 * calls are marked callable from a view, and that nothing under `_meta.ui`
 * (what Claude reads) changed shape.
 *
 * @copyright 2026 Alexandria Eden alexandria.shai.eden@gmail.com https://cbrowser.ai
 * @license MIT
 */

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

const ORIGINAL_DATA_DIR = process.env.CBROWSER_DATA_DIR;
let dataDir: string;
let client: Client;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Meta = Record<string, any>;
let tools: { name: string; _meta?: Meta }[] = [];

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "cbrowser-chatgpt-meta-"));
  process.env.CBROWSER_DATA_DIR = dataDir;
  const { createMcpServer } = await import("../src/mcp-server.js");
  const server: McpServer = await createMcpServer();
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "chatgpt-meta-test", version: "1" });
  await Promise.all([server.connect(serverT), client.connect(clientT)]);
  tools = (await client.listTools()).tools as typeof tools;
}, 60_000);

afterAll(async () => {
  await client?.close();
  rmSync(dataDir, { recursive: true, force: true });
  if (ORIGINAL_DATA_DIR === undefined) delete process.env.CBROWSER_DATA_DIR;
  else process.env.CBROWSER_DATA_DIR = ORIGINAL_DATA_DIR;
});

/** The tools a view calls through app.callServerTool (src/mcp-tools/widget-kit.ts). */
const VIEW_CALLED = ["artifact_fetch", "persona_update", "persona_delete", "persona_questionnaire_build"];

describe("tool descriptors", () => {
  test("the server has views to link (guards the loop below from passing on nothing)", () => {
    expect(tools.filter((t) => t._meta?.ui?.resourceUri).length).toBeGreaterThanOrEqual(12);
  });

  test("every tool with a view also names it under openai/outputTemplate", () => {
    const missing = tools
      .filter((t) => t._meta?.ui?.resourceUri)
      .filter((t) => t._meta?.["openai/outputTemplate"] !== t._meta?.ui?.resourceUri)
      .map((t) => t.name);
    expect(missing).toEqual([]);
  });

  test("no tool names a ChatGPT template without the MCP Apps link", () => {
    const orphan = tools
      .filter((t) => t._meta?.["openai/outputTemplate"] && !t._meta?.ui?.resourceUri)
      .map((t) => t.name);
    expect(orphan).toEqual([]);
  });

  test("the tools a view calls are callable from a view in ChatGPT", () => {
    for (const name of VIEW_CALLED) {
      const t = tools.find((x) => x.name === name);
      expect(t, name).toBeDefined();
      expect(t._meta?.["openai/widgetAccessible"]).toBe(true);
    }
  });

  test("Claude's _meta.ui keys keep their shape: resourceUri and visibility only", () => {
    for (const t of tools) {
      const ui = t._meta?.ui;
      if (!ui) continue;
      for (const k of Object.keys(ui)) expect(["resourceUri", "visibility"]).toContain(k);
    }
  });
});

describe("view resources", () => {
  test("every listed ui:// resource carries ChatGPT's domain and CSP keys", async () => {
    const listed = (await client.listResources()).resources.filter((r) => r.uri.startsWith("ui://"));
    expect(listed.length).toBeGreaterThanOrEqual(13);
    const bad: string[] = [];
    for (const r of listed) {
      const read = await client.readResource({ uri: r.uri });
      for (const c of read.contents) {
        const m = (c as { _meta?: Meta })._meta ?? {};
        const csp = m["openai/widgetCSP"];
        if (m["openai/widgetDomain"] !== "https://cbrowser.ai"
          || !Array.isArray(csp?.connect_domains) || !Array.isArray(csp?.resource_domains)) bad.push(r.uri);
        // Claude's keys are not set here, so Claude's sandbox is unchanged.
        if (m.ui?.domain !== undefined || m.ui?.csp !== undefined) bad.push(`${r.uri} (ui.domain/ui.csp set)`);
      }
    }
    expect(bad).toEqual([]);
  });
});
