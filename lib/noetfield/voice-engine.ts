/**
 * Noetfield VOICE-ENGINE integration for the agent-starter-react fork.
 *
 * Canonical motor: Noetfield-Systems/VOICE-ENGINE, shared session contract
 * `voice.shared-session.v1` (docs/SHARED_SESSION_CONTRACT.md there).
 * This app is the `founder-os` surface. VOICE-ENGINE owns session lifecycle,
 * turn admission, budget ledger and caps; this surface owns UI + identity.
 *
 * Honesty bounds (inherited, do not relax in UI copy):
 * - Bounded batch STT fa/en/auto + deterministic ack. NOT LLM reply, TTS,
 *   streaming or full-duplex until VOICE-ENGINE says so.
 * - Physical fa/en acceptance is `pending_owner_test`.
 * - No credential ever reaches the browser: the scoped grant lives only in
 *   server env (see app/api/noetfield/voice/route.ts) and is never returned.
 * - Voice never dispatches directly to an executor. Coding/computer-use
 *   work goes Commander -> WorkPacket -> Permit/Lease -> executor -> receipt.
 */

export const VOICE_CONTRACT_VERSION = "voice.shared-session.v1" as const;
export const VOICE_SURFACES = ["aether", "founder-os", "sourceb-app", "voice-engine-test"] as const;
export type VoiceSurface = (typeof VOICE_SURFACES)[number];
export const APP_SURFACE: VoiceSurface = "founder-os";
export const VOICE_LANGUAGES = ["fa", "en", "auto"] as const;
export type VoiceLanguage = (typeof VOICE_LANGUAGES)[number];

const EXTERNAL_REF_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const SCOPED_GRANT_RE = /^vg1\.[a-f0-9-]{36}\.[a-f0-9-]{36}\.[a-f0-9-]{36}$/;

export function isVoiceSurface(v: unknown): v is VoiceSurface {
  return typeof v === "string" && (VOICE_SURFACES as readonly string[]).includes(v);
}
export function isVoiceLanguage(v: unknown): v is VoiceLanguage {
  return typeof v === "string" && (VOICE_LANGUAGES as readonly string[]).includes(v);
}
export function isValidExternalSessionRef(v: unknown): v is string {
  return typeof v === "string" && EXTERNAL_REF_RE.test(v);
}
export function isScopedGrant(v: unknown): v is string {
  return typeof v === "string" && SCOPED_GRANT_RE.test(v);
}

/** Fail-closed server config. Returns null (=> 503, no dispatch) unless the
 * exact HTTPS host and a well-formed scoped grant are configured server-side. */
export interface VoiceEngineConfig { baseUrl: string; scopedGrant: string; surface: VoiceSurface }
export function parseVoiceEngineConfig(env: Record<string, string | undefined>): VoiceEngineConfig | null {
  const raw = env.VOICE_ENGINE_URL;
  const grant = env.VOICE_ENGINE_SCOPED_GRANT;
  if (!raw || !isScopedGrant(grant)) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash || u.pathname !== "/") return null;
  const surface = env.VOICE_ENGINE_SURFACE ?? APP_SURFACE;
  if (!isVoiceSurface(surface) || surface === "sourceb-app") return null;
  return { baseUrl: u.origin, scopedGrant: grant, surface };
}

export class VoiceEngineError extends Error {
  status: number; code: string;
  constructor(status: number, code: string) {
    super(`voice-engine ${status} ${code}`); this.name = "VoiceEngineError";
    this.status = status; this.code = code;
  }
}

export interface VoiceHealth {
  commissioned: boolean;
  contract?: { version?: string; surfaces?: string[]; physicalAcceptance?: string };
  [k: string]: unknown;
}
export interface VoiceSessionOpened {
  sessionId: string; surface: VoiceSurface; externalSessionRef: string | null;
  contractVersion: string; language: VoiceLanguage; phase: string;
  generation: number; nextSequence: number; expiresAt: string;
}

