/**
 * Hook factory for OpenClaw's Claude SDK executor.
 */

import { createHookSessionState, type HookSessionState } from "./types.js";
import { createPlannerHook } from "./planner-hook.js";
import { createEvaluatorHook } from "./evaluator-hook.js";
import { createToolTrackerHook } from "./tool-tracker-hook.js";

export type { HookSessionState } from "./types.js";

export interface BuildOpenClawHooksOptions {
  prompt: string;
  openaiApiKey: string;
  model?: string;
  maxRetries?: number;
}

export interface BuildOpenClawHooksResult {
  hooks: Record<string, Array<{ hooks: Array<(...args: unknown[]) => Promise<unknown>>; timeout?: number }>>;
  state: HookSessionState;
}

export function buildOpenClawHooks(options: BuildOpenClawHooksOptions): BuildOpenClawHooksResult {
  const state = createHookSessionState(options.maxRetries ?? 2);
  const model = options.model ?? "gpt-4.1-mini";

  const plannerHook = createPlannerHook(state, options.openaiApiKey, model);
  const toolTrackerHook = createToolTrackerHook(state);
  const evaluatorHook = createEvaluatorHook(state, options.prompt, options.openaiApiKey, model);

  return {
    hooks: {
      UserPromptSubmit: [{ hooks: [plannerHook], timeout: 15 }],
      PostToolUse: [{ hooks: [toolTrackerHook] }],
      Stop: [{ hooks: [evaluatorHook], timeout: 30 }],
    },
    state,
  };
}
