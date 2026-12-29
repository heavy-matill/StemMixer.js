import "./styles.css";
import "./styled-controls.css";
import { AudioMixer, isMetronomeSound, METRONOME_SOUNDS, type MixerState } from "./audio-mixer";
import { readMaps } from "./song-maps";
import { mountStyledControls } from "./styled-controls";

const mixer = new AudioMixer();
const urlsInput = document.querySelector<HTMLTextAreaElement>("#urls")!;
const mediaTitle = document.querySelector<HTMLInputElement>("#media-title")!;
const mediaArtist = document.querySelector<HTMLInputElement>("#media-artist")!;
const mediaControls = document.querySelector<HTMLInputElement>("#media-controls")!;
const showWaveforms = document.querySelector<HTMLInputElement>("#show-waveforms")!;
const showStyledControls = document.querySelector<HTMLInputElement>("#show-styled-controls")!;
const styledControlsHost = document.querySelector<HTMLDivElement>("#styled-controls")!;
const loadButton = document.querySelector<HTMLButtonElement>("#load")!;
const demoButton = document.querySelector<HTMLButtonElement>("#demo")!;
const loading = document.querySelector<HTMLParagraphElement>("#loading")!;
const errorMessage = document.querySelector<HTMLParagraphElement>("#error")!;
const rewindButton = document.querySelector<HTMLButtonElement>("#rewind")!;
const playButton = document.querySelector<HTMLButtonElement>("#play")!;
const pauseButton = document.querySelector<HTMLButtonElement>("#pause")!;
const stopButton = document.querySelector<HTMLButtonElement>("#stop")!;
const seekInput = document.querySelector<HTMLInputElement>("#seek")!;
const timeLabel = document.querySelector<HTMLOutputElement>("#time")!;
const tracks = document.querySelector<HTMLDivElement>("#tracks")!;
const markers = document.querySelector<HTMLDivElement>("#markers")!;
const timelineMarkers = document.querySelector<HTMLDivElement>("#timeline-markers")!;
const showTimelineMarkers = document.querySelector<HTMLInputElement>("#show-timeline-markers")!;
const metronomeEnabled = document.querySelector<HTMLInputElement>("#metronome-enabled")!;
const countInEnabled = document.querySelector<HTMLInputElement>("#count-in-enabled")!;
const compoundMeter = document.querySelector<HTMLInputElement>("#compound-meter")!;
const metronomeSound = document.querySelector<HTMLSelectElement>("#metronome-sound")!;
const metronomeGain = document.querySelector<HTMLInputElement>("#metronome-gain")!;
const metronomeGainValue = document.querySelector<HTMLOutputElement>("#metronome-gain-value")!;
const mapsForm = document.querySelector<HTMLFormElement>("#maps-form")!;
const temposInput = document.querySelector<HTMLTextAreaElement>("#tempos")!;
const signaturesInput = document.querySelector<HTMLTextAreaElement>("#signatures")!;
const markersInput = document.querySelector<HTMLTextAreaElement>("#marker-map")!;
const mapsStatus = document.querySelector<HTMLSpanElement>("#maps-status")!;
const mapsError = document.querySelector<HTMLParagraphElement>("#maps-error")!;

let isLoading = false;
let loadId = 0;
let demoUrls: string[] = [];
let renderedTracks = "";
let renderedMarkers = "";
let unmountStyledControls: (() => void) | null = null;

for (const [value, sound] of Object.entries(METRONOME_SOUNDS)) {
  metronomeSound.add(new Option(sound.label, value));
}

function formatTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${Math.floor(seconds % 60).toString().padStart(2, "0")}`;
}

function render(state: MixerState): void {
  const ready = !isLoading && state.loadingProgress === 1 && state.duration > 0;
  const loadStatus = isLoading
    ? `Loading tracks: ${Math.round(state.loadingProgress * 100)}%`
    : ready ? `${state.names.length} track${state.names.length === 1 ? "" : "s"} loaded.` : "No tracks loaded.";
  if (loading.textContent !== loadStatus) loading.textContent = loadStatus;

  rewindButton.disabled = !ready;
  playButton.disabled = !ready || state.playing;
  pauseButton.disabled = !ready || !state.playing;
  stopButton.disabled = !ready;
  seekInput.disabled = !ready;
  seekInput.value = String(state.progress * 100);
  timeLabel.textContent = `${formatTime(state.playTime)} / ${formatTime(state.duration)}`;
  metronomeEnabled.checked = state.metronomeEnabled;
  countInEnabled.checked = state.countInEnabled;
  compoundMeter.checked = state.compoundMeter;
  metronomeSound.value = state.metronomeSound;
  metronomeGain.value = String(state.metronomeGain);
  metronomeGainValue.value = `${Math.round(state.metronomeGain * 100)}%`;

  const trackKey = JSON.stringify([state.sourceId, state.urls, ready, showWaveforms.checked]);
  if (trackKey !== renderedTracks) {
    renderedTracks = trackKey;
    tracks.replaceChildren(...state.names.map((name, index) =>
      createTrackRow(state.urls[index] === demoUrls[index] ? ["Drums", "Bass"][index] : name, index, ready && showWaveforms.checked)
    ));
  }
  Array.from(tracks.children).forEach((row, index) => {
    const [muteInput, gainInput, panInput] = row.querySelectorAll("input");
    muteInput.checked = state.mutes[index];
    gainInput.value = String(state.gains[index]);
    panInput.value = String(state.pans[index]);
  });

  const markerKey = JSON.stringify([state.markers, state.duration, ready, showTimelineMarkers.checked]);
  if (markerKey !== renderedMarkers) {
    renderedMarkers = markerKey;
    const entries = Object.entries(state.markers).sort(([a], [b]) => Number(a) - Number(b));
    markers.replaceChildren(...entries.map(([time, name]) => {
      const position = Number(time);
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = `${name} (${formatTime(position)})`;
      button.disabled = !ready || position > state.duration;
      if (position > state.duration && ready) button.title = "Marker is beyond the end of the song.";
      button.addEventListener("click", () => mixer.seek(position));
      return button;
    }));
    if (!entries.length) markers.textContent = "No markers.";
    timelineMarkers.hidden = !showTimelineMarkers.checked || !ready;
    timelineMarkers.replaceChildren(...(ready ? entries : [])
      .filter(([time]) => Number(time) >= 0 && Number(time) <= state.duration)
      .map(([time, name]) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "timeline-marker";
        button.style.left = `${Number(time) / state.duration * 100}%`;
        button.textContent = "|";
        button.title = `${name} (${formatTime(Number(time))})`;
        button.setAttribute("aria-label", `Seek to ${name} at ${formatTime(Number(time))}`);
        button.addEventListener("click", () => mixer.seek(Number(time)));
        return button;
      }));
  }
}

function createTrackRow(name: string, index: number, waveform: boolean): HTMLDivElement {
  const row = document.createElement("div");
  row.className = "track";

  const mute = document.createElement("label");
  const muteInput = document.createElement("input");
  muteInput.type = "checkbox";
  muteInput.addEventListener("change", () => mixer.setTrackMuted(index, muteInput.checked));
  mute.append(muteInput, ` Mute ${name}`);

  const gain = document.createElement("label");
  gain.textContent = `Gain: ${name} `;
  const gainInput = document.createElement("input");
  gainInput.type = "range";
  gainInput.min = "0";
  gainInput.max = "3";
  gainInput.step = "0.05";
  gainInput.addEventListener("input", () => mixer.setTrackGain(index, Number(gainInput.value)));
  gain.append(gainInput);

  const pan = document.createElement("label");
  pan.textContent = `Pan: ${name} `;
  const panInput = document.createElement("input");
  panInput.type = "range";
  panInput.min = "-90";
  panInput.max = "90";
  panInput.addEventListener("input", () => mixer.setTrackPan(index, Number(panInput.value)));
  pan.append(panInput);

  row.append(mute, gain, pan);
  if (waveform) {
    const canvas = document.createElement("canvas");
    canvas.className = "waveform";
    canvas.width = 600;
    canvas.height = 56;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", `Waveform for ${name}`);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not display track waveform.");
    context.fillStyle = "#3763a5";
    const peaks = mixer.getTrackWaveform(index, canvas.width);
    peaks.forEach((peak, x) => {
      const height = Math.max(1, Math.min(1, peak) * canvas.height);
      context.fillRect(x, (canvas.height - height) / 2, 1, height);
    });
    row.append(canvas);
  }
  return row;
}

function applyMaps(): void {
  const maps = readMaps(temposInput.value, signaturesInput.value, markersInput.value);
  mixer.setTempos(maps.tempos);
  mixer.setTimeSignatures(maps.timeSignatures);
  mixer.setMarkers(maps.markers);
  mapsError.textContent = "";
  mapsStatus.textContent = "Maps applied.";
}

function makeDemoTrack(kind: "drums" | "bass"): string {
  const rate = 22050;
  const samples = rate * 16;
  const data = new DataView(new ArrayBuffer(44 + samples * 2));
  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) data.setUint8(offset + i, text.charCodeAt(i));
  };
  writeText(0, "RIFF");
  data.setUint32(4, 36 + samples * 2, true);
  writeText(8, "WAVEfmt ");
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, rate, true);
  data.setUint32(28, rate * 2, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  writeText(36, "data");
  data.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) {
    const time = i / rate;
    const beatTime = time % 0.5;
    const note = [55, 65.41, 73.42, 65.41][Math.floor(time / 2) % 4];
    const sample = kind === "drums"
      ? Math.sin(2 * Math.PI * (48 * beatTime + 12 * (1 - Math.exp(-beatTime * 20)))) * Math.exp(-beatTime * 15) * 0.7
      : Math.sin(2 * Math.PI * note * time) * Math.exp(-beatTime * 4) * 0.35;
    data.setInt16(44 + i * 2, Math.round(sample * 32767), true);
  }
  return URL.createObjectURL(new Blob([data.buffer], { type: "audio/wav" }));
}

async function loadTracks(urls: string[], newDemoUrls: string[] = []): Promise<void> {
  const currentLoad = ++loadId;
  const previousDemoUrls = demoUrls;
  demoUrls = newDemoUrls;
  isLoading = true;
  errorMessage.textContent = "";
  try {
    const state = mixer.snapshot();
    const pending = mixer.load(urls, newDemoUrls.length ? "Demo song" : "Standalone mix", {
      tempos: state.tempos,
      timeSignatures: state.timeSignatures,
      markers: state.markers,
      metadata: {
        ...(mediaTitle.value.trim() ? { title: mediaTitle.value.trim() } : {}),
        ...(mediaArtist.value.trim() ? { artist: mediaArtist.value.trim() } : {}),
      },
    });
    for (const url of previousDemoUrls) URL.revokeObjectURL(url);
    await pending;
  } catch (error) {
    if (currentLoad === loadId) {
      errorMessage.textContent = error instanceof Error ? error.message : String(error);
    }
  } finally {
    if (currentLoad === loadId) {
      isLoading = false;
      render(mixer.snapshot());
    }
  }
}

applyMaps();
mixer.subscribe(render);

mapsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  try {
    applyMaps();
  } catch (error) {
    mapsStatus.textContent = "";
    mapsError.textContent = error instanceof Error ? error.message : String(error);
  }
});
mapsForm.addEventListener("input", () => {
  mapsStatus.textContent = "Changes not applied.";
  mapsError.textContent = "";
});

loadButton.addEventListener("click", () => {
  const urls = urlsInput.value.split(/\r?\n/).map((url) => url.trim()).filter(Boolean);
  if (!urls.length) {
    errorMessage.textContent = "Enter at least one audio URL.";
    return;
  }
  void loadTracks(urls);
});
demoButton.addEventListener("click", () => {
  const urls = [makeDemoTrack("drums"), makeDemoTrack("bass")];
  void loadTracks(urls, urls);
});
playButton.addEventListener("click", () => {
  errorMessage.textContent = "";
  void mixer.play().catch((error: unknown) => {
    errorMessage.textContent = error instanceof Error ? error.message : String(error);
  });
});
pauseButton.addEventListener("click", () => mixer.pause());
stopButton.addEventListener("click", () => mixer.stop());
rewindButton.addEventListener("click", () => mixer.rewind());
seekInput.addEventListener("input", () => mixer.seek(Number(seekInput.value) / 100 * mixer.snapshot().duration));
metronomeEnabled.addEventListener("change", () => mixer.setMetronomeEnabled(metronomeEnabled.checked));
countInEnabled.addEventListener("change", () => mixer.setCountInEnabled(countInEnabled.checked));
compoundMeter.addEventListener("change", () => mixer.setCompoundMeter(compoundMeter.checked));
showWaveforms.addEventListener("change", () => render(mixer.snapshot()));
showTimelineMarkers.addEventListener("change", () => render(mixer.snapshot()));
showStyledControls.addEventListener("change", () => {
  if (showStyledControls.checked) {
    unmountStyledControls = mountStyledControls(styledControlsHost, mixer, {
      trackName: (name, index, url) => url === demoUrls[index] ? ["Drums", "Bass"][index] : name,
    });
  } else {
    unmountStyledControls?.();
    unmountStyledControls = null;
  }
});
mediaControls.addEventListener("change", () => {
  try {
    mixer.setMediaSessionControls(mediaControls.checked);
    errorMessage.textContent = "";
  } catch (error) {
    mediaControls.checked = false;
    errorMessage.textContent = error instanceof Error ? error.message : String(error);
  }
});
metronomeSound.addEventListener("change", () => {
  if (!isMetronomeSound(metronomeSound.value)) throw new Error("Unknown metronome sound.");
  mixer.setMetronomeSound(metronomeSound.value);
});
metronomeGain.addEventListener("input", () => mixer.setMetronomeGain(Number(metronomeGain.value)));
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  unmountStyledControls?.();
  for (const url of demoUrls) URL.revokeObjectURL(url);
  mixer.destroy();
});
