import { spawnSync } from "node:child_process";

export interface HttpJsonResult {
  status: number;
  text: string;
  error?: string;
}

const SCRIPT = `
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const req = JSON.parse(Buffer.concat(chunks).toString("utf8"));
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), req.timeoutMs ?? 20000);
try {
  const response = await fetch(req.url, {
    method: "POST",
    headers: req.headers,
    body: JSON.stringify(req.body),
    signal: controller.signal,
  });
  const text = await response.text();
  process.stdout.write(JSON.stringify({ status: response.status, text }));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stdout.write(JSON.stringify({ status: 0, text: "", error: message }));
} finally {
  clearTimeout(timer);
}
`;

/** POST JSON from a short-lived Node process so callers can stay synchronous. The key travels on stdin, not argv. */
export function postJsonSync(url: string, body: unknown, headers: Record<string, string>, timeoutMs: number): HttpJsonResult {
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", SCRIPT], {
    input: JSON.stringify({ url, body, headers, timeoutMs }),
    encoding: "utf8",
    timeout: timeoutMs + 3000,
    env: { ...process.env, NODE_NO_WARNINGS: "1" },
    maxBuffer: 2_000_000,
  });
  if (result.error) {
    return { status: 0, text: "", error: result.error.message };
  }
  const stdout = (result.stdout ?? "").trim();
  if (!stdout) {
    return { status: 0, text: "", error: (result.stderr ?? "").trim() || "模型请求没有返回内容" };
  }
  try {
    const parsed = JSON.parse(stdout) as HttpJsonResult;
    return { status: parsed.status ?? 0, text: parsed.text ?? "", error: parsed.error };
  } catch {
    return { status: 0, text: "", error: "模型响应不是 JSON" };
  }
}
