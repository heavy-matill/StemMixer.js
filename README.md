# Web Audio Mixer

A standalone, framework-free TypeScript demo for loading, mixing, seeking, muting, panning, and metronome-counting audio tracks in the browser.

## Run

```bash
npm install
npm run dev
```

Choose **Load demo song** to try two generated stems at 120 BPM, or enter audio URLs (one per line)
and select **Load URLs**. Remote audio servers must allow CORS.

The demo exposes playback, seeking and rewind; track mute, gain and pan; metronome
enable, sound selection, click volume and a two-bar count-in; and editable marker, tempo and time-signature
maps. Click a marker to seek to it. Map entries use `seconds = value`, one per line;
tempo values in the demo are quarter-note BPM. The default 120 BPM map is already
applied; edit and apply maps even during playback. Changes to
the count-in setting take effect on the next play or seek.

Run `npm test` for the map-validation tests.

## API

```ts
import { AudioMixer } from "./src/audio-mixer";

const mixer = new AudioMixer();
await mixer.load([
  "/drums.mp3",
  "/bass.mp3",
  "/vocals.mp3",
], "Song name");

await mixer.play();
mixer.setTrackMuted(1, true);
mixer.setTrackGain(2, 0.75);
mixer.setTrackPan(2, 45);
mixer.seek(32);
mixer.pause();
```

Optional metronome maps use positions in seconds:

```ts
mixer.setTempos({ 0: 500_000 }); // 120 BPM
mixer.setTimeSignatures({ 0: "4/4" });
mixer.setMetronomeEnabled(true);
mixer.setCountInEnabled(true);
mixer.setMetronomeSound("woodblock"); // also: "click", "electronic", "beep"
```

Tempo values are microseconds per quarter note, matching MIDI tempo conventions.
A tempo change keeps the current beat phase; a time signature change starts a new bar.

## Timing

Stems and metronome clicks are all scheduled on the `AudioContext` clock. JavaScript timers only
queue clicks ahead of time, so main-thread jitter does not affect when they sound. The count-in is
two bars and leads into the next beat of the song, including when resuming mid-bar. Clicks are
synthesized in the browser, with a higher-pitched sound on the first beat; no metronome audio
files are required. Changing the sound also updates clicks already queued for the count-in or playback.

Stems must share the same start point in their audio files. Lossy encoders can add leading silence,
so export all stems of a song with the same format and encoder settings.
