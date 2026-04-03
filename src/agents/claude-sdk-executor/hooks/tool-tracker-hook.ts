/**
 * PostToolUse hook — records every tool call for evaluator evidence.
 */

import type { HookSessionState } from "./types.js";

export function createToolTrackerHook(state: HookSessionState) {
  return async (input: unknown, toolUseId: unknown, _context: unknown) => {
    const ti = input as {
      tool_name: string;
      tool_input: unknown;
      tool_response: unknown;
      tool_use_id: string;
    };
    state.toolTrace.push({
      tool_name: ti.tool_name,
      tool_input: ti.tool_input,
      tool_response: ti.tool_response,
      tool_use_id: ti.tool_use_id || String(toolUseId ?? ""),
      timestamp: Date.now(),
    });
    return {};
  };
}
