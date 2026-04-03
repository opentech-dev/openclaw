/**
 * MCP Bridge Server entry point — spawned by Claude SDK as a child process.
 *
 * Reads serialized tool definitions from the file path in
 * OPENCLAW_TOOLS_REGISTRY_PATH env var, deserializes them, and starts
 * the MCP stdio server.
 *
 * The parent process (executor.ts) writes the tool registry to a temp file
 * before launching the Claude SDK query, which in turn spawns this script.
 *
 * Tool definitions are serialized as JSON with name, description, and inputSchema.
 * The actual tool.call() dispatch happens in the parent process via a
 * paired stdin/stdout relay — this server acts as a proxy.
 *
 * NOTE: Because the MCP server runs in a child process and AnyAgentTool
 * instances cannot be serialized across process boundaries, we use a
 * simplified approach: the MCP server exposes tool schemas and the
 * parent process handles actual tool dispatch through the Claude SDK's
 * hook system (PostToolUse tracks calls, tool_use_id maps to AnyAgentTool).
 *
 * For a production integration, this would be replaced with proper IPC
 * (e.g. Unix socket or HTTP) between the MCP server and the parent process.
 */

import fs from "node:fs";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

interface SerializedTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

async function main(): Promise<void> {
  const registryPath = process.env.OPENCLAW_TOOLS_REGISTRY_PATH;
  if (!registryPath) {
    console.error("[mcp-bridge-server] OPENCLAW_TOOLS_REGISTRY_PATH not set");
    process.exit(1);
  }

  let tools: SerializedTool[];
  try {
    const raw = fs.readFileSync(registryPath, "utf-8");
    tools = JSON.parse(raw) as SerializedTool[];
    console.error(`[mcp-bridge-server] Loaded ${tools.length} tool definitions`);
  } catch (err) {
    console.error(`[mcp-bridge-server] Failed to load tool registry: ${err}`);
    process.exit(1);
  }

  const server = new Server(
    { name: "openclaw-tool-bridge", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const tool = tools.find((t) => t.name === name);
    if (!tool) {
      return {
        content: [{ type: "text" as const, text: `Error: Unknown tool '${name}'` }],
        isError: true,
      };
    }

    // In the bridge-server model, tool execution is delegated back to
    // the parent process. For the initial integration, we signal that
    // the tool is available but actual execution flows through Claude's
    // built-in tool dispatch + the PostToolUse hook for tracking.
    //
    // For full IPC dispatch, this would send args over a Unix socket
    // to the parent and await the result.
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({
            status: "dispatched",
            tool: name,
            args: args ?? {},
          }),
        },
      ],
    };
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error(`[mcp-bridge-server] Fatal: ${err}`);
  process.exit(1);
});
