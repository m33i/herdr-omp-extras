// Quota left for the active model's provider, as bars in omp's status line:
// 5h ███████░ 89% 3h6m · 7d ░░░░░░░░ 1% 1d16h
// Data comes from `omp usage --json` (omp's own usage reports), so no credentials are touched here.
import { execFile } from "node:child_process";

const REFRESH_MS = 60_000;
const BAR = 8;

type Limit = { window?: { durationMs?: number; label?: string; resetsAt?: number }; amount?: { remainingFraction?: number } };
type Report = { provider: string; limits?: Limit[] };

function label(l: Limit): string {
    const h = (l.window?.durationMs ?? 0) / 3_600_000;
    if (h === 5) return "5h";
    if (h === 24) return "1d";
    if (h === 168) return "7d";
    const name = (l.window?.label ?? "").toLowerCase();
    if (h >= 672 || name.includes("month")) return "mo";
    if (name.includes("week")) return "7d";
    return l.window?.label ?? "?";
}

function until(ms: number): string {
    const m = Math.max(0, Math.round(ms / 60_000));
    if (m < 60) return `${m}m`;
    if (m < 1440) return `${Math.floor(m / 60)}h${m % 60 ? `${m % 60}m` : ""}`;
    return `${Math.floor(m / 1440)}d${Math.floor((m % 1440) / 60) ? `${Math.floor((m % 1440) / 60)}h` : ""}`;
}

export function render(report: Report | undefined, now = Date.now()): string {
    return (report?.limits ?? [])
        .filter(l => typeof l.amount?.remainingFraction === "number")
        .map(l => {
            const left = Math.min(1, Math.max(0, l.amount!.remainingFraction!));
            const filled = Math.round(left * BAR);
            const reset = l.window?.resetsAt ? ` ${until(l.window.resetsAt - now)}` : "";
            return `${label(l)} ${"█".repeat(filled)}${"░".repeat(BAR - filled)} ${Math.round(left * 100)}%${reset}`;
        })
        .join(" · ");
}

function fetchReports(): Promise<Report[]> {
    return new Promise(resolve => {
        execFile(process.execPath, ["usage", "--json"], { timeout: 20_000 }, (err, stdout) => {
            try { resolve(err ? [] : JSON.parse(stdout).reports ?? []); } catch { resolve([]); }
        });
    });
}

type Ctx = { mode?: string; agent?: { kind?: string }; ui?: { setStatus?: (key: string, text?: string) => void }; models?: { current?: () => { provider?: string } | undefined }; model?: { provider?: string } };
type Api = { on: (event: string, handler: (event: unknown, ctx: Ctx) => unknown) => void };

export default function quotaBars(pi: Api) {
    let timer: ReturnType<typeof setInterval> | undefined;
    let reports: Report[] = [];
    let ctx: Ctx | undefined;

    const paint = () => {
        const provider = ctx?.models?.current?.()?.provider ?? ctx?.model?.provider;
        const text = render(reports.find(r => r.provider === provider));
        ctx?.ui?.setStatus?.("usage", text || undefined);
    };
    const refresh = async () => {
        try { reports = await fetchReports(); paint(); } catch { /* status line only: never break the session */ }
    };

    pi.on("session_start", (_e, c) => {
        if (c?.mode !== "tui" || c?.agent?.kind === "sub") return;
        ctx = c;
        refresh();
        timer ??= setInterval(refresh, REFRESH_MS);
    });
    
    // Each turn: picks up a model switch to another provider without waiting for the next refresh.
    pi.on("agent_start", (_e, c) => { if (c?.agent?.kind !== "sub") try { paint(); } catch { /* ignore */ } });
    pi.on("session_shutdown", (_e, c) => {
        if (c?.agent?.kind === "sub") return;
        clearInterval(timer);
        timer = undefined;
    });
}
