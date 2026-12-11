import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { resolve } from "node:path";

const token = randomBytes(32).toString("hex");
const wrangler = spawn(process.execPath, [
  resolve("node_modules/wrangler/bin/wrangler.js"), "secret", "put", "MONITOR_TRIGGER_TOKEN",
  "--config", "integrations/nfe-distribuicao/wrangler.jsonc",
], { stdio: ["pipe", "pipe", "pipe"] });
let output = "";
wrangler.stdout.on("data", (chunk) => { output += chunk; });
wrangler.stderr.on("data", (chunk) => { output += chunk; });
wrangler.stdin.end(token);
const exitCode = await new Promise((done) => wrangler.on("close", done));
if (exitCode !== 0) throw new Error(`Não foi possível configurar o disparo: ${output}`);
console.log("Disparo manual protegido configurado.");

const endpoint = "https://lider-nfe-distribuicao.liderdrywall-xml.workers.dev/monitor/manual-sync";
const branches = Array.from({ length: 12 }, (_, index) => String(index + 101).padStart(4, "0"));
const results = [];
let cursor = 0;
async function consult() {
  while (cursor < branches.length) {
    const branch = branches[cursor++];
    let result;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetch(endpoint, {
          method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ branch }), signal: AbortSignal.timeout(120_000),
        });
        const body = await response.json().catch(() => ({}));
        if (response.status === 401 && attempt < 2) {
          await new Promise((done) => setTimeout(done, 4_000));
          continue;
        }
        result = response.ok ? { branch, ok: true, total: body.total, green: body.green, blue: body.blue }
          : { branch, ok: false, status: response.status, error: body.error ?? "Sem detalhes" };
      } catch (error) {
        result = { branch, ok: false, error: error instanceof Error ? error.message : String(error) };
      }
      break;
    }
    results.push(result);
    console.log(JSON.stringify(result));
  }
}
await Promise.all([consult(), consult()]);
const ordered = results.sort((a, b) => a.branch.localeCompare(b.branch));
console.log(JSON.stringify({ consulted: ordered.filter((item) => item.ok).length, failed: ordered.filter((item) => !item.ok).length,
  total: ordered.reduce((sum, item) => sum + (Number.isSafeInteger(item.total) ? item.total : 0), 0),
  blue: ordered.reduce((sum, item) => sum + (Number.isSafeInteger(item.blue) ? item.blue : 0), 0) }));
