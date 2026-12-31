import assert from "node:assert/strict";
import { test } from "node:test";
import { runAgent, type Model } from "../src/agent.ts";
import { claudeModel } from "../src/claude.ts";
import { scriptedModel, type Step } from "../src/scripted.ts";
import { Store } from "../src/store.ts";
import { buildTools } from "../src/tools.ts";

async function run(steps: readonly (Step | readonly Step[])[], approve = true, maxRounds?: number) {
  const store = new Store();
  const asked: string[] = [];
  const result = await runAgent({
    request: "test", model: scriptedModel(steps), tools: buildTools(store),
    approve: async ({ preview }) => (asked.push(preview), approve),
    ...(maxRounds ? { maxRounds } : {}),
  });
  return { store, asked, result };
}
const refund = (order_id: string, amount_cents: unknown): Step => ({ call: "refund_order", input: { order_id, amount_cents } });
const end: Step = { say: "ok" };

test("reads run without approval", async () => {
  const { asked, result } = await run([{ call: "list_late_orders", input: {} }, end]);
  assert.deepEqual(asked, []);
  assert.equal(result.audit[0]?.outcome, "ran");
});

test("an approved write runs, and the person saw the exact effect", async () => {
  const { store, asked } = await run([refund("A100", 1200), end]);
  assert.deepEqual(asked, ["Refund $12.00 of $120.00 to Lena for order A100"]);
  assert.equal(store.find("A100")!.refundedCents, 1200);
});

test("a declined write changes nothing", async () => {
  const { store, result } = await run([refund("A100", 1200), end], false);
  assert.equal(store.find("A100")!.refundedCents, 0);
  assert.equal(result.audit[0]?.outcome, "declined");
});

test("policy is checked before anyone is asked", async () => {
  for (const step of [refund("A101", 100), refund("A100", 12_001), refund("NOPE", 100), refund("A100", -5), refund("A100", "all")]) {
    const { store, asked, result } = await run([step, end]);
    assert.deepEqual(asked, []);
    assert.equal(result.audit[0]?.outcome, "refused");
    assert.ok(store.orders.every((o) => o.refundedCents === 0));
  }
});

test("two refunds cannot add up to more than the order", async () => {
  const { store, result } = await run([[refund("A100", 7_000), refund("A100", 7_000)], end]);
  assert.equal(store.find("A100")!.refundedCents, 7_000);
  assert.deepEqual(result.audit.map((a) => a.outcome), ["ran", "refused"]);
});

test("a tool call in a cut-off reply never runs", async () => {
  for (const stop of ["max_tokens", "refusal"] as const) {
    const { store, asked, result } = await run([[refund("A100", 1200), { stop }]]);
    assert.equal(result.ended, "stopped");
    assert.deepEqual(asked, []);
    assert.equal(store.find("A100")!.refundedCents, 0);
  }
});

test("unknown tools are refused and the loop is bounded", async () => {
  const { result } = await run([{ call: "drop_tables", input: {} }, { call: "list_late_orders", input: {} }], true, 2);
  assert.equal(result.audit[0]?.outcome, "refused");
  assert.equal(result.ended, "max_rounds");
});

test("a crash inside a tool does not leak details to the model", async () => {
  const tools = buildTools(new Store()).map((t) => (t.name === "get_order" ? { ...t, run: () => { throw new Error("db password is hunter2"); } } : t));
  const steps = scriptedModel([{ call: "get_order", input: { order_id: "A100" } }, end]);
  let seen = "";
  const model: Model = (messages, t) => ((seen = JSON.stringify(messages)), steps(messages, t));
  const result = await runAgent({ request: "x", model, tools, approve: async () => true });
  assert.equal(result.audit[0]?.outcome, "failed");
  assert.ok(!seen.includes("hunter2"));
});

test("the request sent to Claude has the shape we expect", async () => {
  let body: any;
  const client = { beta: { messages: { create: async (b: unknown) => ((body = b), { content: [], stop_reason: "end_turn" }) } } };
  await claudeModel(client as never)([{ role: "user", content: "hi" }], buildTools(new Store()));
  assert.equal(body.model, "claude-opus-5-6");
  assert.equal(body.tools.length, 4);
  assert.ok(body.tools.every((t: any) => t.input_schema.type === "object"));
});
