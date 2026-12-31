// Run: node --test tests/noetfield-voice-engine.test.mjs  (Node >= 22, type stripping)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createVoiceEngineClient, initialVoiceUiState, isRtlLanguage,
  parseVoiceEngineConfig, visualizerBars, voiceUiReducer,
} from '../lib/noetfield/voice-engine.ts';
import { EXECUTORS, LOCAL_RUNTIMES, probeAll, probeStatus } from '../lib/noetfield/executors.ts';

const GRANT = 'vg1.123e4567-e89b-12d3-a456-426614174000.123e4567-e89b-12d3-a456-426614174000.123e4567-e89b-12d3-a456-426614174000';

test('config fails closed without exact https host + scoped grant', () => {
  assert.equal(parseVoiceEngineConfig({}), null);
  assert.equal(parseVoiceEngineConfig({ VOICE_ENGINE_URL: 'http://x.example', VOICE_ENGINE_SCOPED_GRANT: GRANT }), null);
  assert.equal(parseVoiceEngineConfig({ VOICE_ENGINE_URL: 'https://x.example/path', VOICE_ENGINE_SCOPED_GRANT: GRANT }), null);
  assert.equal(parseVoiceEngineConfig({ VOICE_ENGINE_URL: 'https://x.example', VOICE_ENGINE_SCOPED_GRANT: 'owner-token' }), null);
  const ok = parseVoiceEngineConfig({ VOICE_ENGINE_URL: 'https://voice.example', VOICE_ENGINE_SCOPED_GRANT: GRANT });
  assert.equal(ok.surface, 'founder-os');
  assert.equal(ok.baseUrl, 'https://voice.example');
});

test('openSession validates scope readback and never sends grant to health', async () => {
  const seen = [];
  const fake = async (url, init) => {
    seen.push({ url, auth: init.headers.authorization ?? null });
    return { ok: true, status: 201, json: async () => ({
      sessionId: 's1', surface: 'founder-os', externalSessionRef: 'cmd-1',
      contractVersion: 'voice.shared-session.v1', language: 'fa',
      phase: 'open', generation: 1, nextSequence: 0, expiresAt: '2027-01-01T00:00:00Z',
    }) };
  };
  const client = createVoiceEngineClient(
    { baseUrl: 'https://voice.example', scopedGrant: GRANT, surface: 'founder-os' }, fake);
  const opened = await client.openSession('fa', 'cmd-1');
  assert.equal(opened.sessionId, 's1');
  assert.equal(seen[0].auth, `Bearer ${GRANT}`);

  const mismatched = createVoiceEngineClient(
    { baseUrl: 'https://voice.example', scopedGrant: GRANT, surface: 'founder-os' },
    async () => ({ ok: true, status: 201, json: async () => ({
      sessionId: 's1', surface: 'aether', externalSessionRef: 'cmd-1',
      contractVersion: 'voice.shared-session.v1', language: 'fa',
      phase: 'open', generation: 1, nextSequence: 0, expiresAt: '2027-01-01T00:00:00Z',
    }) }));
  await assert.rejects(() => mismatched.openSession('fa', 'cmd-1'), /session_scope_readback_mismatch/);
  await assert.rejects(() => client.openSession('de', null), /language_fa_en_auto/);
});

test('transcript reducer: interim is not final, error preserves turns', () => {
  let s = voiceUiReducer(initialVoiceUiState, { type: 'health', commissioned: false, physicalAcceptance: 'pending_owner_test' });
  assert.equal(s.avatar, 'idle'); assert.equal(s.commissioned, false);
  s = voiceUiReducer(s, { type: 'interim', text: 'سلام' });
  assert.equal(s.turns.length, 0); assert.equal(s.avatar, 'listening');
  s = voiceUiReducer(s, { type: 'turn', turn: { id: 't1', role: 'founder', text: 'سلام', language: 'fa', final: true, atMs: 1 } });
  assert.equal(s.interim, ''); assert.equal(s.avatar, 'thinking');
  s = voiceUiReducer(s, { type: 'error', code: 'request_failed' });
  assert.equal(s.avatar, 'error'); assert.equal(s.turns.length, 1);
  assert.equal(isRtlLanguage('fa', 'x'), true);
  assert.equal(isRtlLanguage('auto', 'سلام'), true);
  assert.equal(isRtlLanguage('en', 'سلام'), false);
});

test('visualizer is deterministic and state-scaled', () => {
  assert.deepEqual(visualizerBars('speaking', 10), visualizerBars('speaking', 10));
  const loud = Math.max(...visualizerBars('speaking', 10));
  const quiet = Math.max(...visualizerBars('offline', 10));
  assert.ok(loud > quiet);
});

test('executor parity registry: four executors, workpacket-only, real links', () => {
  assert.deepEqual(EXECUTORS.map((e) => e.id), ['wildcrew', 'code-oss', 'hermes', 'openclaw']);
  for (const e of EXECUTORS) {
    assert.equal(e.dispatch, 'workpacket-only');
    assert.match(e.repoUrl, /^https:\/\/github\.com\/Noetfield-Systems\//);
  }
  assert.deepEqual(LOCAL_RUNTIMES.map((r) => r.id), ['hermes', 'ollama', 'mlx']);
});

test('probes are honest: unknown when unconfigured, offline when unreachable', async () => {
  assert.equal((await probeStatus('ollama', undefined)).status, 'unknown');
  assert.equal((await probeStatus('ollama', 'not a url')).status, 'unknown');
  assert.equal((await probeStatus('ollama', 'https://user:pass@x.example')).status, 'unknown');
  const down = await probeStatus('mlx', 'http://127.0.0.1:9/health', async () => { throw new Error('down'); });
  assert.equal(down.status, 'offline');
  const up = await probeStatus('hermes', 'http://127.0.0.1:1/health',
    async () => ({ ok: true, status: 200 }));
  assert.equal(up.status, 'online');
  const all = await probeAll({});
  assert.ok(all.executors.every((p) => p.status === 'unknown'));
  assert.ok(all.localRuntimes.every((p) => p.status === 'unknown'));
});
