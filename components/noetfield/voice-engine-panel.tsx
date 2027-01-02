'use client';

/**
 * Noetfield voice panel: animated avatar + live transcript + executor /
 * local-runtime status, bound to VOICE-ENGINE via the server route
 * /api/noetfield/voice (credentials never reach this component).
 * Honest states only: offline/unknown are shown as such; no fake transcript,
 * no fake Done. Animation respects prefers-reduced-motion.
 */
import { useEffect, useReducer, useState } from 'react';
import { EXECUTORS, LOCAL_RUNTIMES, type ProbeResult } from '@/lib/noetfield/executors';
import {
  initialVoiceUiState, isRtlLanguage, visualizerBars, voiceUiReducer,
  type AvatarState,
} from '@/lib/noetfield/voice-engine';

const STATE_LABEL: Record<AvatarState, string> = {
  idle: 'Idle', listening: 'Listening', thinking: 'Thinking',
  speaking: 'Speaking', error: 'Error', offline: 'Offline — VOICE-ENGINE not configured',
};

export function VoiceEnginePanel() {
  const [state, dispatch] = useReducer(voiceUiReducer, initialVoiceUiState);
  const [tick, setTick] = useState(0);
  const [probes, setProbes] = useState<{ executors: ProbeResult[]; localRuntimes: ProbeResult[] } | null>(null);

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    const id = setInterval(() => setTick((t) => t + 1), 90);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch('/api/noetfield/voice?action=health');
        const j = await r.json().catch(() => null);
        if (cancelled) return;
        if (r.ok && j?.health) {
          dispatch({ type: 'health', commissioned: !!j.health.commissioned,
            physicalAcceptance: j.health.contract?.physicalAcceptance ?? 'pending_owner_test' });
        } else {
          dispatch({ type: 'offline' });
        }
        if (j?.probes) setProbes(j.probes);
      } catch { if (!cancelled) dispatch({ type: 'offline' }); }
    })();
    return () => { cancelled = true; };
  }, []);

  const bars = visualizerBars(state.avatar, tick);
  const probeFor = (list: ProbeResult[] | undefined, id: string) =>
    list?.find((p) => p.id === id) ?? { id, status: 'unknown' as const, detail: 'not probed' };

  return (
    <section aria-label="Noetfield voice engine" style={{ display: 'grid', gap: 16, maxWidth: 860, margin: '0 auto', padding: 24 }}>
      <header>
        <h1 style={{ margin: 0 }}>Noetfield Voice</h1>
        <p role="status">
          {STATE_LABEL[state.avatar]}
          {' · '}{state.commissioned ? 'commissioned' : 'NOT COMMISSIONED'}
          {' · physical fa/en: '}{state.physicalAcceptance}
        </p>
        {state.errorCode && <p role="alert">Error: {state.errorCode}</p>}
      </header>

      {/* Animated avatar: aura ring + visualizer bars, state-driven */}
      <div aria-hidden="true" style={{ display: 'grid', placeItems: 'center', gap: 12 }}>
        <div style={{
          width: 132, height: 132, borderRadius: '50%',
          display: 'grid', placeItems: 'center', fontSize: 44,
          background: 'radial-gradient(circle at 35% 30%, #7dd3fc, #1d4ed8 70%)',
          color: '#fff', transition: 'transform .25s ease, box-shadow .25s ease',
          transform: state.avatar === 'speaking' ? 'scale(1.06)' : 'scale(1)',
          boxShadow: state.avatar === 'listening'
            ? '0 0 0 10px rgba(56,189,248,.35), 0 0 44px rgba(56,189,248,.55)'
            : '0 0 24px rgba(29,78,216,.35)',
          opacity: state.avatar === 'offline' ? 0.45 : 1,
        }}>◉</div>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 56 }}>
          {bars.map((b, i) => (
            <span key={i} style={{ width: 5, height: `${Math.round(b * 100)}%`, borderRadius: 3,
              background: state.avatar === 'error' ? '#ef4444' : '#38bdf8', transition: 'height .09s linear' }} />
          ))}
        </div>
      </div>

      {/* Transcript: final turns + interim, RTL-aware for Persian */}
      <div aria-label="Transcript" aria-live="polite" style={{ display: 'grid', gap: 8 }}>
        {state.turns.length === 0 && !state.interim && (
          <p style={{ opacity: 0.7 }}>No transcript yet. Speak or type once VOICE-ENGINE is configured server-side.</p>
        )}
        {state.turns.map((t) => (
          <p key={t.id} dir={isRtlLanguage(t.language, t.text) ? 'rtl' : 'ltr'}
             style={{ margin: 0, textAlign: t.role === 'founder' ? 'right' : 'left' }}>
            <strong>{t.role === 'founder' ? 'You' : t.role === 'assistant' ? 'Assistant' : 'System'}:</strong> {t.text}
          </p>
        ))}
        {state.interim && <p dir="auto" style={{ margin: 0, opacity: 0.65 }}>{state.interim}…</p>}
      </div>

      {/* Executor parity: same WorkPacket contract, links + honest status */}
      <div>
        <h2>Executors (WorkPacket-only dispatch)</h2>
        <ul>
          {EXECUTORS.map((e) => {
            const p = probeFor(probes?.executors, e.id);
            return (
              <li key={e.id}>
                <a href={e.repoUrl} target="_blank" rel="noreferrer">{e.name}</a>
                {' — '}{e.role}{' · status: '}{p.status} ({p.detail})
                {e.links.slice(1).map((l) => (
                  <span key={l.url}> · <a href={l.url} target="_blank" rel="noreferrer">{l.label}</a></span>
                ))}
              </li>
            );
          })}
        </ul>
        <h2>Local runtimes</h2>
        <ul>
          {LOCAL_RUNTIMES.map((r) => {
            const p = probeFor(probes?.localRuntimes, r.id);
            return <li key={r.id}>{r.name} — {r.note} · status: {p.status} ({p.detail})</li>;
          })}
        </ul>
      </div>
    </section>
  );
}
