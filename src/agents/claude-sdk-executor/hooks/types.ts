/**
 * Shared types for Claude SDK hook-based planner/evaluator/tracker.
 * Reuses the same schema as FineClaw Node / NanoClaw.
 */

import { z } from "zod";

export const plannerOutputSchema = z.object({
  relevancy: z.enum(["relevant", "not_relevant"]).default("relevant"),
  complexity: z.enum(["simple", "moderate", "complex"]).default("moderate"),
  detected_language: z.string().default("en"),
  approach: z.string().default(""),
  tool_strategy: z.array(z.object({
    step: z.string().default(""),
    tool: z.string().default(""),
    reason: z.string().default(""),
  })).default([]),
  recommended_tools: z.array(z.string()).default([]),
  confidence: z.number().default(7),
});

export const evaluatorOutputSchema = z.object({
  quality: z.number().default(7),
  issues: z.array(z.string()).default([]),
  feedback: z.string().default(""),
  reasoning: z.string().default(""),
  confidence: z.number().default(0.8),
  is_technical_limitation: z.boolean().default(false),
  tool_usage_adequate: z.boolean().default(true),
});

export type PlannerOutput = z.infer<typeof plannerOutputSchema>;
export type EvaluatorOutput = z.infer<typeof evaluatorOutputSchema>;

export interface TrackedToolCall {
  tool_name: string;
  tool_input: unknown;
  tool_response: unknown;
  tool_use_id: string;
  timestamp: number;
}

export interface HookSessionState {
  plan: PlannerOutput | null;
  toolTrace: TrackedToolCall[];
  evaluatorRetries: number;
  maxRetries: number;
  previousQualities: number[];
  previousFeedback: string[];
  startTimeMs: number;
  complexity: string;
}

export function createHookSessionState(maxRetries = 2): HookSessionState {
  return {
    plan: null,
    toolTrace: [],
    evaluatorRetries: 0,
    maxRetries,
    previousQualities: [],
    previousFeedback: [],
    startTimeMs: Date.now(),
    complexity: "moderate",
  };
}
