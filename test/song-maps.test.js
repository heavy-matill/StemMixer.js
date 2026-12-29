import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true, ws: false }, appType: "custom" });
after(() => server.close());
const { readMaps } = await server.ssrLoadModule("/src/song-maps.ts");

test("parses changes and converts BPM to MIDI tempo", () => {
  assert.deepEqual(readMaps("0 = 120\n8.5 = 60", "0 = 4/4\n8.5 = 3/8", "0 = Intro\n8.5 = Verse"), {
    tempos: { 0: 500000, 8.5: 1000000 },
    timeSignatures: { 0: "4/4", 8.5: "3/8" },
    markers: { 0: "Intro", 8.5: "Verse" },
  });
  assert.deepEqual(readMaps("0 = 120", "0 = 4/4", "").markers, {});
});

test("rejects invalid and duplicate map entries", () => {
  assert.throws(() => readMaps("0 = 0", "0 = 4/4", ""), /between 20 and 400/);
  assert.throws(() => readMaps("0 = 120\n0.0 = 100", "0 = 4/4", ""), /duplicate position/);
  assert.throws(() => readMaps("0 = 120", "0 = 3/5", ""), /Time signature, line 1/);
  assert.throws(() => readMaps("1 = 120", "0 = 4/4", ""), /entry at 0 seconds/);
  assert.throws(() => readMaps("0 = 120", "0 = 4/4", "-1 = Intro"), /Marker, line 1/);
});
