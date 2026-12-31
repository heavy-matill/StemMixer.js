import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true, ws: false }, appType: "custom" });
after(() => server.close());
const { mountStyledControls } = await server.ssrLoadModule("/src/styled-controls.ts");

class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.attributes = {};
    this.events = {};
    this.style = { setProperty(name, value) { this[name] = value; } };
  }
  append(...children) {
    for (const child of children) {
      if (typeof child !== "string") {
        child.parent = this;
        this.children.push(child);
      }
    }
  }
  replaceChildren(...children) {
    this.children = [];
    this.append(...children);
  }
  remove() {
    this.parent.children = this.parent.children.filter((child) => child !== this);
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, callback) { this.events[name] = callback; }
  dispatch(name) { this.events[name](); }
}

function find(root, predicate) {
  if (predicate(root)) return root;
  for (const child of root.children) {
    const result = find(child, predicate);
    if (result) return result;
  }
}

function state(overrides = {}) {
  return {
    sourceId: "", urls: [], names: [], gains: [], pans: [], mutes: [], solos: [],
    duration: 0, playTime: 0, progress: 0, loadingProgress: 0,
    playing: false, markers: {}, metronomeEnabled: true, countInEnabled: true,
    metronomeGain: 1, ...overrides,
  };
}

test("styled controls follow the mixer, forward actions, and clean up", async () => {
  const originalDocument = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  const host = new Element("host");
  let current = state();
  let listener;
  const calls = [];
  const mixer = {
    subscribe(callback) { listener = callback; callback(current); return () => { listener = undefined; }; },
    snapshot() { return current; },
    rewind() { calls.push(["rewind"]); },
    stop() { calls.push(["stop"]); },
    play: async () => { calls.push(["play"]); },
    pause() { calls.push(["pause"]); },
    seek(value) { calls.push(["seek", value]); },
    setTrackMuted(index, value) { calls.push(["mute", index, value]); },
    setTrackGain(index, value) { calls.push(["gain", index, value]); },
    setTrackPan(index, value) { calls.push(["pan", index, value]); },
    setMetronomeEnabled(value) { calls.push(["metronome", value]); },
    setCountInEnabled(value) { calls.push(["count-in", value]); },
    setMetronomeGain(value) { calls.push(["click-gain", value]); },
    setLoop(value) { calls.push(["loop", value]); },
  };
  const update = (values) => { current = state({ ...current, ...values }); listener(current); };
  try {
    const unmount = mountStyledControls(host, mixer, {
      trackName: (name, index, url) => url === "a.wav" ? "Drums" : name,
    });
    const byLabel = (label) => find(host, (node) => node.attributes["aria-label"] === label);
    const byClass = (name) => find(host, (node) => node.className === name);
    assert.equal(byLabel("Play").disabled, true);

    update({
      sourceId: "Song", urls: ["a.wav"], names: ["A"], gains: [1], pans: [0], mutes: [false],
      duration: 10, playTime: 2, progress: 0.2, loadingProgress: 1,
      markers: { 5: "Verse", 15: "Outside" },
    });
    assert.equal(byLabel("Play").disabled, false);
    assert.equal(byLabel("Song position").value, "20");
    assert.equal(byClass("sm-controls__title").textContent, "Song");
    assert.equal(byClass("sm-controls__markers").children.length, 1);
    byLabel("Seek to Verse at 0:05").dispatch("click");
    byLabel("Song position").value = "70";
    byLabel("Song position").dispatch("input");
    byLabel("Play").dispatch("click");
    const track = byClass("sm-controls__track");
    assert.equal(track.children[2].textContent, "Volume: Drums");
    track.children[0].children[0].checked = false;
    track.children[0].children[0].dispatch("change");
    track.children[2].children[0].value = "1.5";
    track.children[2].children[0].dispatch("input");
    assert.deepEqual(calls, [["seek", 5], ["seek", 7], ["play"], ["mute", 0, true], ["gain", 0, 1.5]]);
    const loop = byClass("sm-controls__loop");
    loop.children[2].dispatch("click");
    update({ playTime: 5 });
    loop.children[4].dispatch("click");
    loop.children[5].dispatch("click");
    assert.deepEqual(calls.at(-1), ["loop", { start: 2, end: 5 }]);
    loop.children[6].dispatch("click");
    assert.deepEqual(calls.at(-1), ["loop", null]);

    mixer.play = async () => { throw new Error("Playback blocked"); };
    byLabel("Play").dispatch("click");
    await Promise.resolve();
    assert.equal(byClass("sm-controls__error").textContent, "Playback blocked");

    update({ playing: true, mutes: [true] });
    assert.equal(byLabel("Pause").title, "Pause");
    assert.equal(track.children[2].children[0].disabled, true);
    byLabel("Pause").dispatch("click");
    assert.deepEqual(calls.at(-1), ["pause"]);

    update({ urls: ["b.wav"], names: ["B"] });
    assert.equal(byClass("sm-controls__tracks").children.length, 1);
    assert.equal(byClass("sm-controls__track").children[2].textContent, "Volume: B");

    update({ markers: { 0: "A", 1: "B: Verse", 2: "C2", 3: "\u2316 Coda", 4: "Intro" } });
    const markers = byClass("sm-controls__markers").children;
    assert.equal(markers[0].children[0].textContent, "A");
    assert.equal(markers[1].children[0].textContent, "B");
    assert.equal(markers[2].children[0].textContent, "C");
    assert.equal(markers[2].children[0].children[0].tagName, "sub");
    assert.equal(markers[2].children[0].children[0].textContent, "2");
    assert.equal(markers[3].children[0].textContent, "\u2316 ");
    assert.equal(markers[4].children.length, 0);
    assert.equal(markers[4].title, "Seek to Intro at 0:04");
    unmount();
    assert.equal(host.children.length, 0);
    assert.equal(listener, undefined);
  } finally {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  }
});
