import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true, ws: false }, appType: "custom" });
after(() => server.close());
const { AudioMixer } = await server.ssrLoadModule("/src/audio-mixer.ts");
const { BeatGrid } = await server.ssrLoadModule("/src/beat-grid.ts");

class AudioParamMock {
  value = 0;
  events = [];
  setValueAtTime(value, time) { this.events.push({ value, time }); }
  linearRampToValueAtTime(value, time) { this.events.push({ value, time }); }
  exponentialRampToValueAtTime(value, time) { this.events.push({ value, time }); }
  setTargetAtTime() {}
}

class NodeMock {
  connections = [];
  connect(node) { this.connections.push(node); }
  disconnect() {}
}

class ContextMock {
  currentTime = 10;
  state = "running";
  destination = new NodeMock();
  oscillators = [];
  sources = [];
  createGain() { return Object.assign(new NodeMock(), { gain: new AudioParamMock() }); }
  createStereoPanner() { return Object.assign(new NodeMock(), { pan: new AudioParamMock() }); }
  createBufferSource() {
    const source = Object.assign(new NodeMock(), {
      start(when, offset) { this.startTime = when; this.offset = offset; },
      stop() { this.stopped = true; },
    });
    this.sources.push(source);
    return source;
  }
  createOscillator() {
    const oscillator = Object.assign(new NodeMock(), {
      frequency: new AudioParamMock(),
      start(when) { this.startTime = when; },
      stop(when) { this.stopTime = when; },
    });
    this.oscillators.push(oscillator);
    return oscillator;
  }
  async decodeAudioData() { return { duration: 8 }; }
  async close() { this.state = "closed"; }
}

test("synthesizes timed, accented clicks and cancels them when disabled", async () => {
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const originals = {
    AudioContext: globalThis.AudioContext,
    fetch: globalThis.fetch,
    window: globalThis.window,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  globalThis.AudioContext = ContextMock;
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) });
  globalThis.window = { setInterval, clearInterval };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  if (!navigatorDescriptor) Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });
  const mixer = new AudioMixer();
  try {
    await mixer.load(["track.wav"], "", { tempos: { 0: 500000 }, timeSignatures: { 0: "4/4" } });
    await mixer.play();
    const { oscillators, sources } = mixer.context;
    assert.equal(oscillators.length, 8);
    assert.equal(oscillators[0].startTime, sources[0].startTime - 4);
    assert.equal(oscillators[1].startTime - oscillators[0].startTime, 0.5);
    assert.ok(oscillators[0].frequency.events[0].value > oscillators[1].frequency.events[0].value);
    for (const oscillator of oscillators) {
      const envelope = oscillator.connections[0].gain.events;
      assert.equal(envelope[0].value, 0);
      assert.ok(envelope[1].value > envelope[2].value);
      assert.ok(oscillator.stopTime - oscillator.startTime < 0.05);
    }

    const initial = oscillators.slice();
    mixer.context.currentTime = initial[1].startTime + 0.01;
    const futureTimes = initial.slice(2).map((oscillator) => oscillator.startTime);
    const sounds = new Set();
    let previous = initial;
    for (const sound of ["woodblock", "electronic", "beep", "click"]) {
      const before = oscillators.length;
      mixer.setMetronomeSound(sound);
      const replacements = oscillators.slice(before);
      assert.equal(mixer.snapshot().metronomeSound, sound);
      assert.deepEqual(replacements.map((oscillator) => oscillator.startTime), futureTimes);
      assert.ok(previous.slice(previous === initial ? 2 : 0).every((oscillator) => oscillator.stopTime === undefined));
      assert.ok(replacements[2].frequency.events[0].value > replacements[3].frequency.events[0].value);
      sounds.add(`${replacements[0].type}:${replacements[0].frequency.events[0].value}:${replacements[0].stopTime - replacements[0].startTime}`);
      previous = replacements;
    }
    assert.equal(sounds.size, 4);
    assert.throws(() => mixer.setMetronomeSound("invalid"), /Unknown metronome sound/);
    assert.equal(mixer.snapshot().metronomeSound, "click");
    mixer.setMetronomeEnabled(false);
    assert.ok(oscillators.every((oscillator) => oscillator.stopTime === undefined));

    mixer.pause();
    mixer.setCountInEnabled(false);
    mixer.setMetronomeSound("beep");
    mixer.setMetronomeEnabled(true);
    const beforePlayback = oscillators.length;
    await mixer.play();
    const playbackClicks = oscillators.slice(beforePlayback);
    assert.ok(playbackClicks.length > 0);
    assert.equal(playbackClicks[0].startTime, sources.at(-1).startTime);
    mixer.setMetronomeSound("woodblock");
    assert.deepEqual(
      oscillators.slice(beforePlayback + playbackClicks.length).map((oscillator) => oscillator.startTime),
      playbackClicks.map((oscillator) => oscillator.startTime),
    );
  } finally {
    mixer.destroy();
    Object.assign(globalThis, originals);
    if (!navigatorDescriptor) delete globalThis.navigator;
  }
});

