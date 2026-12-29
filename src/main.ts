import "./styles.css";
import { AudioMixer, type MixerState } from "./audio-mixer";

const mixer = new AudioMixer();
const urlsInput = document.querySelector<HTMLTextAreaElement>("#urls")!;
const loadButton = document.querySelector<HTMLButtonElement>("#load")!;
const loading = document.querySelector<HTMLDivElement>("#loading")!;
const timeline = document.querySelector<HTMLDivElement>("#timeline")!;
const playButton = document.querySelector<HTMLButtonElement>("#play")!;
const pauseButton = document.querySelector<HTMLButtonElement>("#pause")!;
const stopButton = document.querySelector<HTMLButtonElement>("#stop")!;
const seekInput = document.querySelector<HTMLInputElement>("#seek")!;
const timeLabel = document.querySelector<HTMLSpanElement>("#time")!;
const tracks = document.querySelector<HTMLDivElement>("#tracks")!;

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return "0:00";
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${Math.floor(seconds % 60).toString().padStart(2, "0")}`;
}

let renderedTracks = "";

function render(state: MixerState): void {
  loading.textContent = state.started ? "" : `${Math.round(state.loadingProgress * 100)}%`;
  timeline.hidden = state.loadingProgress !== 1;
  seekInput.value = String(state.progress * 100);
  timeLabel.textContent = `${formatTime(state.playTime)} / ${formatTime(state.duration)}`;
  playButton.disabled = state.playing;
  pauseButton.disabled = !state.playing;

  // render runs every animation frame; replacing the controls would interrupt clicks and drags.
  const trackKey = JSON.stringify([state.sourceId, state.urls]);
  if (trackKey !== renderedTracks) {
    renderedTracks = trackKey;
    tracks.replaceChildren(...state.names.map(createTrackRow));
  }

  Array.from(tracks.children).forEach((row, index) => {
    const [muteInput, gainInput, panInput] = row.querySelectorAll("input");
    muteInput.checked = state.mutes[index];
    gainInput.value = String(state.gains[index]);
    panInput.value = String(state.pans[index]);
  });
}

function createTrackRow(name: string, index: number): HTMLDivElement {
  const row = document.createElement("div");
  row.className = "track";

  const mute = document.createElement("label");
  const muteInput = document.createElement("input");
  muteInput.type = "checkbox";
  muteInput.addEventListener("change", () => mixer.setTrackMuted(index, muteInput.checked));
  mute.append(muteInput, " ", name);

  const gain = document.createElement("label");
  gain.textContent = "Gain ";
  const gainInput = document.createElement("input");
  gainInput.type = "range";
  gainInput.min = "0";
  gainInput.max = "3";
  gainInput.step = "0.05";
  gainInput.addEventListener("input", () => mixer.setTrackGain(index, Number(gainInput.value)));
  gain.append(gainInput);

  const pan = document.createElement("label");
  pan.textContent = "Pan ";
  const panInput = document.createElement("input");
  panInput.type = "range";
  panInput.min = "-90";
  panInput.max = "90";
  panInput.addEventListener("input", () => mixer.setTrackPan(index, Number(panInput.value)));
  pan.append(panInput);

  row.append(mute, gain, pan);
  return row;
}

mixer.subscribe(render);

loadButton.addEventListener("click", async () => {
  const urls = urlsInput.value.split(/\r?\n/).map((url) => url.trim()).filter(Boolean);
  if (!urls.length) return;
  try {
    await mixer.load(urls, "Standalone mix");
  } catch (error) {
    loading.textContent = error instanceof Error ? error.message : String(error);
  }
});

playButton.addEventListener("click", () => void mixer.play());
pauseButton.addEventListener("click", () => mixer.pause());
stopButton.addEventListener("click", () => mixer.stop());
seekInput.addEventListener("input", () => mixer.seek(Number(seekInput.value) / 100 * mixer.snapshot().duration));
