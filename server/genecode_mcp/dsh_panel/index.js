// DeepSeek Harness host plugin. The renderer uses owner-only Fetch routes.
// A private child handles UI operations with the same allowlist as Companion.
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";

export const name = "genecode-panel";
export const inject = ["connection"];

function editor(config) {
  const pending = new Map();
  let counter = 0;
  let current;
  function connect() {
    const child = spawn(config.python, [
      "-I", "-m", "genecode_mcp.panel", "--root", config.project, "--data-dir", config.dataDir
    ], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    current = child;
    const dispose = () => {
      if (current !== child) return;
      current = undefined;
      child.kill();
      for (const task of pending.values()) task.reject(new Error("Editor stopped"));
      pending.clear();
    };
    child.once("error", dispose);
    child.once("close", dispose);
    child.stdin.on("error", dispose);
    const lines = createInterface({ input: child.stdout });
    lines.on("line", line => {
      try {
        const { id, result } = JSON.parse(line);
        pending.get(id)?.resolve(result);
        pending.delete(id);
      } catch { dispose(); }
    });
    return child;
  }
  return {
    async call({ name, arguments: args }) {
      if (!/^app_[a-z_]+$/.test(name) || pending.size >= 32) throw new Error("Invalid editor request");
      const child = current ?? connect();
      const id = ++counter;
      let timeout;
      try {
        return await new Promise((resolve, reject) => {
          pending.set(id, { resolve, reject });
          timeout = setTimeout(() => reject(new Error("Editor took too long")), 30000);
          child.stdin.write(JSON.stringify({ id, name, arguments: args ?? {} }) + "\n");
        });
      } finally {
        clearTimeout(timeout);
        pending.delete(id);
      }
    },
    close() { current?.stdin.end(); }
  };
}

export function apply(ctx, config) {
  const worker = editor(config);
  ctx.effect(() => () => worker.close());
  const requests = new Map();
  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    const id = exec.agent?.session?.id;
    if (id && !result.isError && decision.kind === "accept" &&
        /^mcp__genecode__genecode_(open|view|propose_patch)$/.test(exec.name)) {
      requests.set(id, { time: Date.now(), id: exec.callId });
      if (requests.size > 100) requests.delete(requests.keys().next().value);
    }
    return decision;
  });

  // connection.fetch enforces the host's owner session and origin checks. Never
  // expose these endpoints on webServer directly or to MCP tool discovery.
  ctx.connection.fetch.register({
    path: "/api/genecode/panel", methods: ["POST"], requestBody: "buffered",
    async fetch(request) {
      const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
      if (request.headers.get("X-GeneCode-Panel") !== "1") return new Response(null, { status: 403 });
      try {
        const data = await request.json();
        if (data.action === "intent") {
          const intent = requests.get(data.sessionId);
          return Response.json({ id: intent && Date.now() - intent.time < 30000 ? intent.id : null }, { headers });
        }
        if (data.action === "bundle") {
          // Use the same native preference as the other hosts before the iframe paints.
          let html = await readFile(new URL("../ui_dist/app.html", import.meta.url), "utf8");
          const state = await worker.call({ name: "app_language", arguments: {} });
          const { preference, system } = state.structuredContent ?? {};
          if (["system", "en", "zh"].includes(preference)) {
            const os = ["zh", "en"].includes(system) ? system : "";
            html = html.replace("<head>", `<head><meta name="genecode-language" content="${preference}" data-system="${os}">`);
          }
          return new Response(html, { headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });
        }
        if (data.action === "call") return Response.json(await worker.call(data), { headers });
      } catch { return new Response(null, { status: 502 }); }
      return new Response(null, { status: 400 });
    }
  });
}
