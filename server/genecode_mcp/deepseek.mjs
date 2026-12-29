// DeepSeek Harness Cordis plugin. No extra npm packages, shell or network.
import { spawn } from "node:child_process";

export const name = "genecode-selection";
export const inject = ["workingDirectory"];

function quote(config, cwd, prompt) {
  return new Promise((resolve) => {
    const child = spawn(config.python, [
      "-I", "-m", "genecode_mcp.prompt_hook", "--data-dir", config.dataDir, "--project", config.project,
    ], { timeout: 2000, stdio: ["pipe", "pipe", "ignore"] });
    let output = "";
    child.stdout.on("data", chunk => { output += chunk; });
    child.on("error", () => resolve(""));
    child.stdin.on("error", () => resolve(""));
    child.on("close", () => {
      try { resolve(JSON.parse(output).hookSpecificOutput?.additionalContext || ""); }
      catch { resolve(""); }
    });
    child.stdin.end(JSON.stringify({ hook_event_name: "UserPromptSubmit", cwd, prompt }));
  });
}

export function apply(ctx, config) {
  ctx.on("agent/pre-step", async ({ agent, messages, signal }, next) => {
    if (!messages.length) return next();
    const prompt = messages.flatMap(m => m.content).filter(b => b.type === "text").map(b => b.text).join("\n");
    // An explicit draft chip already identifies a frozen selection. Never add a newer quote.
    if (/genecode_read_state\(reference_id='ref-[a-f0-9]{32}'\)/.test(prompt)) return next();
    if (!/选区|选中|这段|gene\s*code|基因编辑器|selection/i.test(prompt)) return next();
    const text = await quote(config, await ctx.workingDirectory.ensure(agent, signal), prompt);
    const result = await next();
    if (!text || result.kind !== "enter") return result;
    // Keep the user's message unchanged. Add a dedicated user data block for this turn.
    const data = { role: "user", content: [{ type: "text", text }], source: { type: "system", name: "genecode" } };
    return { ...result, messages: [...result.messages, data] };
  });
}
