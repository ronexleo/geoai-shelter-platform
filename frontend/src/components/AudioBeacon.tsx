import { useEffect, useRef } from "react";
import { Volume2, VolumeX } from "lucide-react";

interface Props {
  enabled: boolean;
  onToggle: () => void;
  /** Relative bearing in degrees (-180..180): negative = left ear, positive = right ear */
  relativeBearingDeg: number | null;
  distanceMeters: number | null;
}

/**
 * T-Audio: Spatial Audio Beacon Navigation (Web Audio API Oscillator + StereoPanner + Gain).
 * Pans left/right by relative bearing and accelerates pulse rate as distance decreases
 * (1000ms at >=500m -> 200ms at <=20m). Cleanly stops on unmount or toggle off.
 */
export function AudioBeacon({ enabled, onToggle, relativeBearingDeg, distanceMeters }: Props) {
  const ctxRef = useRef<AudioContext | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!enabled) {
      if (timerRef.current) window.clearInterval(timerRef.current);
      timerRef.current = null;
      return;
    }

    const dist = distanceMeters ?? 250;
    const clampedDist = Math.max(20, Math.min(500, dist));
    const intervalMs = Math.round(200 + ((clampedDist - 20) / 480) * 800);
    const bearing = relativeBearingDeg ?? 0;
    const pan = Math.max(-1, Math.min(1, Math.sin((bearing * Math.PI) / 180)));

    const pulse = () => {
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtx) return;
        if (!ctxRef.current) ctxRef.current = new AudioCtx();
        const ctx = ctxRef.current;
        if (ctx.state === "suspended") ctx.resume().catch(() => {});

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        // Higher pitch when directly ahead or very close
        osc.frequency.value = clampedDist < 50 ? 920 : 660;
        gain.gain.setValueAtTime(0.12, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.11);

        if (typeof ctx.createStereoPanner === "function") {
          const panner = ctx.createStereoPanner();
          panner.pan.value = pan;
          osc.connect(gain);
          gain.connect(panner);
          panner.connect(ctx.destination);
        } else {
          osc.connect(gain);
          gain.connect(ctx.destination);
        }

        osc.start();
        osc.stop(ctx.currentTime + 0.12);
      } catch {
        // ignore audio context errors
      }
    };

    pulse();
    timerRef.current = window.setInterval(pulse, intervalMs);
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      timerRef.current = null;
    };
  }, [enabled, relativeBearingDeg, distanceMeters]);

  return (
    <button
      type="button"
      className={`btn btn-sm ${enabled ? "btn-primary" : ""}`}
      onClick={onToggle}
      aria-pressed={enabled}
      title="Spatial Audio Beacon for visually impaired navigation (stereo left/right pulse)"
    >
      {enabled ? <Volume2 size={13} /> : <VolumeX size={13} />} Beacon {enabled ? "ON" : "OFF"}
    </button>
  );
}
