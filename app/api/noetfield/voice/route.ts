/**
 * Server-only bridge: browser -> this route -> VOICE-ENGINE.
 * The scoped grant (VOICE_ENGINE_SCOPED_GRANT) and executor/runtime status
 * URLs live only in server env and are never returned to the browser.
 * Unconfigured => 503 fail-closed, no session, no dispatch, no fake health.
 *
 * GET  ?action=health            -> { configured, health?, probes }
 * POST { action:"open", language, externalSessionRef? }
 * POST { action:"status", sessionId }
 * POST { action:"control", sessionId, event, generation }
 */
import { NextResponse } from 'next/server';
import { probeAll } from '@/lib/noetfield/executors';
import {
  VoiceEngineError, createVoiceEngineClient, isVoiceLanguage, parseVoiceEngineConfig,
} from '@/lib/noetfield/voice-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(status: number, code: string) {
  return NextResponse.json({ ok: false, error: code }, { status });
}

export async function GET(req: Request) {
  const action = new URL(req.url).searchParams.get('action') ?? 'health';
  if (action !== 'health') return fail(400, 'action_invalid');
  const probes = await probeAll(process.env);
  const cfg = parseVoiceEngineConfig(process.env);
  if (!cfg) {
    return NextResponse.json(
      { ok: false, configured: false, error: 'voice_engine_not_configured', probes },
      { status: 503 },
    );
  }
  try {
    const health = await createVoiceEngineClient(cfg).health();
    return NextResponse.json({ ok: true, configured: true, health, probes });
  } catch (e) {
    const code = e instanceof VoiceEngineError ? e.code : 'request_failed';
    return NextResponse.json({ ok: false, configured: true, error: code, probes }, { status: 502 });
  }
}

export async function POST(req: Request) {
  const cfg = parseVoiceEngineConfig(process.env);
  if (!cfg) return fail(503, 'voice_engine_not_configured');
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.action !== 'string') return fail(400, 'action_invalid');
  const client = createVoiceEngineClient(cfg);
  try {
    if (body.action === 'open') {
      if (!isVoiceLanguage(body.language)) return fail(400, 'language_fa_en_auto');
      const ref = typeof body.externalSessionRef === 'string' ? body.externalSessionRef : null;
      return NextResponse.json({ ok: true, session: await client.openSession(body.language, ref) });
    }
    if (body.action === 'status' && typeof body.sessionId === 'string') {
      return NextResponse.json({ ok: true, status: await client.status(body.sessionId) });
    }
    if (body.action === 'control' && typeof body.sessionId === 'string' &&
        typeof body.generation === 'number' &&
        ['interrupt', 'disconnect', 'reconnect', 'end'].includes(String(body.event))) {
      return NextResponse.json({
        ok: true,
        result: await client.control(body.sessionId, body.event as 'interrupt', body.generation),
      });
    }
    return fail(400, 'action_invalid');
  } catch (e) {
    if (e instanceof VoiceEngineError) return fail(e.status || 502, e.code);
    return fail(502, 'request_failed');
  }
}
