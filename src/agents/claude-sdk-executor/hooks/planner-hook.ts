/**
 * UserPromptSubmit hook — planner for OpenClaw's Claude SDK executor.
 *
 * Uses OpenAI API directly (no LangChain — keeping it lightweight).
 */

import OpenAI from "openai";
import type { HookSessionState, PlannerOutput } from "./types.js";
import { plannerOutputSchema } from "./types.js";
import { PLANNER_SYSTEM_PROMPT, buildPlannerUserMessage } from "./prompts.js";

const DEFAULT_PLAN: PlannerOutput = {
  relevancy: "relevant",
  complexity: "moderate",
  detected_language: "en",
  approach: "Process the request using available tools.",
  tool_strategy: [],
  recommended_tools: [],
  confidence: 5,
};

function formatPlanAsContext(plan: PlannerOutput): string {
  const lines = [
    "## Planning Assessment",
    `- Relevancy: ${plan.relevancy}`,
    `- Complexity: ${plan.complexity}`,
    `- Language: ${plan.detected_language}`,
    `- Confidence: ${plan.confidence}/10`,
    `- Approach: ${plan.approach}`,
  ];

  if (plan.tool_strategy.length > 0) {
    lines.push("", "### Execution Strategy");
    for (const step of plan.tool_strategy) {
      lines.push(`${step.step}: Use \`${step.tool}\` — ${step.reason}`);
    }
  }
  if (plan.recommended_tools.length > 0) {
    lines.push("", `### Recommended Tools: ${plan.recommended_tools.join(", ")}`);
  }
  if (plan.detected_language !== "en") {
    lines.push("", "### Language Directive", `Respond in ${plan.detected_language}.`);
  }
  return lines.join("\n");
}

export function createPlannerHook(
  state: HookSessionState,
  openaiApiKey: string,
  model = "gpt-4.1-mini",
) {
  const client = new OpenAI({ apiKey: openaiApiKey });
  const jsonSchema = {
    type: "object" as const,
    properties: {
      relevancy: { type: "string", enum: ["relevant", "not_relevant"] },
      complexity: { type: "string", enum: ["simple", "moderate", "complex"] },
      detected_language: { type: "string" },
      approach: { type: "string" },
      tool_strategy: {
        type: "array",
        items: {
          type: "object",
          properties: {
            step: { type: "string" },
            tool: { type: "string" },
            reason: { type: "string" },
          },
          required: ["step", "tool", "reason"],
          additionalProperties: false,
        },
      },
      recommended_tools: { type: "array", items: { type: "string" } },
      confidence: { type: "number" },
    },
    required: ["relevancy", "complexity", "detected_language", "approach", "tool_strategy", "recommended_tools", "confidence"],
    additionalProperties: false,
  };

  return async (input: unknown, _toolUseId: unknown, _context: unknown) => {
    const promptInput = input as { prompt: string };
    console.error(`[planner-hook] Planning (${promptInput.prompt.length} chars)...`);
    const t0 = Date.now();

    let plan: PlannerOutput;
    try {
      const response = await client.responses.create({
        model,
        input: [
          { role: "developer", content: PLANNER_SYSTEM_PROMPT },
          { role: "user", content: buildPlannerUserMessage(promptInput.prompt) },
        ],
        text: { format: { type: "json_schema", name: "planner_output", schema: jsonSchema, strict: true } },
      });
      const parsed = plannerOutputSchema.parse(JSON.parse(response.output_text));
      plan = parsed;
      console.error(`[planner-hook] complexity=${plan.complexity} lang=${plan.detected_language} (${Date.now() - t0}ms)`);
    } catch (err) {
      console.error(`[planner-hook] Failed: ${err instanceof Error ? err.message : String(err)}`);
      plan = { ...DEFAULT_PLAN };
    }

    state.plan = plan;
    state.complexity = plan.complexity;

    return {
      hookSpecificOutput: {
        hookEventName: "UserPromptSubmit",
        additionalContext: formatPlanAsContext(plan),
      },
    };
  };
}
