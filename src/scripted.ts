import type { Model, Reply } from "./agent.ts";

/**
 * A stand-in model that replays fixed steps, for tests and the offline demo. It exercises the
 * loop, the approval gate and the tools. It says nothing about how well a real model behaves.
 */
export type Step = { say: string } | { call: string; input: unknown } | { stop: NonNullable<Reply["stop_reason"]> };

export function scriptedModel(steps: readonly (Step | readonly Step[])[]): Model {
  let turn = 0;
  let id = 0;
  return async () => {
    const step = steps[turn++];
    if (!step) throw new Error("The script has no more steps");
    const parts = (Array.isArray(step) ? step : [step]) as Step[];
    const content = parts.flatMap((p): object[] => {
      if ("say" in p) return [{ type: "text", text: p.say, citations: null }];
      if ("call" in p) return [{ type: "tool_use", id: `call_${++id}`, name: p.call, input: p.input }];
      return [];
    }) as unknown as Reply["content"];
    const stop = parts.find((p): p is Extract<Step, { stop: unknown }> => "stop" in p)?.stop;
    return { content, stop_reason: stop ?? (parts.some((p) => "call" in p) ? "tool_use" : "end_turn") };
  };
}
