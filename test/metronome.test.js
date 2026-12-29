import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true, ws: false }, appType: "custom" });
after(() => server.close());
const { AudioMixer } = await server.ssrLoadModule("/src/audio-mixer.ts");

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
    mixer.setMetronomeEnabled(false);
    assert.ok(oscillators.every((oscillator) => oscillator.stopTime === undefined));
  } finally {
    mixer.destroy();
    Object.assign(globalThis, originals);
    if (!navigatorDescriptor) delete globalThis.navigator;
  }
});
