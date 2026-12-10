"use client";

import { useEffect, useRef, useState } from "react";
import { ExternalLink, Pause, Play, RotateCcw, RotateCw, Volume2 } from "lucide-react";

interface AudioWavePlayerProps {
  src: string;
  durationHintSeconds?: number;
}

const BARS = [
  28, 52, 74, 42, 86, 60, 94, 48, 70, 82, 36, 65, 90, 54, 76, 40, 68, 84, 46, 72, 58, 88, 38,
  62, 74, 44, 80, 56,
];

export function AudioWavePlayer({ src, durationHintSeconds = 0 }: AudioWavePlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const draggingRef = useRef(false);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(durationHintSeconds);
  const [rate, setRate] = useState<1 | 1.25 | 1.5>(1);
  const [audioError, setAudioError] = useState<string | null>(null);

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(durationHintSeconds);
    setAudioError(null);
    pendingSeekRef.current = null;
  }, [src, durationHintSeconds]);

  const effectiveDuration =
    Number.isFinite(duration) && duration > 0 ? duration : durationHintSeconds || 0;

  function applySeek(targetSeconds: number) {
    const audio = audioRef.current;
    const maxSec = effectiveDuration;
    const clamped = Math.max(0, maxSec > 0 ? Math.min(targetSeconds, maxSec) : targetSeconds);
    setCurrentTime(clamped);

    if (!audio) return;
    if (audio.readyState >= 1) {
      audio.currentTime = clamped;
      pendingSeekRef.current = null;
    } else {
      pendingSeekRef.current = clamped;
      audio.load();
    }
  }

  function togglePlay() {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      audio
        .play()
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false));
    }
  }

  function cycleRate() {
    const next = rate === 1 ? 1.25 : rate === 1.25 ? 1.5 : 1;
    setRate(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  }

  function seekFromPointerClientX(clientX: number) {
    const el = trackRef.current;
    if (!el || effectiveDuration <= 0) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    applySeek(ratio * effectiveDuration);
  }

  const fmt = (s: number) => {
    const sec = Math.max(0, Math.floor(Number.isFinite(s) ? s : 0));
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
  };

  const progressPct =
    effectiveDuration > 0 ? Math.min(100, (currentTime / effectiveDuration) * 100) : 0;

  return (
    <div className="space-y-3">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onTimeUpdate={(e) => {
          if (!draggingRef.current) {
            setCurrentTime(e.currentTarget.currentTime);
          }
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
          if (pendingSeekRef.current !== null) {
            e.currentTarget.currentTime = pendingSeekRef.current;
            pendingSeekRef.current = null;
          }
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onCanPlay={() => setAudioError(null)}
        onError={() => setAudioError("Could not load audio stream for this call.")}
        onEnded={() => setPlaying(false)}
      />

      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-[#732F42]">
          <Volume2 className="h-3.5 w-3.5" />
          Voice Recording
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => applySeek(currentTime - 10)}
            className="rounded-lg border border-[#E5D6DA] bg-[#F4EFF0] px-1.5 py-0.5 text-[10px] font-bold text-[#6E585E] hover:text-[#732F42] cursor-pointer"
            title="Back 10s"
          >
            <span className="inline-flex items-center gap-0.5">
              <RotateCcw className="h-2.5 w-2.5" />
              10s
            </span>
          </button>
          <button
            type="button"
            onClick={() => applySeek(currentTime + 10)}
            className="rounded-lg border border-[#E5D6DA] bg-[#F4EFF0] px-1.5 py-0.5 text-[10px] font-bold text-[#6E585E] hover:text-[#732F42] cursor-pointer"
            title="Forward 10s"
          >
            <span className="inline-flex items-center gap-0.5">
              10s
              <RotateCw className="h-2.5 w-2.5" />
            </span>
          </button>
          <button
            type="button"
            onClick={cycleRate}
            className="rounded-lg border border-[#E5D6DA] bg-[#F4EFF0] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#6E585E] hover:text-[#24161A] cursor-pointer"
          >
            {rate}x
          </button>
          <a
            href={src}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#8B3D52] hover:underline"
          >
            Open <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>

      <div className="rounded-xl border border-[#E5D6DA] bg-[#F4EFF0] p-3 space-y-2">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={togglePlay}
            className="btn-claret flex h-9 w-9 shrink-0 items-center justify-center rounded-full cursor-pointer"
            aria-label={playing ? "Pause audio" : "Play audio"}
          >
            {playing ? (
              <Pause className="h-4 w-4" />
            ) : (
              <Play className="h-4 w-4 translate-x-0.5" />
            )}
          </button>

          {/* Clickable / Draggable Waveform Track */}
          <div
            ref={trackRef}
            onPointerDown={(e) => {
              draggingRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              seekFromPointerClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if (draggingRef.current) seekFromPointerClientX(e.clientX);
            }}
            onPointerUp={() => {
              draggingRef.current = false;
            }}
            className="flex flex-1 items-center gap-1 h-9 cursor-pointer select-none touch-none"
            title="Click or drag anywhere to jump"
          >
            {BARS.map((height, i) => {
              const barPct = ((i + 0.5) / BARS.length) * 100;
              const active = barPct <= progressPct;
              return (
                <span
                  key={i}
                  className={`flex-1 rounded-full transition-colors duration-100 ${
                    active ? "bg-[#8B3D52]" : "bg-[#D8B9C2] hover:bg-[#A8596E]"
                  }`}
                  style={{ height: `${height}%` }}
                />
              );
            })}
          </div>

          <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-[#6E585E]">
            {fmt(currentTime)} / {fmt(effectiveDuration)}
          </span>
        </div>

        {/* Precision Scrubbing Slider */}
        <input
          type="range"
          min={0}
          max={effectiveDuration > 0 ? effectiveDuration : 100}
          step={0.5}
          value={Math.min(currentTime, effectiveDuration || 100)}
          disabled={effectiveDuration <= 0}
          onChange={(e) => applySeek(Number(e.target.value))}
          aria-label="Seek audio position"
          className="w-full h-1.5 accent-[#8B3D52] cursor-pointer"
        />
        {audioError && (
          <p className="text-[11px] font-semibold text-[#991B1B]">{audioError}</p>
        )}
      </div>
    </div>
  );
}
