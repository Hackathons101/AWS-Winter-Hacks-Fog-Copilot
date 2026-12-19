import type { Alert, AudioEngine, Severity } from '@fog/contracts';
import { MESSAGE_KEYS, formatMessage, type Lang } from '@fog/core';

const RANK: Record<Severity, number> = { none: 0, info: 1, caution: 2, critical: 3 };

export interface WebAudioEngineOptions {
  getLang: () => Lang;
  /** Where the pre-cached MP3s live: {baseUrl}/{lang}/{messageKey}.mp3 */
  baseUrl?: string;
}

interface Playing {
  severity: Severity;
  stop: () => void;
}

/**
 * Plays pre-cached MP3s by messageKey + lang through the Web Audio API.
 * Falls back to Web Speech when an MP3 is missing or not loaded yet.
 * Call unlock() from the "Start" tap handler (before any await).
 */
export class WebAudioEngine implements AudioEngine {
  private ctx: AudioContext | null = null;
  private readonly buffers = new Map<string, AudioBuffer | null>(); // null = known missing
  private playing: Playing | null = null;
  private readonly baseUrl: string;

  constructor(private readonly opts: WebAudioEngineOptions) {
    this.baseUrl = opts.baseUrl ?? '/audio';
  }

  async unlock(): Promise<void> {
    try {
      if (!this.ctx) {
        const AC: typeof AudioContext | undefined =
          window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AC) this.ctx = new AC();
      }
      const ctx = this.ctx;
      if (ctx) {
        if (ctx.state === 'suspended') await ctx.resume();
        // iOS: a silent sound inside the user gesture keeps the context usable later
        const src = ctx.createBufferSource();
        src.buffer = ctx.createBuffer(1, 1, 22050);
        src.connect(ctx.destination);
        src.start(0);
      }
      if ('speechSynthesis' in window) {
        const u = new SpeechSynthesisUtterance('');
        u.volume = 0;
        window.speechSynthesis.speak(u);
      }
      void this.preload(this.opts.getLang());
    } catch (err) {
      console.warn('Audio unlock failed:', err);
    }
  }

  /** Fetch and decode every message for a language. Missing files are remembered and skipped. */
  async preload(lang: Lang): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) return;
    await Promise.allSettled(
      MESSAGE_KEYS.map(async (key) => {
        const id = `${lang}/${key}`;
        if (this.buffers.has(id)) return;
        try {
          const res = await fetch(`${this.baseUrl}/${id}.mp3`);
          if (!res.ok) throw new Error(String(res.status));
          this.buffers.set(id, await ctx.decodeAudioData(await res.arrayBuffer()));
        } catch {
          this.buffers.set(id, null);
        }
      })
    );
  }

  play(a: Alert): void {
    try {
      if (performance.now() - a.t > a.ttlMs) return; // stale

      if (this.playing) {
        // Critical interrupts anything. Otherwise only a higher severity interrupts.
        if (a.severity === 'critical' || RANK[a.severity] > RANK[this.playing.severity]) {
          this.stopAll();
        } else {
          return; // the arbiter will repeat the alert after its cooldown if it still applies
        }
      }

      const lang = this.opts.getLang();
      const buf = this.buffers.get(`${lang}/${a.messageKey}`);
      if (this.ctx && buf) this.playBuffer(this.ctx, buf, a.severity);
      else this.speak(formatMessage(a.messageKey, lang), lang, a.severity);
    } catch (err) {
      console.warn('Alert playback failed:', err);
    }
  }

  stopAll(): void {
    this.playing?.stop();
    this.playing = null;
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  }

  private playBuffer(ctx: AudioContext, buf: AudioBuffer, severity: Severity): void {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    const entry: Playing = { severity, stop: () => { try { src.stop(); } catch { /* already stopped */ } } };
    this.playing = entry;
    src.onended = () => {
      if (this.playing === entry) this.playing = null;
    };
    src.start();
  }

  private speak(text: string, lang: Lang, severity: Severity): void {
    if (!text || !('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang === 'hi' ? 'hi-IN' : 'en-IN';
    const entry: Playing = { severity, stop: () => window.speechSynthesis.cancel() };
    this.playing = entry;
    const done = () => {
      if (this.playing === entry) this.playing = null;
    };
    u.onend = done;
    u.onerror = done;
    window.speechSynthesis.speak(u);
  }
}