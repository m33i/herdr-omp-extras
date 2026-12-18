// Shows omp's running subagents in herdr's sidebar, under their session.
// Herdr app: each subagent is a helper terminal of this one (`hc run --parent`), which Herdr's own
// sidebar nests under the agent; clicking it shows the subagent's tool calls.
// Herdr TUI: pane tokens subN = name, subNk = type, subNd = current tool, submore = "+N more".
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROWS = 4;
const ROW_MAX = 80; // herdr's token limit
const TOKENS = [...Array(ROWS)].flatMap((_, i) => ["", "k", "d"].map(p => `sub${i + 1}${p}`)).concat("submore");

// Fields shown for a tool call, best first (`i` = omp's stated intent).
// Never a full command or url (secrets): a command shows only its program name.
const DETAIL_KEYS = ["i", "description", "file_path", "pattern", "path", "query"];

type Ctx = { agent?: { kind?: string; id?: string; name?: string } };
type Event = { toolName?: string; input?: Record<string, unknown> };
type Api = { on: (event: string, handler: (event: Event, ctx: Ctx) => unknown) => void };
type Sub = { name: string; type: string; started: number; doing: string; log?: string; terminal?: Promise<string> };

const clip = (s: string) => {
    s = s.split(/\s+/).filter(Boolean).join(" ");
    return s.length <= ROW_MAX ? s : `${s.slice(0, ROW_MAX - 1)}…`;
};

function detail(input: Record<string, unknown> = {}): string {
    for (const key of DETAIL_KEYS) {
        const v = input[key];
        if (typeof v === "string" && v.trim()) return key.endsWith("path") ? path.basename(v.replace(/\/+$/, "")) : v;
    }
    const words = typeof input.command === "string" ? input.command.trim().split(/\s+/) : [];
    const program = words.find(w => !/^[A-Za-z_]\w*=/.test(w)) ?? "";
    return /^[\w./+-]+$/.test(program) ? path.basename(program) : "";
}

// omp runs subagents in-process and calls this factory once per session: share one list.
const g = globalThis as { __herdrSubagents?: { subs: Map<string, Sub>; queue: Promise<unknown>; seq: bigint } };
const state = (g.__herdrSubagents ??= { subs: new Map(), queue: Promise.resolve(), seq: 0n });

// Runs one command after the previous ones, never blocking the agent; failures give "" (it's only the sidebar).
function run(bin: string, args: string[]): Promise<string> {
    const next = state.queue.then(() => {
        const { promise, resolve } = Promise.withResolvers<string>();
        let out = "";
        const child = spawn(bin, args, { stdio: ["ignore", "pipe", "ignore"] });
        const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
        child.stdout.on("data", d => { out += d; });
        child.on("error", () => { clearTimeout(timer); resolve(""); });
        child.on("close", code => { clearTimeout(timer); resolve(code === 0 ? out : ""); });
        return promise;
    });
    state.queue = next;
    return next;
}

// --- Herdr app (herdr-core) ---
const APP_TERMINAL = process.env.HC_TERMINAL_ID;

// The helper shows the working spinner (OSC 7501) and the log, and ends with this omp even if it crashes.
const HELPER = `printf '\\033]7501;state=working\\007'; tail -n +1 -f "$1" & t=$!
while kill -0 "$2" 2>/dev/null; do sleep 2; done; kill $t; rm -f "$1"`;

async function startHelper(sub: Sub, id: string): Promise<string> {
    // hc names: 1-32 of a-z 0-9 - _, unique among live terminals.
    const slug = sub.name.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 27) || "agent";
    sub.log = path.join(os.tmpdir(), `omp-subagent-${process.pid}-${id.replace(/[^\w.-]+/g, "_")}.log`);
    fs.writeFileSync(sub.log, `${sub.name}${sub.type !== sub.name ? ` · ${sub.type}` : ""}\n`, { mode: 0o600 });
    for (const name of [slug, `${slug}-${Math.random().toString(36).slice(2, 6)}`]) {
        const out = await run("hc", ["run", "--bg", "--json", "--no-notify", "--rm", "--name", name, "--parent", APP_TERMINAL!,
            "--", "sh", "-c", HELPER, "sh", sub.log, String(process.pid)]);
        try { return JSON.parse(out).address ?? ""; } catch { /* name taken: try the other one */ }
    }
    return "";
}

