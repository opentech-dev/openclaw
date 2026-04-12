/**
 * MCP Bridge — Wraps OpenClaw's AnyAgentTool[] as an MCP stdio server
 * so the Claude SDK can call them through its standard tool mechanism.
 *
 * Runs as a child process spawned by the Claude SDK. Communication is
 * over stdin/stdout using the MCP JSON-RPC protocol.
 *
 * At startup, reads the serialized tool registry from a temp file
 * (path passed via OPENCLAW_TOOLS_REGISTRY env var). Each tool call
 * from Claude is dispatched to the corresponding AnyAgentTool.call().
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { AnyAgentTool } from "../pi-tools.types.js";

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/**
 * Convert an AnyAgentTool into an MCP tool definition object.
 */
export function toolToMcpDefinition(tool: AnyAgentTool): McpToolDefinition {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const schema = (tool as any).inputSchema ?? tool.parameters ?? {};
  return {
    name: tool.name,
    description: tool.description ?? `OpenClaw tool: ${tool.name}`,
    inputSchema: {
      type: "object",
      ...schema,
    },
  };
}

/**
 * Start the MCP server that bridges OpenClaw tools to Claude SDK.
 *
 * This is designed to be called from a standalone script file that
 * the Claude SDK spawns as `command: 'node', args: ['path/to/mcp-bridge-server.js']`.
 *
 * For in-process use (e.g. during tests), call this directly.
 */
export async function startMcpBridgeServer(tools: AnyAgentTool[]): Promise<void> {
  const toolMap = new Map<string, AnyAgentTool>();
  for (const tool of tools) {
    toolMap.set(tool.name, tool);
  }

  const server = new Server(
    { name: "openclaw-tool-bridge", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map(toolToMcpDefinition),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const tool = toolMap.get(name);
    if (!tool) {
      return {
        content: [{ type: "text", text: `Error: Unknown tool '${name}'` }],
        isError: true,
      };
    }

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const result = await (tool.execute
        ? tool.execute("id", args ?? {})
        : (tool as any).call(args ?? {}));
      const text = typeof result === "string" ? result : JSON.stringify(result, null, 2);
      return { content: [{ type: "text", text }] };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        content: [{ type: "text", text: `Tool error: ${message}` }],
        isError: true,
      };
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}
