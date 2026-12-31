# StemMixer.js

A standalone, framework-free TypeScript package for loading, mixing, seeking, muting, panning, and metronome-counting audio tracks in the browser.

## Run the demo

Try the [online demo](https://heavy-matill.github.io/StemMixer.js/), or run it locally:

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

Optional checkboxes show per-track waveforms and timeline markers, enable system media
controls, or group compound eighth-note meters into dotted-quarter beats. Media title
and artist fields apply when loading tracks. Waveforms are generated only when shown;
each waveform spans its own track duration.
Select **Show styled controls** to add the optional compact transport, timeline markers,
and mix panel alongside the standard controls.

Run `npm test` for the automated tests.

### Deploy the demo

In the repository's **Settings → Pages**, select **GitHub Actions** as the build and
deployment source. The Pages workflow tests and builds the demo for pull requests to
`master`, and deploys it after pushes to `master`. It can also be run manually from the
Actions tab on `master`. The build uses relative asset paths so it works under a repository
subpath and on other static hosts.

## Package

The package is ESM-only. Once published, install it with `npm install stemmixer.js`.
For local development, `npm run build:lib` builds the library and type declarations;
`npm pack` also runs this build automatically.

## API

```ts
import { AudioMixer } from "stemmixer.js";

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

The framework-free styled controls are optional and can be mounted on any element:

```ts
import { mountStyledControls } from "stemmixer.js";
import "stemmixer.js/styled-controls.css";

const unmount = mountStyledControls(document.getElementById("player")!, mixer);
// Later: unmount(); // Removes the view and its mixer subscription, without stopping playback.
```

The view follows the mixer's current state; load tracks and configure markers using the mixer API.
Its accent color can be customized with the `--sm-accent` CSS property. To customize track
labels, pass `{ trackName: (name, index, url) => ... }` as the third argument.
Marker badges show short rehearsal labels such as `A`, `A: Verse`, or `B1` (with the digit
subscripted), and leading Unicode symbols. Other marker names retain their full text in the
tooltip and accessible label.

The mixer panel can repeat a passage: enter its start and end in seconds or capture the current
position at each boundary, then choose **Repeat passage**. **Stop repeating** clears it.
Alternatively:

```ts
mixer.setLoop({ start: 12, end: 24 }); // song seconds, end exclusive
mixer.setLoop(null);
```

The passage must lie within the song and be at least 0.1 seconds long. Play or seek outside it
starts at its beginning. Changing a passage during playback restarts without a count-in; normal
play can count in once, not on each repetition. Loading another song clears the passage.

Waveform peaks can be requested on demand after loading:

```ts
const peaks = mixer.getTrackWaveform(0, 600); // peak absolute amplitude across channels
```

The bin count must be an integer from 1 to 4096. To opt in to system media
controls, use `new AudioMixer({ mediaSessionControls: true })` or
`mixer.setMediaSessionControls(true)`. Pass `metadata: { title, artist, album, artwork }`
in the third argument to `load`; supported fields follow `MediaMetadataInit`. Call
`destroy()` when finished to release the controls. System controls require browser support.

Optional metronome maps use positions in seconds:

```ts
mixer.setTempos({ 0: 500_000 }); // 120 BPM
mixer.setTimeSignatures({ 0: "4/4" });
mixer.setMetronomeEnabled(true);
mixer.setCountInEnabled(true);
mixer.setMetronomeSound("woodblock"); // also: "click", "electronic", "beep"
mixer.setCompoundMeter(true); // group 3/8, 6/8, 9/8, 12/8, etc. in threes
```

Tempo values are microseconds per quarter note, matching MIDI tempo conventions.
A tempo change keeps the current beat phase; a time signature change starts a new bar.
Compound grouping is off by default and affects both playback clicks and the next count-in.

## Playback sources

The same transport, metronome, count-in, markers and styled controls can drive a sound generator
other than audio stems, such as a MIDI synthesizer. Implement `PlaybackSource` (`duration`,
`trackNames`, `start(offset, when, rate)`, `stop()`, `setTrackGain`, `setTrackPan`) using
`mixer.context`, then:

```ts
mixer.loadSource(source, "Song name", { tempos, timeSignatures, markers });
mixer.setPlaybackRate(0.75); // sources only; tempo maps stay in song seconds
```

`setTrackSolo(index, true)` silences all tracks that are not soloed, for stems and sources.
Source implementations must additionally implement `setLoop(range | null)` to support looping:
configure their own audio-clock-synchronized, end-exclusive repetition before the next `start`,
and cancel it on `null`. The mixer rejects a loop for a source without this capability rather
than using imprecise JavaScript-timer restarts. The source must maintain the same loop phase as
the transport and metronome at every playback rate.

## Timing

Stems and metronome clicks are all scheduled on the `AudioContext` clock. JavaScript timers only
queue clicks ahead of time, so main-thread jitter does not affect when they sound. The count-in is
two bars and leads into the next beat of the song, including when resuming mid-bar. Clicks are
synthesized in the browser, with a higher-pitched sound on the first beat; no metronome audio
files are required. Changing the sound also updates clicks already queued for the count-in or playback.

Stems must share the same start point in their audio files. Lossy encoders can add leading silence,
so export all stems of a song with the same format and encoder settings.

## License

MIT. See [LICENSE](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES).
