import { VoiceEnginePanel } from '@/components/noetfield/voice-engine-panel';

/**
 * Additive preview route for the Noetfield VOICE-ENGINE integration.
 * The upstream LiveKit flow at `/` is untouched. This page renders honest
 * offline/unknown states until VOICE_ENGINE_URL + VOICE_ENGINE_SCOPED_GRANT
 * are configured server-side; it dispatches nothing by itself.
 */
export default function NoetfieldVoicePage() {
  return (
    <main>
      <VoiceEnginePanel />
    </main>
  );
}
