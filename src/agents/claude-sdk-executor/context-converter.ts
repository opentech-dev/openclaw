/**
 * Context Converter — Maps OpenClaw's RunEmbeddedPiAgentParams and session
 * context into Claude SDK query() options.
 */

import type { RunEmbeddedPiAgentParams } from "../pi-embedded-runner/run/params.js";
import type { AnyAgentTool } from "../pi-tools.types.js";

export interface ClaudeSdkQueryOptions {
  cwd: string;
  systemPrompt?: string;
  env: Record<string, string | undefined>;
  mcpServerPath: string;
  mcpServerEnv: Record<string, string>;
  allowedTools: string[];
  additionalDirectories?: string[];
  resume?: string;
  timeoutMs?: number;
}

/**
 * Build the system prompt from OpenClaw's extraSystemPrompt + skills context.
 */
function buildSystemPrompt(params: {
  extraSystemPrompt?: string;
  agentId?: string;
  sessionKey?: string;
}): string | undefined {
  const parts: string[] = [];

  if (params.extraSystemPrompt) {
    parts.push(params.extraSystemPrompt);
  }

  if (params.agentId) {
    parts.push(`Agent ID: ${params.agentId}`);
  }

  return parts.length > 0 ? parts.join("\n\n") : undefined;
}

/**
 * Build the list of allowed MCP tool patterns from the resolved OpenClaw tools.
 * Claude SDK needs explicit tool allowlist entries.
 */
function buildAllowedTools(tools: AnyAgentTool[], mcpServerName: string): string[] {
  const builtinTools = [
    "Read",
    "Write",
    "Edit",
    "Bash",
    "Glob",
    "Grep",
    "WebSearch",
    "WebFetch",
    "Task",
    "TaskOutput",
    "TaskStop",
    "TodoWrite",
  ];

  const mcpPattern = `mcp__${mcpServerName}__*`;
  return [...builtinTools, mcpPattern];
}

/**
 * Convert RunEmbeddedPiAgentParams into Claude SDK query options.
 */
export function convertParamsToSdkOptions(
  params: RunEmbeddedPiAgentParams,
  tools: AnyAgentTool[],
  mcpServerPath: string,
): ClaudeSdkQueryOptions {
  const mcpServerName = "openclaw";

  const env: Record<string, string | undefined> = { ...process.env };
  if (params.config) {
    env.OPENCLAW_CONFIG = JSON.stringify({ agentId: params.agentId });
  }

  const mcpServerEnv: Record<string, string> = {
    OPENCLAW_SESSION_KEY: params.sessionKey ?? params.sessionId,
    OPENCLAW_AGENT_ID: params.agentId ?? "",
    OPENCLAW_WORKSPACE_DIR: params.workspaceDir,
  };

  return {
    cwd: params.workspaceDir,
    systemPrompt: buildSystemPrompt({
      extraSystemPrompt: params.extraSystemPrompt,
      agentId: params.agentId,
      sessionKey: params.sessionKey,
    }),
    env,
    mcpServerPath,
    mcpServerEnv,
    allowedTools: buildAllowedTools(tools, mcpServerName),
    timeoutMs: params.timeoutMs,
  };
}
