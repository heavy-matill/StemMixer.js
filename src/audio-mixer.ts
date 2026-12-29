import { BeatGrid } from "./beat-grid";

export type MarkerMap = Record<number, string>;
export type TempoMap = Record<number, number>;
export type TimeSignatureMap = Record<number, string>;

export const METRONOME_SOUNDS = {
  click: { label: "Click", wave: "triangle", high: 1600, low: 1100, highEnd: 900, lowEnd: 600, sweep: 0.015, decay: 0.025, level: 1 },
  woodblock: { label: "Woodblock", wave: "sine", high: 1000, low: 650, highEnd: 520, lowEnd: 350, sweep: 0.02, decay: 0.045, level: 1 },
  electronic: { label: "Electronic", wave: "square", high: 1450, low: 980, highEnd: 1320, lowEnd: 880, sweep: 0.01, decay: 0.018, level: 0.55 },
  beep: { label: "Beep", wave: "sine", high: 1000, low: 750, highEnd: 1000, lowEnd: 750, sweep: 0.015, decay: 0.075, level: 0.8 },
} as const satisfies Record<string, {
  label: string;
  wave: OscillatorType;
  high: number;
  low: number;
  highEnd: number;
  lowEnd: number;
  sweep: number;
  decay: number;
  level: number;
}>;

export type MetronomeSound = keyof typeof METRONOME_SOUNDS;

export function isMetronomeSound(value: string): value is MetronomeSound {
  return typeof value === "string" && Object.hasOwn(METRONOME_SOUNDS, value);
}

export interface MixerOptions {
  metronomeEnabled?: boolean;
  countInEnabled?: boolean;
  metronomeGain?: number;
  metronomeSound?: MetronomeSound;
  compoundMeter?: boolean;
  mediaSessionControls?: boolean;
}

export interface MixerState {
  sourceId: string;
  urls: string[];
  names: string[];
  gains: number[];
  pans: number[];
  mutes: boolean[];
  duration: number;
  playTime: number;
  progress: number;
  loadingProgress: number;
  started: boolean;
  playing: boolean;
  markers: MarkerMap;
  tempos: TempoMap;
  timeSignatures: TimeSignatureMap;
  metronomeEnabled: boolean;
  countInEnabled: boolean;
  metronomeGain: number;
  metronomeSound: MetronomeSound;
  compoundMeter: boolean;
}

type Listener = (state: MixerState) => void;

// Time between a play request and the audio start, so every node can be scheduled for the same instant.
const START_DELAY = 0.05;
// Clicks are queued this far ahead; must exceed the 1 s timer throttling of background tabs.
const SCHEDULE_AHEAD = 1.5;
const SCHEDULER_INTERVAL_MS = 100;
const COUNT_IN_BARS = 2;
// Short ramp that avoids audible zipper noise and pops on level changes.
const SMOOTHING = 0.015;

interface Track {
  url: string;
  buffer: AudioBuffer;
  gain: GainNode;
  pan: StereoPannerNode;
  source: AudioBufferSourceNode | null;
}

export class AudioMixer {
  private static mediaSessionOwner: AudioMixer | null = null;
  readonly context: AudioContext;
  private state: MixerState;
  private tracks: Track[] = [];
  private listeners = new Set<Listener>();
  private startedAtContextTime = 0;
  private pausedAt = 0;
  private rafId: number | null = null;
  private schedulerTimer: number | null = null;
  private master: GainNode;
  private metronome: GainNode;
  private clicks = new Map<OscillatorNode, { when: number; accent: boolean }>();
  private beatGrid: BeatGrid | null = null;
  private startOffset = 0;
  private scheduledUntil = 0;
  // Bumped whenever the transport changes, so a pending play() knows it was superseded.
  private transportId = 0;
  private loading: AbortController | null = null;
  private mediaSessionControls: boolean;
  private metadata: MediaMetadataInit = {};

