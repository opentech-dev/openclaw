/**
 * pi-agent-enhanced — barrel export.
 *
 * Wraps OpenClaw's default pi-coding-agent executor with our planner
 * (pre-execution) and evaluator (post-execution) nodes.
 *
 * Flow:
 *   Planner LLM → inject plan into extraSystemPrompt
 *   → runEmbeddedAttempt() (pi-agent, unchanged)
 *   → Evaluator LLM on assistantTexts
 *   → if quality < threshold && retries left: re-run with feedback
 *   → else: return result
 */

export { runPlanner, formatPlanAsSystemPrompt, type PlannerOutput } from "./planner.js";
export {
  runEvaluator,
  QUALITY_THRESHOLD,
  type EvaluatorOutput,
  type EvaluatorDecision,
} from "./evaluator.js";
