import fs from "node:fs";
import type { AgentRequest, AgentResponse } from "../types.ts";

const raw = fs.readFileSync(0, "utf8");
const request = JSON.parse(raw) as AgentRequest;
const role = process.argv[2] ?? request.role;

let response: AgentResponse;
if (role === "critic") {
  const { runCritic } = await import("../critic.ts");
  response = runCritic(request);
} else if (role === "verify") {
  const { runVerifier } = await import("../verifier.ts");
  response = runVerifier(request);
} else {
  const { runDeterministic } = await import("./deterministic.ts");
  response = runDeterministic(role, request);
}
response.pid = process.pid;
process.stdout.write(JSON.stringify(response));
