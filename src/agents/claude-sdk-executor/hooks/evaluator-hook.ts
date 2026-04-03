/**
 * Stop hook — evaluates Claude's response quality when it wants to stop.
 * Returns { continue: true, reason } to force continuation, or {} to accept.
 */

import OpenAI from "openai";
import type { HookSessionState, EvaluatorOutput } from "./types.js";
import { evaluatorOutputSchema } from "./types.js";
import { EVALUATOR_SYSTEM_PROMPT, buildEvaluatorUserMessage } from "./prompts.js";

const QUALITY_THRESHOLD = 7;
const TECH_LIMIT_CONFIDENCE = 0.7;

function buildToolSummary(state: HookSessionState): string {
  if (state.toolTrace.length === 0) return "No tools used.";
  const counts: Record<string, number> = {};
  for (const t of state.toolTrace) counts[t.tool_name] = (counts[t.tool_name] || 0) + 1;
  return [`${state.toolTrace.length} call(s):`,
    ...Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([n, c]) => `  - ${n}: ${c}x`),
  ].join("\n");
}

export function createEvaluatorHook(
  state: HookSessionState,
  originalPrompt: string,
  openaiApiKey: string,
  model = "gpt-4.1-mini",
) {
  const client = new OpenAI({ apiKey: openaiApiKey });
  const jsonSchema = {
    type: "object" as const,
    properties: {
      quality: { type: "integer" },
      issues: { type: "array", items: { type: "string" } },
      feedback: { type: "string" },
      reasoning: { type: "string" },
      confidence: { type: "number" },
      is_technical_limitation: { type: "boolean" },
      tool_usage_adequate: { type: "boolean" },
    },
    required: ["quality", "issues", "feedback", "reasoning", "confidence", "is_technical_limitation", "tool_usage_adequate"],
    additionalProperties: false,
  };

  return async (input: unknown, _toolUseId: unknown, _context: unknown) => {
    const stopInput = input as { last_assistant_message?: string };

    if (state.evaluatorRetries >= state.maxRetries) {
      console.error("[evaluator-hook] Max retries exhausted, accepting");
      return {};
    }
    if (state.complexity === "simple") {
      console.error("[evaluator-hook] Simple task, skipping");
      return {};
    }

    const answer = stopInput.last_assistant_message ?? "";
    if (!answer.trim()) {
      state.evaluatorRetries++;
      return { continue: true, reason: "Your response was empty. Please provide a substantive answer." };
    }

    console.error(`[evaluator-hook] Evaluating (${answer.length} chars, retry ${state.evaluatorRetries}/${state.maxRetries})...`);
    const t0 = Date.now();

    let evaluation: EvaluatorOutput;
    try {
      const response = await client.responses.create({
        model,
        input: [
          { role: "developer", content: EVALUATOR_SYSTEM_PROMPT },
          { role: "user", content: buildEvaluatorUserMessage(originalPrompt, answer, buildToolSummary(state), state.previousFeedback) },
        ],
        text: { format: { type: "json_schema", name: "evaluator_output", schema: jsonSchema, strict: true } },
      });
      evaluation = evaluatorOutputSchema.parse(JSON.parse(response.output_text));
      console.error(`[evaluator-hook] quality=${evaluation.quality} confidence=${evaluation.confidence} (${Date.now() - t0}ms)`);
    } catch (err) {
      console.error(`[evaluator-hook] Failed: ${err instanceof Error ? err.message : String(err)}, accepting`);
      return {};
    }

    if (evaluation.quality >= QUALITY_THRESHOLD) return {};
    if (evaluation.is_technical_limitation && evaluation.confidence >= TECH_LIMIT_CONFIDENCE) return {};
    const lastQ = state.previousQualities[state.previousQualities.length - 1];
    if (lastQ !== undefined && evaluation.quality <= lastQ) return {};

    state.evaluatorRetries++;
    state.previousQualities.push(evaluation.quality);
    state.previousFeedback.push(evaluation.feedback);

    const parts = [`Quality: ${evaluation.quality}/10.`];
    if (evaluation.issues.length > 0) parts.push(`Issues: ${evaluation.issues.join("; ")}.`);
    if (evaluation.feedback) parts.push(evaluation.feedback);
    if (!evaluation.tool_usage_adequate) parts.push("Use more tools to gather information.");
    parts.push(`Retry ${state.evaluatorRetries}/${state.maxRetries}. Please improve.`);

    return { continue: true, reason: parts.join(" ") };
  };
}
