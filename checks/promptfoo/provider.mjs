// promptfoo custom provider for the examiner. The "prompt" is a case id; the provider runs
// that case against the build named by APP_PATH and MOLD_PATH and returns the verdict JSON.
// No model is called: promptfoo is used here as the examiner's test runner, report and repeat.
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HARNESS = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
let attempt = 0;
export default class ExaminerProvider {
  id() { return "harness-examiner"; }
  async callApi(prompt, context) {
    const caseId = context?.vars?.case_id ?? String(prompt).trim();
    const app = resolve(process.env.APP_PATH ?? join(HARNESS, "apps/refund-desk/app.ts"));
    const mold = resolve(process.env.MOLD_PATH ?? join(HARNESS, "molds/halden-v2.json"));
    const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", join(HARNESS, "checks/case-cli.ts"), app, mold, caseId, String(attempt++)], { cwd: HARNESS, encoding: "utf8", timeout: 60000 });
    if (!r.stdout.trim()) return { error: `case ${caseId} gave no verdict: ${String(r.stderr).slice(-400)}` };
    return { output: r.stdout.trim() };
  }
}
