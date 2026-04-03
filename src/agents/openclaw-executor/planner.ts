/**
 * Pre-execution planner for pi-agent-enhanced mode.
 *
 * Runs an LLM call BEFORE runEmbeddedAttempt() to produce a structured
 * execution plan, which gets injected into extraSystemPrompt so the
 * pi-agent sees it as part of its system context.
 */

import OpenAI from "openai";
import { z } from "zod";

export const plannerOutputSchema = z.object({
  relevancy: z.enum(["relevant", "not_relevant"]).default("relevant"),
  complexity: z.enum(["simple", "moderate", "complex"]).default("moderate"),
  detected_language: z.string().default("en"),
  approach: z.string().default(""),
  tool_strategy: z
    .array(
      z.object({
        step: z.string().default(""),
        tool: z.string().default(""),
        reason: z.string().default(""),
      }),
    )
    .default([]),
  recommended_tools: z.array(z.string()).default([]),
  confidence: z.number().default(7),
});

export type PlannerOutput = z.infer<typeof plannerOutputSchema>;

const PLANNER_SYSTEM = `You are a planning assistant for an autonomous AI agent.
Analyze the user's request and produce a structured execution plan.

Guidelines:
- "simple" = casual chat, greetings, simple factual questions (no tools needed)
- "moderate" = requires 1-3 tool calls, straightforward lookup or action
- "complex" = requires multiple tool calls, research, cross-referencing, or multi-step reasoning
- For casual greetings/thanks, set relevancy="relevant", complexity="simple", confidence=9
- Always detect the user's language from their message text`;

const JSON_SCHEMA = {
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
  required: [
    "relevancy",
    "complexity",
    "detected_language",
    "approach",
    "tool_strategy",
    "recommended_tools",
    "confidence",
  ],
  additionalProperties: false,
};

const DEFAULT_PLAN: PlannerOutput = {
  relevancy: "relevant",
  complexity: "moderate",
  detected_language: "en",
  approach: "Process the request using available tools.",
  tool_strategy: [],
  recommended_tools: [],
  confidence: 5,
};

/**
 * Format the plan as a system prompt injection block.
 */
export function formatPlanAsSystemPrompt(plan: PlannerOutput): string {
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

/**
 * Run the planner LLM call.
 */
export async function runPlanner(
  prompt: string,
  openaiApiKey: string,
  model = "gpt-4.1-mini",
): Promise<PlannerOutput> {
  const client = new OpenAI({ apiKey: openaiApiKey });
  const t0 = Date.now();

  try {
    const response = await client.responses.create({
      model,
      input: [
        { role: "developer", content: PLANNER_SYSTEM },
        { role: "user", content: `Analyze this user request and produce an execution plan:\n\n${prompt}` },
      ],
      text: {
        format: {
          type: "json_schema",
          name: "planner_output",
          schema: JSON_SCHEMA,
          strict: true,
        },
      },
    });

    const parsed = plannerOutputSchema.parse(JSON.parse(response.output_text));
    console.error(
      `[pi-agent-enhanced/planner] complexity=${parsed.complexity} lang=${parsed.detected_language} (${Date.now() - t0}ms)`,
    );
    return parsed;
  } catch (err) {
    console.error(
      `[pi-agent-enhanced/planner] Failed: ${err instanceof Error ? err.message : String(err)} (${Date.now() - t0}ms)`,
    );
    return { ...DEFAULT_PLAN };
  }
}
