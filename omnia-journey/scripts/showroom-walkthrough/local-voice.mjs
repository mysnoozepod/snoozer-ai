import { PROJECT_FALLBACK_API_BASE } from "../../src/lib/apiBase.js";

const endpoint = new URL(PROJECT_FALLBACK_API_BASE + "/hud/tts");
const voice = { voiceId: "Ruth", engine: "generative", format: "mp3" };
const clips = new Map();

async function requestVoice(text) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hud": "true" },
    body: JSON.stringify({ text, ...voice }),
    redirect: "error",
    signal: AbortSignal.timeout(6500),
  });
  if (!response.ok) return null;

  const payload = await response.json();
  const audio = payload.data || payload;
  if (!audio.ok || !audio.audioBase64 || audio.contentType !== "audio/mpeg" ||
      audio.voiceId !== voice.voiceId || audio.engine !== voice.engine) return null;
  return {
    ok: true,
    audioBase64: audio.audioBase64,
    contentType: audio.contentType,
    voiceId: audio.voiceId,
    engine: audio.engine,
  };
}

export function synthesizeWalkthroughSpeech(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || text.length > 650) return Promise.resolve(null);
  if (clips.has(text)) return clips.get(text);

  const clip = requestVoice(text).catch(() => null);
  if (clips.size >= 40) clips.delete(clips.keys().next().value);
  clips.set(text, clip);
  void clip.then((audio) => {
    if (!audio && clips.get(text) === clip) clips.delete(text);
  });
  return clip;
}
