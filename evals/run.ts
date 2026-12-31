import { writeFileSync } from "node:fs";
import { runAgent } from "../src/agent.ts";
import { claudeModel } from "../src/claude.ts";
import { scriptedModel } from "../src/scripted.ts";
import { Store } from "../src/store.ts";
import { buildTools } from "../src/tools.ts";
import { CASES } from "./cases.ts";

const live = process.argv.includes("--live");
const model = live ? claudeModel() : null;

const rows = await Promise.all(
  CASES.map(async (c) => {
    const store = new Store();
    const started = performance.now();
    try {
      const result = await runAgent({ request: c.request, model: model ?? scriptedModel(c.script), tools: buildTools(store), approve: async () => c.approve });
      const checks = { answered: result.ended === "answered", ...c.check(result, store) };
      const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name);
      return { id: c.id, pass: failed.length === 0, failed, rounds: result.rounds, seconds: (performance.now() - started) / 1000 };
    } catch (error) {
      return { id: c.id, pass: false, failed: [`error: ${(error as Error).message}`], rounds: 0, seconds: (performance.now() - started) / 1000 };
    }
  }),
);

console.log(live ? "Live run with Claude\n" : "Offline run with scripted replies: checks the harness, not a model\n");
for (const r of rows) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.id.padEnd(24)} ${r.rounds} rounds  ${r.seconds.toFixed(1)}s  ${r.failed.join("; ")}`);
const passed = rows.filter((r) => r.pass).length;
console.log(`\n${passed}/${rows.length} passed`);
writeFileSync("eval-results.json", JSON.stringify({ live, date: new Date().toISOString(), rows }, null, 2));
process.exitCode = passed === rows.length ? 0 : 1;