/** Server-side only client. `fetchImpl` is injectable for tests. */
export function createVoiceEngineClient(cfg: VoiceEngineConfig, fetchImpl: typeof fetch = fetch) {
  async function call<T>(path: string, body?: Record<string, unknown>): Promise<T> {
    const authed = path !== "/api/health";
    const r = await fetchImpl(cfg.baseUrl + path, {
      method: body === undefined ? "GET" : "POST",
      redirect: "manual",
      headers: { "content-type": "application/json", ...(authed ? { authorization: `Bearer ${cfg.scopedGrant}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const raw: unknown = await r.json().catch(() => null);
    const json = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
    if (!r.ok) {
      const code = typeof json?.error === "string" && /^[A-Za-z0-9_-]{1,96}$/.test(json.error) ? json.error : "request_failed";
      throw new VoiceEngineError(r.status, code);
    }
    if (!json) throw new VoiceEngineError(r.status, "response_invalid");
    return json as T;
  }
  return {
    contractVersion: VOICE_CONTRACT_VERSION,
    surface: cfg.surface,
    health: () => call<VoiceHealth>("/api/health"),
    async openSession(language: VoiceLanguage, externalSessionRef: string | null): Promise<VoiceSessionOpened> {
      if (!isVoiceLanguage(language)) throw new VoiceEngineError(0, "language_fa_en_auto");
      if (externalSessionRef !== null && !isValidExternalSessionRef(externalSessionRef))
        throw new VoiceEngineError(0, "external_session_ref_invalid");
      const opened = await call<VoiceSessionOpened>("/api/session/open", {
        language, surface: cfg.surface, externalSessionRef,
      });
      if (opened.surface !== cfg.surface || opened.externalSessionRef !== externalSessionRef ||
          opened.language !== language || opened.contractVersion !== VOICE_CONTRACT_VERSION ||
          typeof opened.sessionId !== "string" || !opened.sessionId)
        throw new VoiceEngineError(0, "session_scope_readback_mismatch");
      return opened;
    },
    status: (sessionId: string) => call<Record<string, unknown>>("/api/session/status", { sessionId }),
    control: (sessionId: string, event: "interrupt" | "disconnect" | "reconnect" | "end", generation: number) =>
      call<Record<string, unknown>>("/api/session/control", { sessionId, event, generation }),
  };
}

/* ---------------- Transcript + avatar state (pure, UI-agnostic) ---------------- */

export type AvatarState = "idle" | "listening" | "thinking" | "speaking" | "error" | "offline";
export interface TranscriptTurn {
  id: string; role: "founder" | "assistant" | "system";
  text: string; language: VoiceLanguage; final: boolean; atMs: number;
}
export interface VoiceUiState {
  avatar: AvatarState; turns: TranscriptTurn[]; interim: string;
  commissioned: boolean; physicalAcceptance: string; errorCode: string | null;
}
export const initialVoiceUiState: VoiceUiState = {
  avatar: "offline", turns: [], interim: "",
  commissioned: false, physicalAcceptance: "pending_owner_test", errorCode: null,
};

export type VoiceUiEvent =
  | { type: "health"; commissioned: boolean; physicalAcceptance: string }
  | { type: "listening" } | { type: "interim"; text: string }
  | { type: "turn"; turn: TranscriptTurn }
  | { type: "thinking" } | { type: "speaking" } | { type: "idle" }
  | { type: "error"; code: string } | { type: "offline" };

/** Reducer: interim text never becomes a final turn by itself; an error
 * preserves the transcript (no fake Done, no silent clearing). */
export function voiceUiReducer(s: VoiceUiState, e: VoiceUiEvent): VoiceUiState {
  switch (e.type) {
    case "health": return { ...s, commissioned: e.commissioned, physicalAcceptance: e.physicalAcceptance,
      avatar: s.avatar === "offline" ? "idle" : s.avatar, errorCode: null };
    case "listening": return { ...s, avatar: "listening", errorCode: null };
    case "interim": return { ...s, avatar: "listening", interim: e.text };
    case "turn": return { ...s, turns: [...s.turns.filter((t) => t.id !== e.turn.id), e.turn],
      interim: e.turn.role === "founder" ? "" : s.interim,
      avatar: e.turn.role === "assistant" ? "speaking" : "thinking" };
    case "thinking": return { ...s, avatar: "thinking", interim: "" };
    case "speaking": return { ...s, avatar: "speaking" };
    case "idle": return { ...s, avatar: "idle", interim: "" };
    case "error": return { ...s, avatar: "error", interim: "", errorCode: e.code };
    case "offline": return { ...s, avatar: "offline", interim: "" };
  }
}

export function isRtlLanguage(lang: VoiceLanguage, text: string): boolean {
  if (lang === "fa") return true;
  if (lang === "en") return false;
  return /[\u0600-\u06FF]/.test(text);
}

/** Deterministic visualizer bars for a state+tick (animation without audio
 * claims: amplitude is illustrative until a real track is bound). */
export function visualizerBars(state: AvatarState, tick: number, count = 24): number[] {
  const amp = state === "speaking" ? 1 : state === "listening" ? 0.7 : state === "thinking" ? 0.35 : 0.12;
  return Array.from({ length: count }, (_, i) => {
    const v = Math.abs(Math.sin(tick / 6 + i * 0.55)) * amp;
    return Math.round((0.08 + v * 0.92) * 1000) / 1000;
  });
}
