/**
 * Prompt templates for planner and evaluator hooks (OpenClaw variant).
 */

export const PLANNER_SYSTEM_PROMPT = `You are a planning assistant for an autonomous AI agent.
Analyze the user's request and produce a structured execution plan.

Guidelines:
- "simple" = casual chat, greetings, simple factual questions (no tools needed)
- "moderate" = requires 1-3 tool calls, straightforward lookup or action
- "complex" = requires multiple tool calls, research, cross-referencing, or multi-step reasoning
- For casual greetings/thanks, set relevancy="relevant", complexity="simple", confidence=9
- Always detect the user's language from their message text`;

export function buildPlannerUserMessage(prompt: string): string {
  return `Analyze this user request and produce an execution plan:\n\n${prompt}`;
}

export const EVALUATOR_SYSTEM_PROMPT = `You are a quality evaluator for an autonomous AI agent's responses.
Given the agent's answer, the original request, and the tools used, assess the response quality.

Scoring guide:
- 9-10: Correct, complete, well-formatted
- 7-8: Mostly correct, minor issues
- 5-6: Partially correct, missing info
- 3-4: Mostly incorrect
- 1-2: Completely wrong or empty

Important:
- If technical limitation, set is_technical_limitation=true, quality >= 5
- If tools not used when needed, set tool_usage_adequate=false
- Do NOT penalize for extra correct information`;

export function buildEvaluatorUserMessage(
  originalPrompt: string,
  agentAnswer: string,
  toolSummary: string,
  previousFeedback: string[],
): string {
  let msg = `## Original Request\n${originalPrompt}\n\n## Agent's Response\n${agentAnswer}\n\n## Tools Used\n${toolSummary}`;
  if (previousFeedback.length > 0) {
    msg += `\n\n## Previous Feedback (iteration ${previousFeedback.length})\n`;
    for (let i = 0; i < previousFeedback.length; i++) {
      msg += `\nIteration ${i + 1}: ${previousFeedback[i]}`;
    }
    msg += "\n\nEvaluate the current response. If quality unchanged, this may be the agent's best.";
  }
  return msg;
}
