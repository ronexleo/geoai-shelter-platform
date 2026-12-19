/**
 * Single-Channel Neural Indian Multilingual Voice Engine (12 Indian Languages).
 *
 * - Primary: Studio-grade Microsoft Azure Neural Indian voices via `/api/tts` (cached in-memory as Blob URLs for instant 0ms replay).
 * - Automatic Fallback: Highest-ranked browser Natural/Neural Indian voice when offline.
 * - Uses monotonic `speechGenId` so two voices can never overlap during rapid navigation turns.
 */

import type { IndianLangCode } from "./languages";

let cachedVoices: SpeechSynthesisVoice[] = [];
let initialized = false;
let activeAudio: HTMLAudioElement | null = null;
let speechGenId = 0;

// Bounded client-side MP3 Blob URL cache for instant repeat navigation prompts
const AUDIO_CACHE_MAX = 40;
const audioBlobCache = new Map<string, string>();

export function initVoiceEngine(): void {
  if (initialized || typeof window === "undefined" || !("speechSynthesis" in window)) return;
  initialized = true;
  const load = () => {
    cachedVoices = window.speechSynthesis.getVoices() || [];
  };
  load();
  window.speechSynthesis.addEventListener?.("voiceschanged", load);
}

function scoreVoice(voice: SpeechSynthesisVoice, targetLang: IndianLangCode): number {
  const vLang = (voice.lang || "").toLowerCase().replace("_", "-");
  const target = targetLang.toLowerCase();
  const base = target.split("-")[0];
  const name = (voice.name || "").toLowerCase();

  let score = 0;
  if (vLang === target) score += 130;
  else if (vLang.startsWith(`${base}-`) || vLang === base) score += 90;
  else if (vLang === "en-in") score += 35;
  else return -1;

  if (name.includes("neerja") || name.includes("swara") || name.includes("prabhat")) score += 60;
  if (name.includes("natural") || name.includes("neural") || name.includes("online")) score += 50;
  if (name.includes("google") || name.includes("india")) score += 35;
  return score;
}

export function pickBestVoice(lang: IndianLangCode): SpeechSynthesisVoice | null {
  initVoiceEngine();
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = cachedVoices.length ? cachedVoices : window.speechSynthesis.getVoices();
  let best: SpeechSynthesisVoice | null = null;
  let bestScore = -1;
  for (const v of voices) {
    const sc = scoreVoice(v, lang);
    if (sc > bestScore) {
      bestScore = sc;
      best = v;
    }
  }
  return best;
}