  constructor(options: MixerOptions = {}) {
    const metronomeSound = options.metronomeSound ?? "click";
    if (!isMetronomeSound(metronomeSound)) throw new RangeError(`Unknown metronome sound: ${metronomeSound}`);
    this.context = new AudioContext();
    this.mediaSessionControls = options.mediaSessionControls ?? false;
    this.master = this.context.createGain();
    this.master.connect(this.context.destination);
    this.state = {
      sourceId: "",
      urls: [],
      names: [],
      gains: [],
      pans: [],
      mutes: [],
      duration: 0,
      playTime: 0,
      progress: 0,
      loadingProgress: 0,
      started: false,
      playing: false,
      markers: {},
      tempos: {},
      timeSignatures: {},
      metronomeEnabled: options.metronomeEnabled ?? true,
      countInEnabled: options.countInEnabled ?? true,
      metronomeGain: options.metronomeGain ?? 1,
      metronomeSound,
      compoundMeter: options.compoundMeter ?? false,
    };
    this.metronome = this.context.createGain();
    this.metronome.gain.value = this.state.metronomeGain * 0.18;
    this.metronome.connect(this.master);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return () => this.listeners.delete(listener);
  }

  snapshot(): MixerState {
    return { ...this.state };
  }

  private emit(): void {
    const snapshot = this.snapshot();
    for (const listener of this.listeners) listener(snapshot);
  }

  async load(
    urls: string[],
    sourceId = "",
    maps: { markers?: MarkerMap; tempos?: TempoMap; timeSignatures?: TimeSignatureMap; metadata?: MediaMetadataInit } = {}
  ): Promise<void> {
    this.loading?.abort();
    const loading = new AbortController();
    this.loading = loading;
    this.metadata = maps.metadata ?? {};
    this.stop(0);
    for (const track of this.tracks) {
      track.gain.disconnect();
      track.pan.disconnect();
    }
    this.tracks = [];
    this.state = {
      ...this.state,
      sourceId,
      urls: [...urls],
      names: this.createNames(urls),
      gains: urls.map(() => 1),
      pans: urls.map(() => 0),
      mutes: urls.map(() => false),
      duration: 0,
      playTime: 0,
      progress: 0,
      loadingProgress: 0,
      markers: maps.markers ?? {},
      tempos: maps.tempos ?? {},
      timeSignatures: maps.timeSignatures ?? {},
      started: false,
      playing: false,
    };
    this.rebuildBeatGrid();
    this.emit();

    let loaded = 0;
    let buffers: AudioBuffer[];
    try {
      buffers = await Promise.all(urls.map(async (url) => {
        const response = await fetch(url, { signal: loading.signal });
        if (!response.ok) throw new Error(`Could not load ${url}: ${response.status}`);
        const buffer = await this.context.decodeAudioData(await response.arrayBuffer());
        if (!loading.signal.aborted) {
          // Stays below 1 until the tracks are actually playable.
          this.state.loadingProgress = ++loaded / (urls.length + 1);
          this.emit();
        }
        return buffer;
      }));
    } catch (error) {
      // A newer load() replaced this one; its failure is irrelevant.
      if (loading.signal.aborted) return;
      loading.abort();
      throw error;
    }
    if (loading.signal.aborted) return;

    // Tracks become visible to play() all at once, so a partial mix can never start.
    this.tracks = buffers.map((buffer, index) => {
      const gain = this.context.createGain();
      const pan = this.context.createStereoPanner();
      gain.connect(pan);
      pan.connect(this.master);
      gain.gain.value = this.state.mutes[index] ? 0 : this.state.gains[index];
      pan.pan.value = this.state.pans[index] / 90;
      return { url: urls[index], buffer, gain, pan, source: null };
    });
    this.state.loadingProgress = 1;
    this.state.duration = Math.max(0, ...buffers.map((buffer) => buffer.duration));
    this.updateMediaMetadata();
    if (this.mediaSessionControls) this.registerMediaSessionControls();
    this.emit();
  }

