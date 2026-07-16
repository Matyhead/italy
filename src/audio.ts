export type SpeakResult = {
  source: "ai" | "device" | "none";
  message: string;
  voiceName?: string;
};

export type VoiceReadiness =
  | {
      status: "ready";
      message: string;
    }
  | {
      status: "local-dev";
      message: string;
    }
  | {
      status: "missing-key";
      message: string;
    }
  | {
      status: "unknown";
      message: string;
    };

type SpeakOptions = {
  slow?: boolean;
};

const audioCache = new Map<string, string>();

let currentAudio: HTMLAudioElement | null = null;
let apiUnavailable = false;
let voicesPromise: Promise<SpeechSynthesisVoice[]> | null = null;

function getCacheKey(text: string, slow: boolean) {
  return `${slow ? "slow" : "normal"}:${text}`;
}

async function playAudioUrl(url: string) {
  window.speechSynthesis?.cancel();
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.currentTime = 0;
  }

  currentAudio = new Audio(url);
  await currentAudio.play();
}

async function requestAiSpeech(text: string, slow: boolean) {
  const key = getCacheKey(text, slow);
  const cached = audioCache.get(key);
  if (cached) {
    await playAudioUrl(cached);
    return;
  }

  const response = await fetch("/api/speak", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ text, slow }),
  });

  if (response.status === 404 || response.status === 503) {
    apiUnavailable = true;
    throw new Error("AI voice endpoint is unavailable");
  }

  if (!response.ok) {
    throw new Error("AI voice request failed");
  }

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  audioCache.set(key, url);
  await playAudioUrl(url);
}

function loadDeviceVoices() {
  if (!("speechSynthesis" in window)) {
    return Promise.resolve([]);
  }

  if (voicesPromise) {
    return voicesPromise;
  }

  voicesPromise = new Promise((resolve) => {
    const read = () => {
      const voices = window.speechSynthesis.getVoices();
      if (voices.length) {
        resolve(voices);
        return true;
      }
      return false;
    };

    if (read()) return;

    const timeout = window.setTimeout(() => {
      resolve(window.speechSynthesis.getVoices());
    }, 700);

    window.speechSynthesis.onvoiceschanged = () => {
      window.clearTimeout(timeout);
      resolve(window.speechSynthesis.getVoices());
    };
  });

  return voicesPromise;
}

function scoreItalianVoice(voice: SpeechSynthesisVoice) {
  const name = voice.name.toLowerCase();
  const lang = voice.lang.toLowerCase();
  let score = 0;

  if (lang === "it-it") score += 80;
  else if (lang.startsWith("it")) score += 60;
  if (name.includes("ital")) score += 25;
  if (name.includes("elsa") || name.includes("alice")) score += 18;
  if (name.includes("neural") || name.includes("natural")) score += 15;
  if (name.includes("premium") || name.includes("enhanced")) score += 12;
  if (name.includes("microsoft") || name.includes("google") || name.includes("apple")) score += 8;
  if (voice.localService === false) score += 4;

  return score;
}

async function getBestItalianVoice() {
  const voices = await loadDeviceVoices();
  return voices
    .filter((voice) => voice.lang.toLowerCase().startsWith("it") || voice.name.toLowerCase().includes("ital"))
    .sort((a, b) => scoreItalianVoice(b) - scoreItalianVoice(a))[0];
}

async function speakWithDeviceVoice(text: string, slow: boolean): Promise<SpeakResult> {
  if (!("speechSynthesis" in window)) {
    return {
      source: "none",
      message: "Hlas tady není dostupný.",
    };
  }

  const voice = await getBestItalianVoice();

  return new Promise((resolve) => {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "it-IT";
    utterance.rate = slow ? 0.62 : 0.82;
    utterance.pitch = 1.02;
    if (voice) utterance.voice = voice;

    utterance.onend = () => {
      resolve({
        source: "device",
        voiceName: voice?.name,
        message: voice
          ? `Použitý hlas zařízení: ${voice.name}.`
          : "AI hlas není dostupný, zařízení nemá italský hlas.",
      });
    };

    utterance.onerror = () => {
      resolve({
        source: "none",
        message: "Hlas se nepodařilo přehrát.",
      });
    };

    window.speechSynthesis.speak(utterance);
  });
}

export async function speakItalian(text: string, options: SpeakOptions = {}): Promise<SpeakResult> {
  const input = text.trim();
  const slow = Boolean(options.slow);
  if (!input) {
    return { source: "none", message: "Není co přehrát." };
  }

  if (!apiUnavailable && window.location.protocol !== "file:") {
    try {
      await requestAiSpeech(input, slow);
      return {
        source: "ai",
        message: slow ? "AI italský hlas, pomalý poslech." : "AI italský hlas.",
      };
    } catch {
      // Fall through to the best local Italian voice when the Vercel function
      // is not configured locally or the user is offline.
    }
  }

  return speakWithDeviceVoice(input, slow);
}

export async function getDeviceVoiceName() {
  const voice = await getBestItalianVoice();
  return voice?.name ?? null;
}

export async function checkAiVoiceReadiness(): Promise<VoiceReadiness> {
  try {
    const response = await fetch("/api/speak", {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
    });

    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("application/json")) {
      return {
        status: "local-dev",
        message: "Na lokálním Vite serveru běží fallback. Na Vercelu se použije AI hlas.",
      };
    }

    const payload = (await response.json()) as { ready?: boolean };

    if (response.ok && payload.ready) {
      return {
        status: "ready",
        message: "AI hlas je připravený.",
      };
    }

    if (response.status === 404) {
      return {
        status: "local-dev",
        message: "Na lokálním Vite serveru běží fallback. Na Vercelu se použije AI hlas.",
      };
    }

    if (response.status === 503) {
      return {
        status: "missing-key",
        message: "AI hlas čeká na OPENAI_API_KEY ve Vercelu.",
      };
    }

    return {
      status: "unknown",
      message: "AI hlas teď neodpověděl, použiju hlas zařízení.",
    };
  } catch {
    return {
      status: "unknown",
      message: "AI hlas teď neodpověděl, použiju hlas zařízení.",
    };
  }
}
