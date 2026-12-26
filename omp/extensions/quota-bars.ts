// Quota left for the active model's provider, as bars in omp's status line:
// 5h ███████░ 89% 3h6m · 7d ░░░░░░░░ 1% 1d16h
// Data comes from omp's own usage reports, read in-process: every session shares omp's cache, and the
// bars follow the account this session uses when a provider has several.

const REFRESH_MS = 60_000;
const BAR = 8;

type Account = { credentialId?: number; accountId?: string; orgId?: string; email?: string };
type Limit = { scope?: { modelId?: string; tier?: string }; window?: { durationMs?: number; label?: string; resetsAt?: number }; amount?: { remainingFraction?: number } };
type Report = { provider: string; limits?: Limit[]; metadata?: Account & { credentialIds?: number[] } };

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
        // A window limited to one model or tier would repeat the label of the account-wide one.
        .filter(l => typeof l.amount?.remainingFraction === "number" && !l.scope?.modelId && !l.scope?.tier)
        .map(l => {
            const left = Math.min(1, Math.max(0, l.amount!.remainingFraction!));
            const filled = Math.round(left * BAR);
            const reset = l.window?.resetsAt ? ` ${until(l.window.resetsAt - now)}` : "";
            return `${label(l)} ${"█".repeat(filled)}${"░".repeat(BAR - filled)} ${Math.round(left * 100)}%${reset}`;
        })
        .join(" · ");
}

/** Whether `report` is for `account`: by credential when omp knows it, else by every id the account has. */
function isFor(report: Report, account: Account): boolean {
    const meta = report.metadata ?? {};
    if (account.credentialId !== undefined) return (meta.credentialIds ?? [meta.credentialId]).includes(account.credentialId);
    const ids = (["accountId", "orgId", "email"] as const).filter(k => account[k]);
    return ids.length > 0 && ids.every(k => meta[k]?.toLowerCase() === account[k]!.toLowerCase());
}

type Auth = {
    usage?: { reports?: (o: { background: boolean }) => Promise<Report[] | null> };
    oauth?: { identity?: (provider: string, sessionId?: string) => Account | undefined };
    sessions?: { sticky?: (provider: string, sessionId?: string) => Account | undefined };
};
type Ctx = { modelRegistry?: { authStorage?: Auth }; sessionManager?: { getSessionId?: () => string }; mode?: string; agent?: { kind?: string }; ui?: { setStatus?: (key: string, text?: string) => void }; models?: { current?: () => { provider?: string } | undefined }; model?: { provider?: string } };
type Api = { on: (event: string, handler: (event: unknown, ctx: Ctx) => unknown) => void };

export default function quotaBars(pi: Api) {
    let timer: ReturnType<typeof setInterval> | undefined;
    let reports: Report[] = [];
    let ctx: Ctx | undefined;

    const paint = () => {
        const provider = ctx?.models?.current?.()?.provider ?? ctx?.model?.provider;
        const auth = ctx?.modelRegistry?.authStorage;
        const session = ctx?.sessionManager?.getSessionId?.();
        const account = provider ? (auth?.oauth?.identity?.(provider, session) ?? auth?.sessions?.sticky?.(provider, session)) : undefined;
        const own = reports.filter(r => r.provider === provider);
        // Several accounts and none known to be active: show nothing rather than another account's quota.
        const text = render(account ? own.find(r => isFor(r, account)) : own.length === 1 ? own[0] : undefined);
        ctx?.ui?.setStatus?.("usage", text || undefined);
    };
    const refresh = async () => {
        try { reports = (await ctx?.modelRegistry?.authStorage?.usage?.reports?.({ background: true })) ?? reports; paint(); } catch { /* status line only: never break the session */ }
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