/** Expand road & unit abbreviations so spoken navigation sounds crisp and human-like. */
function cleanForSpeech(raw: string): string {
  return raw
    .replace(/\[DEMO\]/gi, "")
    .replace(/\[SIMULATED\]/gi, "")
    .replace(/\bunnamed\s+road\b/gi, "the road")
    .replace(/\bNH[\s-]?(\d+[A-Z]?)\b/g, "National Highway $1")
    .replace(/\bSH[\s-]?(\d+[A-Z]?)\b/g, "State Highway $1")
    .replace(/\b(\d+(?:\.\d+)?)\s*km\b/gi, "$1 kilometers")
    .replace(/\b(\d+)\s*m\b/gi, "$1 meters")
    .replace(/\b(\d+)\s*min\b/gi, "$1 minutes")
    .replace(/\bRd\b\.?/g, "Road")
    .replace(/\bSq\b\.?/g, "Square")
    .replace(/\bGovt\b\.?/gi, "Government")
    .replace(/\bDr\b\.?/g, "Doctor")
    .replace(/[•·|—–]/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
}

function chunkText(text: string, maxLen = 220): string[] {
  if (text.length <= maxLen) return [text];
  const sentences = text.split(/(?<=[.!?।])\s+/);
  const chunks: string[] = [];
  let cur = "";
  for (const s of sentences) {
    if ((cur + " " + s).trim().length <= maxLen) {
      cur = (cur + " " + s).trim();
    } else {
      if (cur) chunks.push(cur);
      cur = s.trim();
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

export function stopSpeaking(): void {
  speechGenId += 1;
  if (activeAudio) {
    try {
      activeAudio.onended = null;
      activeAudio.onerror = null;
      activeAudio.pause();
      activeAudio.src = "";
    } catch {
      // ignore
    }
    activeAudio = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

function speakOfflineFallback(chunks: string[], lang: IndianLangCode, myGen: number, onEnd?: () => void) {
  if (myGen !== speechGenId || typeof window === "undefined" || !("speechSynthesis" in window)) {
    onEnd?.();
    return;
  }
  window.speechSynthesis.cancel();
  const voice = pickBestVoice(lang);
  chunks.forEach((chunk, idx) => {
    const utter = new SpeechSynthesisUtterance(chunk);
    utter.lang = voice?.lang || lang;
    if (voice) utter.voice = voice;
    utter.rate = 0.98;
    utter.pitch = 1.0;
    if (idx === chunks.length - 1 && onEnd) {
      utter.onend = () => {
        if (myGen === speechGenId) onEnd();
      };
      utter.onerror = () => {
        if (myGen === speechGenId) onEnd();
      };
    }
    window.speechSynthesis.speak(utter);
  });
}

async function fetchNeuralAudioUrl(chunk: string, lang: IndianLangCode): Promise<string | null> {
  const key = `${lang}::${chunk}`;
  const hit = audioBlobCache.get(key);
  if (hit) {
    // Refresh LRU order
    audioBlobCache.delete(key);
    audioBlobCache.set(key, hit);
    return hit;
  }
  try {
    const url = `/api/tts?lang=${encodeURIComponent(lang)}&text=${encodeURIComponent(chunk)}`;
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    if (!blob || blob.size < 200) return null;
    const objUrl = URL.createObjectURL(blob);
    audioBlobCache.set(key, objUrl);
    if (audioBlobCache.size > AUDIO_CACHE_MAX) {
      const oldestKey = audioBlobCache.keys().next().value;
      if (oldestKey) {
        const oldUrl = audioBlobCache.get(oldestKey);
        if (oldUrl) URL.revokeObjectURL(oldUrl);
        audioBlobCache.delete(oldestKey);
      }
    }
    return objUrl;
  } catch {
    return null;
  }
}

export function speakText(
  rawText: string,
  lang: IndianLangCode,
  onEnd?: () => void
): boolean {
  if (typeof window === "undefined") return false;
  const cleaned = cleanForSpeech(rawText);
  if (!cleaned) return false;

  stopSpeaking();
  const myGen = speechGenId;
  const chunks = chunkText(cleaned);

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    speakOfflineFallback(chunks, lang, myGen, onEnd);
    return true;
  }

  let idx = 0;
  const playNext = async () => {
    if (myGen !== speechGenId || idx >= chunks.length) {
      if (myGen === speechGenId) {
        activeAudio = null;
        onEnd?.();
      }
      return;
    }
    const chunk = chunks[idx++];
    // Pre-fetch next chunk in background while current plays for seamless multi-sentence speech
    if (idx < chunks.length) {
      fetchNeuralAudioUrl(chunks[idx], lang).catch(() => {});
    }
    const blobUrl = await fetchNeuralAudioUrl(chunk, lang);
    if (myGen !== speechGenId) return;
    if (!blobUrl) {
      speakOfflineFallback(chunks.slice(idx - 1), lang, myGen, onEnd);
      return;
    }
    const audio = new Audio(blobUrl);
    activeAudio = audio;
    audio.onended = () => {
      if (myGen === speechGenId) playNext();
    };
    audio.onerror = () => {
      if (myGen !== speechGenId) return;
      activeAudio = null;
      speakOfflineFallback(chunks.slice(idx - 1), lang, myGen, onEnd);
    };
    audio.play().catch(() => {
      if (myGen !== speechGenId) return;
      activeAudio = null;
      speakOfflineFallback(chunks.slice(idx - 1), lang, myGen, onEnd);
    });
  };
  playNext();
  return true;
}
