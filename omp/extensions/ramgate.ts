// Routes RAM-heavy bash commands through ~/.local/bin/ramgate in every omp session.
// `/ramgate off|on|status` toggles it for the current session (persists across resume).
// @ts-nocheck
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// ramgate checks the same file via $PI_SESSION_ID, so manual `ramgate --` calls are skipped too.
const offDir = path.join(os.homedir(), ".local/state/ramgate/off");
// shortcut: matches common heavy launchers in command position only; anything else relies on RULES.md
// telling the model to wrap it. Extend the list when a missed tool shows up.
const HEAVY =
  /(?:^|[;&|(\n]\s*)(?:\w+=\S*\s+)*(?:sudo\s+)?(?:docker(?:-compose)?\s+(?:compose\s+)?(?:-\S+(?:\s+[^-\s]\S*)?\s+)*(?:up|run|build|start)\b|podman\s+(?:run|build)\b|cargo\s+(?:build|test|run|bench|install|clippy)\b|go\s+(?:build|test|run)\b|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:build|dev|start|test|serve|preview)\b|(?:npx|bunx|pnpm\s+exec)\s+(?:playwright|next|vite|vitest|jest|expo|tsc)\b|(?:\.\/)?(?:vitest|jest|playwright|pytest|gradlew?|mvn|flutter|emulator|next|vite|tsc|mypy)\b)/;

const offFile = ctx => {
  const id = ctx?.sessionManager?.getSessionId?.();
  return typeof id === "string" && id ? path.join(offDir, id) : undefined;
};
const isOff = ctx => {
  const f = offFile(ctx);
  return !!f && fs.existsSync(f);
};

export default function (pi) {
  pi.on("tool_call", async (event, ctx) => {
    const command = event.input?.command;
    if (event.toolName !== "bash" || typeof command !== "string") return;
    if (command.includes("ramgate") || !HEAVY.test(command) || isOff(ctx)) return;
    return { input: { ...event.input, command: `ramgate -- bash -c '${command.replaceAll("'", `'\\''`)}'` } };
  });

  pi.registerCommand("ramgate", {
    description: "RAM gate for heavy commands in this session: on | off | status",
    handler: async (args, ctx) => {
      const arg = String(args ?? "").trim();
      const f = offFile(ctx);
      if (!f) return ctx.ui.notify("ramgate: no session id", "warning");
      if (arg === "off") fs.mkdirSync(offDir, { recursive: true }), fs.writeFileSync(f, "");
      else if (arg === "on") fs.rmSync(f, { force: true });
      else if (arg && arg !== "status") return ctx.ui.notify("usage: /ramgate on|off|status", "warning");
      ctx.ui.notify(`ramgate: ${isOff(ctx) ? "OFF" : "ON"} for this session`, "info");
    },
  });
}
