import { createInterface } from "node:readline/promises";
import { runAgent } from "./agent.ts";
import { claudeModel } from "./claude.ts";
import { scriptedModel } from "./scripted.ts";
import { Store } from "./store.ts";
import { buildTools } from "./tools.ts";

const args = process.argv.slice(2);
const offline = args.includes("--offline");
const request = args.filter((a) => a !== "--offline").join(" ") || "Order A100 is late. Refund 10% and let the customer know.";

const model = offline
  ? scriptedModel([
      { call: "get_order", input: { order_id: "A100" } },
      { call: "refund_order", input: { order_id: "A100", amount_cents: 1200 } },
      { call: "message_customer", input: { order_id: "A100", text: "Sorry your order is late. We have looked into it and will keep you posted." } },
      { say: "That is the end of the offline script. The audit log below shows what ran." },
    ])
  : claudeModel();

const terminal = createInterface({ input: process.stdin, output: process.stdout });
console.log(`Request: ${offline ? "Order A100 is late. Refund 10% and let the customer know. (offline script)" : request}\n`);
try {
  const result = await runAgent({
    request, model, tools: buildTools(new Store()),
    approve: async ({ preview }) => /^y(es)?$/i.test((await terminal.question(`APPROVE? ${preview} [y/N] `)).trim()),
  });
  console.log(`\n${result.answer}\n\nAudit log:`);
  for (const a of result.audit) console.log(`  ${a.outcome.padEnd(8)} ${a.tool} ${JSON.stringify(a.input)}`);
} finally {
  terminal.close();
}
