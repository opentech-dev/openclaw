/**
 * Post-execution evaluator for pi-agent-enhanced mode.
 *
 * Runs an LLM call AFTER runEmbeddedAttempt() returns to assess the
 * quality of the agent's response. If quality is below threshold,
 * returns feedback that gets injected into the next attempt's
 * extraSystemPrompt to guide improvement.
 */

import OpenAI from "openai";
import { z } from "zod";

export const evaluatorOutputSchema = z.object({
  quality: z.number().default(7),
  issues: z.array(z.string()).default([]),
  feedback: z.string().default(""),
  reasoning: z.string().default(""),
  confidence: z.number().default(0.8),
  is_technical_limitation: z.boolean().default(false),
  tool_usage_adequate: z.boolean().default(true),
});

export type EvaluatorOutput = z.infer<typeof evaluatorOutputSchema>;

const EVALUATOR_SYSTEM = `You are a quality evaluator for an autonomous AI agent's responses.
Given the agent's answer and the original request, assess the response quality.

Scoring guide:
- 9-10: Correct, complete, well-formatted
- 7-8: Mostly correct, minor issues
- 5-6: Partially correct, missing info
- 3-4: Mostly incorrect
- 1-2: Completely wrong or empty

Important:
- If the answer cannot be improved due to a technical limitation, set is_technical_limitation=true, quality >= 5
- Do NOT penalize for extra correct information beyond what was asked
- If the agent used no tools when the task required them, set tool_usage_adequate=false`;

const JSON_SCHEMA = {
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
  required: [
    "quality",
    "issues",
    "feedback",
    "reasoning",
    "confidence",
    "is_technical_limitation",
    "tool_usage_adequate",
  ],
  additionalProperties: false,
};

export const QUALITY_THRESHOLD = 7;
const TECH_LIMIT_CONFIDENCE = 0.7;

export interface EvaluatorDecision {
  shouldRetry: boolean;
  evaluation: EvaluatorOutput;
  feedbackForRetry: string;
}

/**
 * Run the evaluator LLM call and decide whether to retry.
 */
export async function runEvaluator(params: {
  originalPrompt: string;
  agentAnswer: string;
  previousFeedback: string[];
  previousQualities: number[];
  openaiApiKey: string;
  model?: string;
}): Promise<EvaluatorDecision> {
  const { originalPrompt, agentAnswer, previousFeedback, previousQualities, openaiApiKey } = params;
  const model = params.model ?? "gpt-4.1-mini";
  const client = new OpenAI({ apiKey: openaiApiKey });
  const t0 = Date.now();

  if (!agentAnswer.trim()) {
    return {
      shouldRetry: true,
      evaluation: {
        quality: 1,
        issues: ["Empty response"],
        feedback: "The response was empty.",
        reasoning: "Agent produced no output.",
        confidence: 1.0,
        is_technical_limitation: false,
        tool_usage_adequate: false,
      },
      feedbackForRetry: "Your previous response was empty. Please provide a substantive answer.",
    };
  }

  let userMsg = `## Original Request\n${originalPrompt}\n\n## Agent's Response\n${agentAnswer}`;
  if (previousFeedback.length > 0) {
    userMsg += `\n\n## Previous Evaluations (iteration ${previousFeedback.length})`;
    for (let i = 0; i < previousFeedback.length; i++) {
      userMsg += `\nIteration ${i + 1}: ${previousFeedback[i]}`;
    }
    userMsg += "\n\nIf quality is unchanged from previous iterations, this may be the agent's best effort.";
  }

  let evaluation: EvaluatorOutput;
  try {
    const response = await client.responses.create({
      model,
      input: [
        { role: "developer", content: EVALUATOR_SYSTEM },
        { role: "user", content: userMsg },
      ],
      text: {
        format: {
          type: "json_schema",
          name: "evaluator_output",
          schema: JSON_SCHEMA,
          strict: true,
        },
      },
    });
    evaluation = evaluatorOutputSchema.parse(JSON.parse(response.output_text));
    console.error(
      `[pi-agent-enhanced/evaluator] quality=${evaluation.quality} confidence=${evaluation.confidence} (${Date.now() - t0}ms)`,
    );
  } catch (err) {
    console.error(
      `[pi-agent-enhanced/evaluator] Failed: ${err instanceof Error ? err.message : String(err)} (${Date.now() - t0}ms)`,
    );
    return {
      shouldRetry: false,
      evaluation: {
        quality: 7,
        issues: [],
        feedback: "",
        reasoning: "Evaluator call failed, accepting response.",
        confidence: 0.5,
        is_technical_limitation: false,
        tool_usage_adequate: true,
      },
      feedbackForRetry: "",
    };
  }

  if (evaluation.quality >= QUALITY_THRESHOLD) {
    return { shouldRetry: false, evaluation, feedbackForRetry: "" };
  }

  if (evaluation.is_technical_limitation && evaluation.confidence >= TECH_LIMIT_CONFIDENCE) {
    return { shouldRetry: false, evaluation, feedbackForRetry: "" };
  }

  // Loop-breaking: if quality hasn't improved, don't retry
  const lastQ = previousQualities[previousQualities.length - 1];
  if (lastQ !== undefined && evaluation.quality <= lastQ) {
    console.error(
      `[pi-agent-enhanced/evaluator] Quality stagnant (${evaluation.quality} <= ${lastQ}), accepting`,
    );
    return { shouldRetry: false, evaluation, feedbackForRetry: "" };
  }

  const parts = [`Quality: ${evaluation.quality}/10.`];
  if (evaluation.issues.length > 0) parts.push(`Issues: ${evaluation.issues.join("; ")}.`);
  if (evaluation.feedback) parts.push(evaluation.feedback);
  if (!evaluation.tool_usage_adequate) parts.push("Use more tools to gather information.");

  return {
    shouldRetry: true,
    evaluation,
    feedbackForRetry: parts.join(" "),
  };
}