test("playback sources follow solo, mute and playback rate", async () => {
  const originals = {
    AudioContext: globalThis.AudioContext,
    window: globalThis.window,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  globalThis.AudioContext = ContextMock;
  globalThis.window = { setInterval, clearInterval };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  const mixer = new AudioMixer();
  const starts = [];
  const gains = [];
  const source = {
    duration: 20,
    trackNames: ["Trumpet", "Bass"],
    start(offset, when, rate) { starts.push({ offset, when, rate }); },
    stop() {},
    setTrackGain(index, gain) { gains[index] = gain; },
    setTrackPan() {},
  };
  try {
    mixer.loadSource(source, "Score", { tempos: { 0: 500000 }, timeSignatures: { 0: "4/4" } });
    mixer.setTrackSolo(1, true);
    assert.deepEqual(gains, [0, 1]);
    mixer.setTrackMuted(1, true);
    assert.deepEqual(gains, [0, 0]);
    mixer.setTrackSolo(1, false);
    assert.deepEqual(gains, [1, 0]);

    mixer.setPlaybackRate(0.5);
    await mixer.play();
    // Two bars at 120 BPM last 4 s, or 8 s at half speed.
    assert.ok(Math.abs(starts[0].when - 18.05) < 1e-9);
    assert.equal(starts[0].rate, 0.5);
    mixer.context.currentTime = starts[0].when + 4;
    mixer.setPlaybackRate(2);
    assert.equal(starts[1].rate, 2);
    assert.ok(Math.abs(starts[1].offset - 2) < 1e-9);
    assert.ok(Math.abs(starts[1].when - mixer.context.currentTime - 0.05) < 1e-9, "no count-in on rate change");
  } finally {
    mixer.destroy();
    Object.assign(globalThis, originals);
  }
});

test("loops stems and metronome on the audio clock and cleans up", async () => {
  const originals = {
    AudioContext: globalThis.AudioContext, fetch: globalThis.fetch, window: globalThis.window,
    requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  let tick;
  globalThis.AudioContext = ContextMock;
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) });
  globalThis.window = { setInterval(callback) { tick = callback; return 1; }, clearInterval() { tick = null; } };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  const mixer = new AudioMixer({ countInEnabled: false });
  try {
    await mixer.load(["track.wav"], "", { tempos: { 0: 500000 }, timeSignatures: { 0: "4/4" } });
    assert.throws(() => mixer.setLoop({ start: 3, end: 3 }), RangeError);
    assert.throws(() => mixer.setLoop({ start: NaN, end: 4 }), RangeError);
    assert.throws(() => mixer.setLoop({ start: 0, end: 9 }), RangeError);
    mixer.setLoop({ start: 1, end: 3 });
    const snapshot = mixer.snapshot();
    snapshot.loop.start = 7;
    assert.equal(mixer.snapshot().loop.start, 1);
    await mixer.play();
    const source = mixer.context.sources.at(-1);
    assert.equal(source.offset, 1);
    assert.equal(source.loop, true);
    assert.equal(source.loopStart, 1);
    assert.equal(source.loopEnd, 3);
    const start = source.startTime;
    mixer.context.currentTime = start + 2.3;
    tick();
    mixer.pause();
    assert.ok(Math.abs(mixer.snapshot().playTime - 1.3) < 1e-8);
    assert.ok(source.stopped);
    assert.equal(tick, null);
    await mixer.play();
    mixer.setLoop(null);
    assert.equal(mixer.context.sources.at(-1).loop, undefined);
    mixer.destroy();
    assert.equal(tick, null);
  } finally {
    mixer.destroy();
    Object.assign(globalThis, originals);
  }
});

