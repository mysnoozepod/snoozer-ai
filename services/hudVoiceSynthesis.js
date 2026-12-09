function isRecoverablePollyError(error) {
  const status = Number(error?.$metadata?.httpStatusCode);
  return error?.code === "POLLY_TIMEOUT" ||
    Boolean(error?.$retryable) ||
    status === 429 ||
    status >= 500 ||
    ["TimeoutError", "ThrottlingException", "ServiceFailureException"].includes(error?.name);
}

async function synthesizeWithin(synthesize, request, timeoutMs) {
  const controller = new AbortController();
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(() => synthesize({ ...request, signal: controller.signal })),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const error = Object.assign(new Error("Polly synthesis deadline reached."), { code: "POLLY_TIMEOUT" });
          reject(error);
          controller.abort(error);
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function synthesizeHudVoice(request, { synthesize, timeoutMs }) {
  const { engine, voiceId } = request;
  const text = String(request.text || "").trim();
  const plainText = Boolean(text) && !request.ssml?.trim() && !text.startsWith("<speak");
  // Ruth supports both Polly engines. Explicit SSML and other voices retain their requested engine.
  const alternate = plainText && voiceId === "Ruth"
    ? { neural: "generative", generative: "neural" }[engine]
    : null;
  const budget = alternate && text.length < 220 ? Math.min(timeoutMs, 4000) : timeoutMs;
  const primaryBudget = alternate
    ? Math.min(engine === "neural" ? 2400 : 3900, Math.floor(budget * 0.65))
    : budget;
  const startedAt = Date.now();
  try {
    const result = await synthesizeWithin(synthesize, request, primaryBudget);
    return { ...result, fallbackUsed: false };
  } catch (error) {
    const remainingMs = budget - (Date.now() - startedAt);
    if (!alternate || !isRecoverablePollyError(error) || remainingMs < 1) throw error;
    const result = await synthesizeWithin(synthesize, { ...request, engine: alternate }, remainingMs);
    return { ...result, fallbackUsed: true, fallbackReason: error.code || error.name || "provider_failure" };
  }
}

module.exports = { synthesizeHudVoice };
