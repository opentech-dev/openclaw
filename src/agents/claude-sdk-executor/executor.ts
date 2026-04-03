/**
 * Claude SDK Executor for OpenClaw
 *
 * Alternative execution path that replaces pi-coding-agent's agent loop
 * with Claude SDK's query(), while preserving OpenClaw's tool ecosystem
 * via an MCP bridge.
 *
 * Flow:
 * 1. Receive RunEmbeddedPiAgentParams + resolved tools from run.ts
 * 2. Serialize tool definitions to temp file for MCP bridge server
 * 3. Build hooks (planner, evaluator, tracker)
 * 4. Call Claude SDK query() with MCP server config + hooks
 * 5. Collect results and convert to EmbeddedPiRunResult format
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import type { RunEmbeddedPiAgentParams } from "../pi-embedded-runner/run/params.js";
import type { EmbeddedPiRunResult } from "../pi-embedded-runner/types.js";
import type { AnyAgentTool } from "../pi-tools.types.js";
import { toolToMcpDefinition } from "./mcp-bridge.js";
import { convertParamsToSdkOptions } from "./context-converter.js";
import { buildOpenClawHooks } from "./hooks/index.js";
import type { HookSessionState } from "./hooks/types.js";

function log(message: string): void {
  console.error(`[claude-sdk-executor] ${message}`);
}

interface ClaudeSdkAttemptResult {
  result: EmbeddedPiRunResult;
  hookState: HookSessionState;
}

/**
 * Write tool definitions to a temp file so the MCP bridge server
 * (child process) can read them.
 */
function writeToolRegistry(tools: AnyAgentTool[]): string {
  const definitions = tools.map(toolToMcpDefinition);
  const tmpDir = os.tmpdir();
  const registryPath = path.join(tmpDir, `openclaw-tools-${Date.now()}-${process.pid}.json`);
  fs.writeFileSync(registryPath, JSON.stringify(definitions, null, 2));
  return registryPath;
}

/**
 * Clean up temp tool registry file.
 */
function cleanupToolRegistry(registryPath: string): void {
  try {
    fs.unlinkSync(registryPath);
  } catch {
    // Best-effort cleanup
  }
}

/**
 * Extract text content from Claude SDK result messages.
 */
function extractResultText(messages: Array<Record<string, unknown>>): string {
  const texts: string[] = [];
  for (const msg of messages) {
    if (msg.type === "result" && typeof msg.result === "string") {
      texts.push(msg.result);
    }
  }
  return texts.join("\n\n");
}

/**
 * Run a single attempt using Claude SDK instead of pi-coding-agent.
 *
 * @param params - The standard OpenClaw run parameters
 * @param tools - Resolved OpenClaw tools (from createOpenClawCodingTools)
 * @param mcpBridgeServerPath - Path to the compiled mcp-bridge-server.js
 * @param openaiApiKey - OpenAI API key for planner/evaluator hooks
 */
export async function runClaudeSdkAttempt(
  params: RunEmbeddedPiAgentParams,
  tools: AnyAgentTool[],
  mcpBridgeServerPath: string,
  openaiApiKey?: string,
): Promise<ClaudeSdkAttemptResult> {
  const started = Date.now();
  log(`Starting Claude SDK attempt (${tools.length} tools, prompt: ${params.prompt.length} chars)`);

  const registryPath = writeToolRegistry(tools);
  try {
    const sdkOptions = convertParamsToSdkOptions(params, tools, mcpBridgeServerPath);

    const { hooks: sdkHooks, state: hookState } = buildOpenClawHooks({
      prompt: params.prompt,
      openaiApiKey: openaiApiKey ?? process.env.OPENAI_API_KEY ?? "",
      model: "gpt-4.1-mini",
      maxRetries: 2,
    });

    const env: Record<string, string | undefined> = {
      ...sdkOptions.env,
      OPENCLAW_TOOLS_REGISTRY_PATH: registryPath,
    };

    const systemPromptObj = sdkOptions.systemPrompt
      ? {
          type: "preset" as const,
          preset: "claude_code" as const,
          append: sdkOptions.systemPrompt,
        }
      : undefined;

    const collectedMessages: Array<Record<string, unknown>> = [];
    let sessionId: string | undefined;

    for await (const message of query({
      prompt: params.prompt,
      options: {
        cwd: sdkOptions.cwd,
        systemPrompt: systemPromptObj,
        allowedTools: sdkOptions.allowedTools,
        env,
        permissionMode: "bypassPermissions",
        allowDangerouslySkipPermissions: true,
        mcpServers: {
          openclaw: {
            command: "node",
            args: [mcpBridgeServerPath],
            env: {
              ...sdkOptions.mcpServerEnv,
              OPENCLAW_TOOLS_REGISTRY_PATH: registryPath,
            },
          },
        },
        hooks: sdkHooks,
      },
    })) {
      const msg = message as Record<string, unknown>;
      collectedMessages.push(msg);

      if (msg.type === "system" && msg.subtype === "init" && typeof msg.session_id === "string") {
        sessionId = msg.session_id;
        log(`Session initialized: ${sessionId}`);
      }

      if (msg.type === "result") {
        const text = typeof msg.result === "string" ? msg.result : "";
        log(`Result received (${text.length} chars)`);
      }

      params.onPartialReply?.({ text: typeof msg.result === "string" ? msg.result : undefined });
    }

    const durationMs = Date.now() - started;
    const answerText = extractResultText(collectedMessages);

    log(`Claude SDK attempt complete: ${durationMs}ms, tools_tracked=${hookState.toolTrace.length}, answer=${answerText.length} chars`);

    const result: EmbeddedPiRunResult = {
      payloads: answerText
        ? [{ text: answerText }]
        : [{ text: "No response generated." }],
      meta: {
        durationMs,
        agentMeta: {
          sessionId: sessionId ?? params.sessionId,
          provider: "anthropic",
          model: "claude-sonnet-4-20250514",
        },
      },
    };

    return { result, hookState };
  } finally {
    cleanupToolRegistry(registryPath);
  }
}