test("looped clicks follow repeated song beats without repeating the count-in", async () => {
  const originals = {
    AudioContext: globalThis.AudioContext, fetch: globalThis.fetch, window: globalThis.window,
    requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  let tick;
  globalThis.AudioContext = ContextMock;
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) });
  globalThis.window = { setInterval(callback) { tick = callback; return 1; }, clearInterval() { tick = null; } };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  const mixer = new AudioMixer({ countInEnabled: false });
  try {
    await mixer.load(["track.wav"], "", { tempos: { 0: 500000 }, timeSignatures: { 0: "4/4" } });
    mixer.setLoop({ start: 1, end: 2 });
    await mixer.play();
    const start = mixer.context.sources.at(-1).startTime;
    mixer.context.currentTime = start + 0.9;
    tick();
    const times = mixer.context.oscillators.map((click) => Number((click.startTime - start).toFixed(3)));
    assert.deepEqual(times, [0, 0.5, 1, 1.5, 2]);
  } finally {
    mixer.destroy();
    Object.assign(globalThis, originals);
  }
});

test("short stems preserve silence until the end of each passage", async () => {
  const originals = { AudioContext: globalThis.AudioContext, fetch: globalThis.fetch, window: globalThis.window,
    requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
  globalThis.AudioContext = ContextMock;
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) });
  globalThis.window = { setInterval, clearInterval };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  const mixer = new AudioMixer({ metronomeEnabled: false });
  const samples = new Float32Array([1, 2, 3, 4]);
  let count = 0;
  mixer.context.decodeAudioData = async () => ++count === 1
    ? { duration: 2, sampleRate: 2, numberOfChannels: 1, getChannelData: () => samples }
    : { duration: 8 };
  mixer.context.createBuffer = (channels, length, sampleRate) => {
    const data = new Float32Array(length);
    return { numberOfChannels: channels, length, sampleRate, data,
      copyToChannel(input) { data.set(input); } };
  };
  try {
    await mixer.load(["short.wav", "long.wav"]);
    mixer.setLoop({ start: 1, end: 3 });
    await mixer.play(2.5);
    const short = mixer.context.sources[0];
    assert.equal(short.offset, 2.5);
    assert.deepEqual([...short.buffer.data], [1, 2, 3, 4, 0, 0]);
    assert.equal(short.loopEnd, 3);
  } finally {
    mixer.destroy();
    Object.assign(globalThis, originals);
  }
});

