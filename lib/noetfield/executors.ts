/**
 * Executor parity registry for the voice app.
 *
 * Parity rule: WildCrew, forked Code-OSS (CRAFT_CODE), Hermes and OpenClaw
 * are interchangeable *executors* behind one contract — Commander claim ->
 * WorkPacket -> Permit/Lease -> executor -> verifier -> WorkBoard receipt.
 * The voice surface only renders status + links; it never holds executor
 * credentials, never opens a shell, and never dispatches directly.
 * High-risk work stays WAITING_APPROVAL regardless of executor.
 *
 * Verified 2026-12-30 via GitHub search/read:
 * - WildCrew: Noetfield-Systems/WildCrew (+ ECOSYSTEM/INTERNAL/WEB/ENTERPRISE)
 * - Code-OSS fork: Noetfield-Systems/CRAFT_CODE (upstream/void, Code-OSS base);
 *   there is no repo literally named code-oss in the org.
 * - Hermes / OpenClaw: no standalone org repos; adapters live in
 *   Noetfield-Systems/Worklark (paperclip/doc/HERMES_GATEWAY_SMOKE.md,
 *   paperclip/doc/OPENCLAW_ONBOARDING.md). Hermes gateway + OpenClaw gateway
 *   are local/manual execution — status is probed, never assumed.
 */

export type ExecutorId = "wildcrew" | "code-oss" | "hermes" | "openclaw";
export interface ExecutorLink { label: string; url: string }
export interface Executor {
  id: ExecutorId; name: string; role: string;
  repoUrl: string; links: ExecutorLink[];
  /** Env var (server-only) holding an optional status/health URL. Unset => unknown, never "online". */
  statusEnv: string;
  dispatch: "workpacket-only";
}

export const EXECUTORS: Executor[] = [
  {
    id: "wildcrew", name: "WildCrew", role: "Coding crew executor",
    repoUrl: "https://github.com/Noetfield-Systems/WildCrew",
    links: [
      { label: "WildCrew repo", url: "https://github.com/Noetfield-Systems/WildCrew" },
      { label: "WildCrew Ecosystem", url: "https://github.com/Noetfield-Systems/WildCrew-ECOSYSTEM" },
    ],
    statusEnv: "WILDCREW_STATUS_URL", dispatch: "workpacket-only",
  },
  {
    id: "code-oss", name: "Code-OSS (CRAFT_CODE fork)", role: "Editor / computer-use surface",
    repoUrl: "https://github.com/Noetfield-Systems/CRAFT_CODE",
    links: [
      { label: "CRAFT_CODE repo", url: "https://github.com/Noetfield-Systems/CRAFT_CODE" },
      { label: "Upstream Code-OSS", url: "https://github.com/microsoft/vscode" },
    ],
    statusEnv: "CODE_OSS_STATUS_URL", dispatch: "workpacket-only",
  },
  {
    id: "hermes", name: "Hermes", role: "Local gateway agent executor",
    repoUrl: "https://github.com/Noetfield-Systems/Worklark",
    links: [
      { label: "Hermes gateway smoke (Worklark)", url: "https://github.com/Noetfield-Systems/Worklark/blob/main/paperclip/doc/HERMES_GATEWAY_SMOKE.md" },
      { label: "Hermes gateway onboarding", url: "https://github.com/Noetfield-Systems/Worklark/blob/main/paperclip/doc/HERMES_GATEWAY_ONBOARDING.md" },
    ],
    statusEnv: "HERMES_STATUS_URL", dispatch: "workpacket-only",
  },
  {
    id: "openclaw", name: "OpenClaw", role: "Local gateway agent executor",
    repoUrl: "https://github.com/Noetfield-Systems/Worklark",
    links: [
      { label: "OpenClaw onboarding (Worklark)", url: "https://github.com/Noetfield-Systems/Worklark/blob/main/paperclip/doc/OPENCLAW_ONBOARDING.md" },
    ],
    statusEnv: "OPENCLAW_STATUS_URL", dispatch: "workpacket-only",
  },
];

/** Local-model runtimes whose status the voice app surfaces (read-only).
 * Ollama/MLX/Hermes run on owner hardware; the app only probes a
 * server-configured health URL. No URL configured => "unknown". */
export type LocalRuntimeId = "hermes" | "ollama" | "mlx";
export interface LocalRuntime { id: LocalRuntimeId; name: string; note: string; statusEnv: string }
export const LOCAL_RUNTIMES: LocalRuntime[] = [
  { id: "hermes", name: "Hermes", note: "Local gateway agent (Worklark adapter)", statusEnv: "HERMES_STATUS_URL" },
  { id: "ollama", name: "Ollama", note: "Local LLM server (owner machine)", statusEnv: "OLLAMA_STATUS_URL" },
  { id: "mlx", name: "MLX", note: "Apple Silicon local inference (owner Mac)", statusEnv: "MLX_STATUS_URL" },
];

export type ProbeStatus = "online" | "offline" | "unknown";
export interface ProbeResult { id: string; status: ProbeStatus; detail: string }

/** Probe one configured status URL. Fail-closed: unset/invalid/non-2xx/
 * timeout all report honestly; nothing is ever reported online by default.
 * Only http(s) URLs from server env are probed; redirects are not followed. */
export async function probeStatus(
  id: string, url: string | undefined,
  fetchImpl: typeof fetch = fetch, timeoutMs = 2500,
): Promise<ProbeResult> {
  if (!url) return { id, status: "unknown", detail: "not configured" };
  let u: URL;
  try { u = new URL(url); } catch { return { id, status: "unknown", detail: "invalid status url" }; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { id, status: "unknown", detail: "invalid status url" };
  if (u.username || u.password) return { id, status: "unknown", detail: "credential in status url refused" };
  try {
    const r = await fetchImpl(u.toString(), { method: "GET", redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
    return r.ok
      ? { id, status: "online", detail: `http ${r.status}` }
      : { id, status: "offline", detail: `http ${r.status}` };
  } catch {
    return { id, status: "offline", detail: "unreachable" };
  }
}

export async function probeAll(
  env: Record<string, string | undefined>, fetchImpl: typeof fetch = fetch,
): Promise<{ executors: ProbeResult[]; localRuntimes: ProbeResult[] }> {
  const [executors, localRuntimes] = await Promise.all([
    Promise.all(EXECUTORS.map((e) => probeStatus(e.id, env[e.statusEnv], fetchImpl))),
    Promise.all(LOCAL_RUNTIMES.map((r) => probeStatus(r.id, env[r.statusEnv], fetchImpl))),
  ]);
  return { executors, localRuntimes };
}
