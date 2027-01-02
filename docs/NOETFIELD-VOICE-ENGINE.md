# Noetfield VOICE-ENGINE integration (agent-starter-react fork)

Status: **VERIFYING / NOT COMMISSIONED**. No production deploy, no credentials
in this repo, no GitHub Actions. Upstream LiveKit flow at `/` is untouched;
this integration is additive at `/noetfield`.

## Wiring

```
Founder (voice/text) -> this app (/noetfield panel: avatar + transcript)
  -> POST/GET /api/noetfield/voice        (server-only bridge, fail-closed)
  -> VOICE-ENGINE shared session contract voice.shared-session.v1
     (surface=founder-os, scoped grant from server env only)
  -> Commander claim -> WorkPacket -> Permit/Lease -> executor -> receipt
```

- Canonical motor: https://github.com/Noetfield-Systems/VOICE-ENGINE
  (`docs/SHARED_SESSION_CONTRACT.md`). Bounded batch STT fa/en/auto +
  deterministic ack today; **not** LLM reply / TTS / streaming yet.
  Physical fa/en acceptance: `pending_owner_test`.
- LiveKit starter remains the app shell (transcript, visualizer, avatar
  tile, camera/screen-share upstream). AIRI (Live2D/VRM) is the later
  avatar-layer reference; the brain stays in Noetfield runtime.

## Server env (never `NEXT_PUBLIC_*`, never committed)

| Var | Meaning |
|---|---|
| `VOICE_ENGINE_URL` | Exact HTTPS origin of the VOICE-ENGINE host |
| `VOICE_ENGINE_SCOPED_GRANT` | Owner-issued scoped grant (`vg1.…`), server-only |
| `VOICE_ENGINE_SURFACE` | Optional; default `founder-os` |
| `WILDCREW_STATUS_URL` / `CODE_OSS_STATUS_URL` | Optional executor status probes |
| `HERMES_STATUS_URL` / `OPENCLAW_STATUS_URL` | Optional gateway status probes |
| `OLLAMA_STATUS_URL` / `MLX_STATUS_URL` | Optional local-runtime status probes |

Unset/invalid => `503 voice_engine_not_configured`, panel shows Offline,
probes show `unknown`. Nothing is ever reported online by default.

## Executor parity (WildCrew / Code-OSS / Hermes / OpenClaw)

One contract for all four: Commander -> WorkPacket -> Permit/Lease ->
executor -> verifier -> WorkBoard receipt. Voice never dispatches directly,
never holds executor credentials, high-risk stays `WAITING_APPROVAL`.

| Executor | Repo / docs | Note |
|---|---|---|
| WildCrew | https://github.com/Noetfield-Systems/WildCrew | + WildCrew-ECOSYSTEM |
| Code-OSS fork | https://github.com/Noetfield-Systems/CRAFT_CODE | `upstream/void` Code-OSS base; no org repo named `code-oss` |
| Hermes | https://github.com/Noetfield-Systems/Worklark/blob/main/paperclip/doc/HERMES_GATEWAY_SMOKE.md | Local gateway, manual/local execution |
| OpenClaw | https://github.com/Noetfield-Systems/Worklark/blob/main/paperclip/doc/OPENCLAW_ONBOARDING.md | Local gateway |

## Local runtimes: Hermes / Ollama / MLX

Status-only probes (server-configured health URLs, 2.5s timeout, no
redirects, credential-bearing URLs refused). Ollama/MLX run on owner
hardware; this app never assumes they are up and never sends them work
outside the WorkPacket path.

## Tests

```
node --test tests/noetfield-voice-engine.test.mjs
```

Covers fail-closed config, scope-readback validation, transcript reducer
(interim ≠ final, error preserves turns), deterministic visualizer,
executor parity registry, honest probes. Full Next build still needs a
normal `pnpm install && pnpm build` in a trusted checkout.

## Golden thread (acceptance, not yet claimed)

1. Persian speech -> live transcript, word error measured.
2. Persian reply heard + same text typed, avatar/aura moving in sync
   (needs VOICE-ENGINE TTS, not in contract yet).
3. Safe command -> Commander claim -> WorkBoard receipt with ID.
4. Safe computer-use on Code-OSS -> snapshot/action/receipt.
5. High-risk command -> WAITING_APPROVAL, not executed.
6. Network/model failure -> honest error, never fake Done.