test("unsupported playback sources reject loops and compatible sources receive them", async () => {
  const originals = { AudioContext: globalThis.AudioContext, window: globalThis.window,
    requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
  globalThis.AudioContext = ContextMock;
  globalThis.window = { setInterval, clearInterval };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  const mixer = new AudioMixer({ metronomeEnabled: false });
  const source = { duration: 10, trackNames: [], start() {}, stop() {}, setTrackGain() {}, setTrackPan() {} };
  try {
    mixer.loadSource(source);
    assert.throws(() => mixer.setLoop({ start: 1, end: 2 }), /does not support/);
    const loops = [];
    source.setLoop = (loop) => loops.push(loop);
    mixer.setLoop({ start: 1, end: 2 });
    await mixer.play();
    mixer.context.currentTime += 1.8;
    mixer.pause();
    assert.ok(Math.abs(mixer.snapshot().playTime - 1.75) < 1e-8);
    mixer.setLoop(null);
    assert.deepEqual(loops, [{ start: 1, end: 2 }, null]);
    mixer.loadSource(source);
    assert.equal(mixer.snapshot().loop, null);
  } finally {
    mixer.destroy();
    Object.assign(globalThis, originals);
  }
});

test("compound meter groups eighth notes only when enabled", () => {
  const tempos = { 0: 500000 };
  const signatures = { 0: "6/8", 3: "4/4" };
  const normal = BeatGrid.create(tempos, signatures);
  const grouped = BeatGrid.create(tempos, signatures, true);
  assert.deepEqual(normal.beatsBetween(0, 1.5).map((beat) => beat.time), [0, 0.25, 0.5, 0.75, 1, 1.25]);
  assert.deepEqual(grouped.beatsBetween(0, 3).map((beat) => [beat.time, beat.accent]), [
    [0, true], [0.75, false], [1.5, true], [2.25, false],
  ]);
  assert.deepEqual(grouped.beatsBetween(3, 4).map((beat) => beat.time), [3, 3.5]);
  assert.equal(grouped.countIn(0, 2).length, 4);
});

test("waveforms use peak amplitudes across channels on demand", async () => {
  const originals = { AudioContext: globalThis.AudioContext, fetch: globalThis.fetch };
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  globalThis.AudioContext = ContextMock;
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) });
  Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });
  const mixer = new AudioMixer();
  let reads = 0;
  const channels = [new Float32Array([0.1, -0.5, 0.2, 0]), new Float32Array([0.2, 0.1, -0.8, 0.3])];
  mixer.context.decodeAudioData = async () => ({
    duration: 1, numberOfChannels: 2,
    getChannelData(index) { reads++; return channels[index]; },
  });
  try {
    await mixer.load(["track.wav"]);
    assert.equal(reads, 0);
    const peaks = mixer.getTrackWaveform(0, 2);
    assert.ok(Math.abs(peaks[0] - 0.5) < 1e-6);
    assert.ok(Math.abs(peaks[1] - 0.8) < 1e-6);
    assert.equal(mixer.getTrackWaveform(0, 8).length, 8);
    assert.throws(() => mixer.getTrackWaveform(1, 2), RangeError);
    assert.throws(() => mixer.getTrackWaveform(0, 0), RangeError);
    assert.throws(() => mixer.getTrackWaveform(0, 4097), RangeError);
  } finally {
    mixer.destroy();
    Object.assign(globalThis, originals);
    if (navigatorDescriptor) Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
    else delete globalThis.navigator;
  }
});

test("media controls are opt-in, route actions, and do not clear a newer owner's handlers", async () => {
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const originals = { AudioContext: globalThis.AudioContext, fetch: globalThis.fetch, MediaMetadata: globalThis.MediaMetadata };
  const handlers = {};
  const mediaSession = {
    setActionHandler(action, handler) { handlers[action] = handler; },
    setPositionState() {},
  };
  Object.defineProperty(globalThis, "navigator", { value: { mediaSession }, configurable: true });
  globalThis.AudioContext = ContextMock;
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) });
  globalThis.MediaMetadata = class { constructor(values) { Object.assign(this, values); } };
  const first = new AudioMixer();
  const second = new AudioMixer({ mediaSessionControls: true });
  try {
    await first.load(["first.wav"], "First", { metadata: { artist: "Artist", title: "Title" } });
    assert.deepEqual(handlers, {});
    assert.equal(mediaSession.metadata.artist, "Artist");
    assert.equal(mediaSession.metadata.title, "Title");
    first.setMediaSessionControls(true);
    assert.equal(typeof handlers.play, "function");
    let played = false;
    let paused = false;
    first.play = async () => { played = true; };
    first.pause = () => { paused = true; };
    handlers.play();
    handlers.pause();
    assert.equal(played, true);
    assert.equal(paused, true);
    handlers.seekto({ seekTime: 3 });
    assert.equal(first.snapshot().playTime, 3);
    await second.load(["second.wav"]);
    const secondPlay = handlers.play;
    first.destroy();
    assert.equal(handlers.play, secondPlay);
    second.setMediaSessionControls(false);
    assert.equal(handlers.play, null);
    assert.equal(handlers.pause, null);
    assert.equal(handlers.seekto, null);
  } finally {
    second.destroy();
    Object.assign(globalThis, originals);
    if (navigatorDescriptor) Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
    else delete globalThis.navigator;
  }
});
