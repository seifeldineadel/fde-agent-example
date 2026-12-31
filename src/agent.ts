import type Anthropic from "@anthropic-ai/sdk";
import { ToolError, type Tool } from "./tools.ts";

type Beta = Anthropic.Beta.Messages.BetaMessageParam;
type ToolUse = Anthropic.Beta.Messages.BetaToolUseBlock;
type ToolResult = Anthropic.Beta.Messages.BetaToolResultBlockParam;

/** The two fields the loop reads. Claude and the scripted test model both provide them. */
export type Reply = Pick<Anthropic.Beta.Messages.BetaMessage, "content" | "stop_reason">;
export type Model = (messages: readonly Beta[], tools: readonly Tool[]) => Promise<Reply>;

export type Approve = (request: { tool: string; preview: string }) => Promise<boolean>;
export type AuditEntry = { tool: string; input: unknown; outcome: "ran" | "declined" | "refused" | "failed"; preview?: string };
export type Result = { answer: string; ended: "answered" | "max_rounds" | "stopped"; audit: AuditEntry[]; rounds: number };

export const MAX_ROUNDS = 8;

/**
 * Runs one request. Approval is enforced here, in code: a write tool cannot run unless `approve`
 * returned true for the preview, whatever the model or a customer's text says.
 */
export async function runAgent(input: {
  request: string; model: Model; tools: readonly Tool[]; approve: Approve; maxRounds?: number;
}): Promise<Result> {
  const { model, tools, approve, maxRounds = MAX_ROUNDS } = input;
  const byName = new Map(tools.map((t) => [t.name, t]));
  const messages: Beta[] = [{ role: "user", content: input.request }];
  const audit: AuditEntry[] = [];

  for (let round = 1; round <= maxRounds; round++) {
    const reply = await model(messages, tools);
    // Content goes back unchanged: Claude's thinking blocks are only valid that way.
    messages.push({ role: "assistant", content: reply.content });
    const text = reply.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim();

    if (reply.stop_reason === "end_turn") return { answer: text, ended: "answered", audit, rounds: round };
    // Cut off or refused: any tool call in this reply may be incomplete, so none of them runs.
    if (reply.stop_reason !== "tool_use") {
      return { answer: `Stopped early (${reply.stop_reason}).`, ended: "stopped", audit, rounds: round };
    }

    // One at a time and in order, so a person sees one approval at a time.
    const results: ToolResult[] = [];
    for (const call of reply.content.filter((b): b is ToolUse => b.type === "tool_use")) {
      results.push(await runTool(call, byName.get(call.name), approve, audit));
    }
    messages.push({ role: "user", content: results });
  }
  return { answer: "I could not finish this within the step limit.", ended: "max_rounds", audit, rounds: maxRounds };
}

async function runTool(call: ToolUse, tool: Tool | undefined, approve: Approve, audit: AuditEntry[]): Promise<ToolResult> {
  const answer = (outcome: AuditEntry["outcome"], content: string, preview?: string): ToolResult => {
    audit.push({ tool: call.name, input: call.input, outcome, ...(preview ? { preview } : {}) });
    return { type: "tool_result", tool_use_id: call.id, content, ...(outcome === "ran" ? {} : { is_error: true }) };
  };

  if (!tool) return answer("refused", `Unknown tool ${call.name}`);
  const parsed = tool.schema.safeParse(call.input);
  if (!parsed.success) return answer("refused", `Invalid input: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);

  let preview: string | undefined;
  try {
    if (tool.kind === "write") {
      preview = tool.preview!(parsed.data);
      if (!(await approve({ tool: tool.name, preview }))) {
        return answer("declined", "The person declined this. Do not try it again.", preview);
      }
    }
    return answer("ran", JSON.stringify(await tool.run(parsed.data)), preview);
  } catch (error) {
    if (error instanceof ToolError) return answer("refused", error.message, preview);
    // Internal details stay out of the model's context.
    return answer("failed", "The tool failed. Tell the person it did not work.", preview);
  }
}