  /** Peak absolute amplitude per bin, across all channels of a loaded track. */
  getTrackWaveform(index: number, bins: number): Float32Array {
    if (!Number.isInteger(index) || index < 0 || index >= this.tracks.length) {
      throw new RangeError("Track index is not loaded.");
    }
    if (!Number.isInteger(bins) || bins < 1 || bins > 4096) {
      throw new RangeError("Waveform bin count must be an integer between 1 and 4096.");
    }
    const buffer = this.tracks[index].buffer;
    const peaks = new Float32Array(bins);
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const samples = buffer.getChannelData(channel);
      for (let bin = 0; bin < bins; bin++) {
        const start = Math.floor(bin * samples.length / bins);
        const end = Math.min(samples.length, Math.max(start + 1, Math.floor((bin + 1) * samples.length / bins)));
        for (let sample = start; sample < end; sample++) {
          peaks[bin] = Math.max(peaks[bin], Math.abs(samples[sample]));
        }
      }
    }
    return peaks;
  }

  private createNames(urls: string[]): string[] {
    if (urls.length < 2) {
      return urls.map((url) => decodeURIComponent(url.split("/").pop()?.split(".")[0] ?? "Track"));
    }
    let common = 0;
    while (common < urls[0].length && urls.every((url) => url[common] === urls[0][common])) common++;
    // Cut back to a separator so that e.g. "bass" and "backing" keep their shared "ba".
    const prefix = urls[0].slice(0, common).match(/^.*(?:%20|[/_\-. ])/)?.[0] ?? "";
    return urls.map((url) => decodeURIComponent(
      url.slice(prefix.length).replace(/(\.v[0-9]+)?(\.[0-9a-zA-Z-_]{8})?(\.[^.]+)$/, "")
    ));
  }

  setTrackGain(index: number, gain: number): void {
    if (index < 0 || index >= this.state.gains.length) return;
    this.state.gains[index] = gain;
    this.applyTrackGain(index);
    this.emit();
  }

  setTrackPan(index: number, pan: number): void {
    if (index < 0 || index >= this.state.pans.length) return;
    this.state.pans[index] = pan;
    this.tracks[index]?.pan.pan.setTargetAtTime(pan / 90, this.context.currentTime, SMOOTHING);
    this.emit();
  }

  setTrackMuted(index: number, muted: boolean): void {
    if (index < 0 || index >= this.state.mutes.length) return;
    this.state.mutes[index] = muted;
    this.applyTrackGain(index);
    this.emit();
  }

  private applyTrackGain(index: number): void {
    const gain = this.state.mutes[index] ? 0 : this.state.gains[index];
    this.tracks[index]?.gain.gain.setTargetAtTime(gain, this.context.currentTime, SMOOTHING);
  }

  setMetronomeEnabled(enabled: boolean): void {
    this.state.metronomeEnabled = enabled;
    this.rescheduleClicks();
    this.emit();
  }

  setCountInEnabled(enabled: boolean): void {
    this.state.countInEnabled = enabled;
    this.emit();
  }

  setMetronomeGain(gain: number): void {
    this.state.metronomeGain = gain;
    this.metronome.gain.setTargetAtTime(gain * 0.18, this.context.currentTime, SMOOTHING);
    this.emit();
  }

  setMetronomeSound(sound: MetronomeSound): void {
    if (!isMetronomeSound(sound)) throw new RangeError(`Unknown metronome sound: ${sound}`);
    if (sound === this.state.metronomeSound) return;
    this.state.metronomeSound = sound;
    const now = this.context.currentTime;
    const futureClicks = [...this.clicks.values()].filter(({ when }) => when >= now);
    this.cancelClicks(now);
    for (const { accent, when } of futureClicks) this.click(accent, when);
    this.emit();
  }

  setCompoundMeter(enabled: boolean): void {
    if (this.state.compoundMeter === enabled) return;
    this.state.compoundMeter = enabled;
    this.rebuildBeatGrid();
    this.emit();
  }

  setMediaSessionControls(enabled: boolean): void {
    if (enabled && !("mediaSession" in navigator)) throw new Error("Media-session controls are not supported.");
    this.mediaSessionControls = enabled;
    if (enabled && this.tracks.length) this.registerMediaSessionControls();
    if (!enabled) this.unregisterMediaSessionControls();
  }

  async play(offset = this.pausedAt): Promise<void> {
    if (!this.tracks.length) return;
    const transportId = ++this.transportId;
    if (this.context.state !== "running") {
      await this.context.resume();
      if (transportId !== this.transportId) return;
    }
    this.halt();

    const position = Math.min(Math.max(offset, 0), this.state.duration);
    this.startOffset = position < this.state.duration ? position : 0;
    this.pausedAt = this.startOffset;

    const countIn = this.state.metronomeEnabled && this.state.countInEnabled
      ? this.beatGrid?.countIn(this.startOffset, COUNT_IN_BARS) ?? []
      : [];
    const countInDuration = countIn.length ? this.startOffset - countIn[0].time : 0;
    const startAt = this.context.currentTime + START_DELAY + countInDuration;

    // Everything is queued on the audio clock: song position p plays at startedAtContextTime + p.
    this.startedAtContextTime = startAt - this.startOffset;
    this.startSources(this.startOffset, startAt);
    for (const beat of countIn) this.click(beat.accent, this.startedAtContextTime + beat.time);
    this.scheduledUntil = this.startOffset;

    this.state.started = true;
    this.state.playing = true;
    this.updateMediaPlayback("playing");
    this.scheduleClicks();
    this.schedulerTimer = window.setInterval(this.tick, SCHEDULER_INTERVAL_MS);
    this.updatePlayTime();
  }

  pause(): void {
    this.transportId++;
    if (!this.state.playing) return;
    this.pausedAt = this.songPosition();
    this.halt();
    this.state.playing = false;
    this.state.playTime = this.pausedAt;
    this.state.progress = this.state.duration ? this.pausedAt / this.state.duration : 0;
    this.updateMediaPlayback("paused");
    this.emit();
  }

  stop(offset = 0): void {
    this.transportId++;
    this.halt();
    this.pausedAt = Math.min(Math.max(offset, 0), this.state.duration);
    this.state.playTime = this.pausedAt;
    this.state.progress = this.state.duration ? this.pausedAt / this.state.duration : 0;
    this.state.started = false;
    this.state.playing = false;
    this.updateMediaPlayback("paused");
    this.emit();
  }

  seek(offset: number): void {
    const wasPlaying = this.state.playing;
    this.stop(offset);
    if (wasPlaying) {
      void this.play(offset).catch((error: unknown) => console.error("Playback after seeking failed:", error));
    }
  }

  rewind(): void {
    this.seek(0);
  }

  setMarkers(markers: MarkerMap): void {
    this.state.markers = markers;
    this.emit();
  }

  setTempos(tempos: TempoMap): void {
    this.state.tempos = tempos;
    this.rebuildBeatGrid();
    this.emit();
  }

  setTimeSignatures(timeSignatures: TimeSignatureMap): void {
    this.state.timeSignatures = timeSignatures;
    this.rebuildBeatGrid();
    this.emit();
  }

  private startSources(offset: number, when: number): void {
    for (const track of this.tracks) {
      // A stem shorter than the song may already be over.
      if (offset >= track.buffer.duration) continue;
      const source = this.context.createBufferSource();
      source.buffer = track.buffer;
      source.connect(track.gain);
      source.start(when, offset);
      track.source = source;
    }
  }

  private stopSources(): void {
    for (const track of this.tracks) {
      if (track.source) {
        track.source.stop();
        track.source.disconnect();
        track.source = null;
      }
    }
  }

  /** Silences all audio and cancels timers without touching the playback state. */
  private halt(): void {
    this.stopSources();
    this.cancelClicks();
    if (this.schedulerTimer !== null) window.clearInterval(this.schedulerTimer);
    this.schedulerTimer = null;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
  }

  /** Current song position; holds at the start offset during the count-in. */
  private songPosition(): number {
    const position = this.context.currentTime - this.startedAtContextTime;
    return Math.min(Math.max(position, this.startOffset), this.state.duration);
  }

  // Runs on a timer rather than animation frames so it keeps working in background tabs.
  private tick = (): void => {
    if (this.songPosition() >= this.state.duration) {
      this.stop(this.state.duration);
      return;
    }
    this.scheduleClicks();
  };

  private updatePlayTime = (): void => {
    if (!this.state.playing) return;
    this.pausedAt = this.songPosition();
    if (this.pausedAt >= this.state.duration) {
      this.stop(this.state.duration);
      return;
    }
    this.state.playTime = this.pausedAt;
    this.state.progress = this.state.duration ? this.pausedAt / this.state.duration : 0;
    this.emit();
    this.rafId = requestAnimationFrame(this.updatePlayTime);
  };

  private rebuildBeatGrid(): void {
    this.beatGrid = BeatGrid.create(this.state.tempos, this.state.timeSignatures, this.state.compoundMeter);
    this.rescheduleClicks();
  }

  private scheduleClicks(): void {
    if (!this.state.playing || !this.state.metronomeEnabled || !this.beatGrid) return;
    const now = this.context.currentTime - this.startedAtContextTime;
    const from = Math.max(this.scheduledUntil, now);
    const to = Math.min(now + SCHEDULE_AHEAD, this.state.duration);
    if (to <= from) return;
    for (const beat of this.beatGrid.beatsBetween(from, to)) {
      this.click(beat.accent, this.startedAtContextTime + beat.time);
    }
    this.scheduledUntil = to;
  }

  /** Replaces the queued song clicks; count-in clicks are left alone unless the metronome is off. */
  private rescheduleClicks(): void {
    if (!this.state.playing) return;
    const songStart = this.startedAtContextTime + this.startOffset;
    this.cancelClicks(this.state.metronomeEnabled ? Math.max(songStart, this.context.currentTime) : 0);
    this.scheduledUntil = Math.max(this.startOffset, this.context.currentTime - this.startedAtContextTime);
    this.scheduleClicks();
  }

  private click(accent: boolean, when: number): void {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    const sound = METRONOME_SOUNDS[this.state.metronomeSound];
    oscillator.type = sound.wave;
    oscillator.frequency.setValueAtTime(accent ? sound.high : sound.low, when);
    oscillator.frequency.exponentialRampToValueAtTime(accent ? sound.highEnd : sound.lowEnd, when + sound.sweep);
    envelope.gain.setValueAtTime(0, when);
    envelope.gain.linearRampToValueAtTime(sound.level, when + 0.0005);
    envelope.gain.exponentialRampToValueAtTime(0.001, when + sound.decay);
    oscillator.connect(envelope);
    envelope.connect(this.metronome);
    oscillator.onended = () => {
      envelope.disconnect();
      this.clicks.delete(oscillator);
    };
    oscillator.start(when);
    oscillator.stop(when + sound.decay + 0.001);
    this.clicks.set(oscillator, { when, accent });
  }

  private cancelClicks(from = 0): void {
    for (const [oscillator, { when }] of this.clicks) {
      if (when < from) continue;
      oscillator.stop();
      oscillator.disconnect();
      this.clicks.delete(oscillator);
    }
  }

  private updateMediaMetadata(): void {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: this.state.sourceId || "Unknown title", ...this.metadata });
  }

  private registerMediaSessionControls(): void {
    if (!("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    session.setActionHandler("play", () => {
      void this.play().catch((error: unknown) => console.error("Media-session playback failed:", error));
    });
    session.setActionHandler("pause", () => this.pause());
    session.setActionHandler("seekto", (details) => {
      if (details.seekTime !== undefined) this.seek(details.seekTime);
    });
    AudioMixer.mediaSessionOwner = this;
  }

  private unregisterMediaSessionControls(): void {
    if (AudioMixer.mediaSessionOwner !== this || !("mediaSession" in navigator)) return;
    for (const action of ["play", "pause", "seekto"] as const) {
      navigator.mediaSession.setActionHandler(action, null);
    }
    AudioMixer.mediaSessionOwner = null;
  }

  private updateMediaPlayback(state: MediaSessionPlaybackState): void {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.playbackState = state;
    if (Number.isFinite(this.state.duration)) {
      navigator.mediaSession.setPositionState({
        duration: this.state.duration,
        position: Math.min(this.pausedAt, this.state.duration),
        playbackRate: 1,
      });
    }
  }

  destroy(): void {
    this.loading?.abort();
    this.stop();
    this.listeners.clear();
    this.unregisterMediaSessionControls();
    if (this.context.state !== "closed") void this.context.close();
  }
}
