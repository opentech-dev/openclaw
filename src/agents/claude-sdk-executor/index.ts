/**
 * Claude SDK Executor — barrel export for OpenClaw integration.
 *
 * Provides an alternative execution path that replaces pi-coding-agent's
 * session.agent.prompt() with Claude SDK's query(), while preserving
 * OpenClaw's full tool ecosystem via an MCP bridge.
 */

export { runClaudeSdkAttempt } from "./executor.js";
export { startMcpBridgeServer, toolToMcpDefinition } from "./mcp-bridge.js";
export { convertParamsToSdkOptions } from "./context-converter.js";
export { buildOpenClawHooks } from "./hooks/index.js";
export type { HookSessionState } from "./hooks/types.js";
export type { BuildOpenClawHooksOptions, BuildOpenClawHooksResult } from "./hooks/index.js";