function stopHelper(sub: Sub) {
    sub.terminal?.then(address => address && run("hc", ["kill", address]))
        .finally(() => sub.log && fs.rm(sub.log, { force: true }, () => {}));
}

// --- Herdr TUI: tokens drawn by [ui.sidebar.agents] rows ---
function tokens(): Record<string, string> {
    const subs = [...state.subs.values()].sort((a, b) => a.started - b.started);
    const visible = subs.slice(0, ROWS), hidden = subs.length - ROWS;
    const shown: Record<string, string> = {};
    visible.forEach((s, i) => {
        const n = i + 1, last = n === visible.length && hidden <= 0;
        shown[`sub${n}`] = clip(`${last ? "└─" : "├─"} ${s.name}`);
        if (s.name !== s.type) shown[`sub${n}k`] = clip(s.type);
        if (s.doing) shown[`sub${n}d`] = clip(s.doing);
    });
    if (hidden > 0) shown.submore = `└─ +${hidden} more`;
    return shown;
}

function reportTui(): Promise<unknown> {
    const shown = tokens();

    // herdr ignores a seq lower than the last one; nanoseconds keep it growing across restarts
    const now = BigInt(Date.now()) * 1_000_000n;
    state.seq = now > state.seq ? now : state.seq + 1n;
    const args = ["pane", "report-metadata", process.env.HERDR_PANE_ID!, "--source", "herdr-subagents", "--seq", String(state.seq)];
    for (const t of TOKENS) args.push(...(t in shown ? ["--token", `${t}=${shown[t]}`] : ["--clear-token", t]));
    return run(process.env.HERDR_BIN_PATH || "herdr", args);
}

export default function herdrSubagents(pi: Api) {
    // OMPCODE=1: an omp started from another omp's shell shares its terminal; leave the parent's list alone.
    if (process.env.OMPCODE === "1" || !(APP_TERMINAL || (process.env.HERDR_ENV === "1" && process.env.HERDR_PANE_ID))) return;
    const isSub = (ctx: Ctx) => ctx?.agent?.kind === "sub";
    const clear = () => {
        if (APP_TERMINAL) state.subs.forEach(stopHelper);
        state.subs.clear();
        return APP_TERMINAL ? state.queue : reportTui();
    };
    const stop = (ctx: Ctx) => {
        const sub = state.subs.get(String(ctx.agent?.id));
        if (!sub) return undefined;
        state.subs.delete(String(ctx.agent?.id));
        if (!APP_TERMINAL) return reportTui();
        stopHelper(sub);
        return state.queue;
    };

    // A new main session clears rows left by a crashed one.
    pi.on("session_start", (_e, ctx) => { if (!isSub(ctx)) clear(); });
    pi.on("session_switch", (_e, ctx) => { if (!isSub(ctx)) clear(); });
    pi.on("agent_start", (_e, ctx) => {
        if (!isSub(ctx)) return;
        const id = String(ctx.agent?.id), old = state.subs.get(id);
        if (old && APP_TERMINAL) return; // already has its helper

        // Nested ids are "Parent.Child": show the child's name.
        const sub: Sub = { name: id.split(".").pop() || "agent", type: ctx.agent?.name || "agent", started: old?.started ?? Date.now(), doing: "" };
        state.subs.set(id, sub);
        if (APP_TERMINAL) sub.terminal = startHelper(sub, id);
        else reportTui();
    });
    pi.on("agent_end", async (_e, ctx) => { if (isSub(ctx)) await stop(ctx); });

    // Covers subagents killed without agent_end.
    pi.on("session_shutdown", async (_e, ctx) => { await (isSub(ctx) ? stop(ctx) : clear()); });
    pi.on("tool_call", (event, ctx) => {
        const sub = isSub(ctx) ? state.subs.get(String(ctx.agent?.id)) : undefined;
        if (!sub) return undefined; // main session, or a subagent that already stopped
        const what = detail(event?.input);
        sub.doing = what ? `${event?.toolName ?? ""}: ${what}` : event?.toolName ?? "";
        if (!APP_TERMINAL) reportTui();
        else if (sub.log) fs.appendFile(sub.log, `${clip(sub.doing)}\n`, () => {});
        return undefined;
    });
}
