import type { AudioMixer, MixerState } from "./audio-mixer.js";

function formatTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${Math.floor(seconds % 60).toString().padStart(2, "0")}`;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K, className: string, text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function iconButton(label: string, icon: string): HTMLButtonElement {
  const button = element("button", "sm-controls__button", icon);
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  return button;
}

function addMarkerLabel(marker: HTMLButtonElement, name: string): void {
  const label = element("span", "sm-controls__marker-label");
  if (name.length === 1 || /[A-Z](\s|:)/.test(name)) {
    label.textContent = name[0];
  } else if (/[A-Z][0-9]/.test(name)) {
    label.textContent = name[0];
    label.append(element("sub", "", name[1]));
  } else if (/^[^\u0000-\u00ff]/.test(name)) {
    label.textContent = name.slice(0, 2);
  } else {
    return;
  }
  label.setAttribute("aria-hidden", "true");
  marker.append(label);
}

interface TrackControls {
  enabled: HTMLInputElement;
  solo: HTMLInputElement;
  gain: HTMLInputElement;
  pan: HTMLInputElement;
}

export interface StyledControlsOptions {
  trackName?: (name: string, index: number, url: string) => string;
}

/** Mount an independent view of a mixer. Returns a function that removes the view. */
export function mountStyledControls(
  host: HTMLElement, mixer: AudioMixer, options: StyledControlsOptions = {},
): () => void {
  const root = element("div", "sm-controls");
  root.setAttribute("role", "region");
  root.setAttribute("aria-label", "Styled audio controls");
  const bar = element("div", "sm-controls__bar");
  const transport = element("div", "sm-controls__transport");
  const rewind = iconButton("Rewind", "\u23ee");
  const play = iconButton("Play", "\u25b6");
  const stop = iconButton("Stop", "\u25a0");
  transport.append(rewind, play, stop);

  const timeline = element("div", "sm-controls__timeline");
  const markerRail = element("div", "sm-controls__markers");
  markerRail.setAttribute("aria-label", "Timeline markers");
  const seek = element("input", "sm-controls__seek");
  seek.type = "range";
  seek.min = "0";
  seek.max = "100";
  seek.step = "0.01";
  seek.setAttribute("aria-label", "Song position");
  const labels = element("div", "sm-controls__labels");
  const elapsed = element("span", "sm-controls__elapsed", "0:00");
  const title = element("span", "sm-controls__title");
  const duration = element("span", "sm-controls__duration", "0:00");
  labels.append(elapsed, title, duration);
  timeline.append(markerRail, seek, labels);

  const mix = element("details", "sm-controls__mix");
  const mixSummary = element("summary", "sm-controls__button", "\u2637");
  mixSummary.title = "Mix voices";
  mixSummary.setAttribute("aria-label", "Mix voices");
  const panel = element("div", "sm-controls__panel");
  const panelTitle = element("h3", "sm-controls__panel-title", "Mix voices");
  const metronomeLabel = element("label", "sm-controls__toggle");
  const metronome = element("input", "");
  metronome.type = "checkbox";
  metronomeLabel.append(metronome, " Metronome");
  const countInLabel = element("label", "sm-controls__toggle");
  const countIn = element("input", "");
  countIn.type = "checkbox";
  countInLabel.append(countIn, " Two-bar count-in");
  const metronomeGainLabel = element("label", "sm-controls__field", "Click volume");
  const metronomeGain = element("input", "");
  metronomeGain.type = "range";
  metronomeGain.min = "0";
  metronomeGain.max = "2";
  metronomeGain.step = "0.05";
  metronomeGainLabel.append(metronomeGain);
  const trackList = element("div", "sm-controls__tracks");
  const loopGroup = element("fieldset", "sm-controls__loop");
  const loopTitle = element("legend", "", "Repeat passage");
  const loopStartLabel = element("label", "sm-controls__field", "Start (seconds)");
  const loopStart = element("input", "");
  loopStart.type = "number";
  loopStart.min = "0";
  loopStart.step = "any";
  loopStartLabel.append(loopStart);
  const markStart = element("button", "", "Set start to current position");
  markStart.type = "button";
  const loopEndLabel = element("label", "sm-controls__field", "End (seconds)");
  const loopEnd = element("input", "");
  loopEnd.type = "number";
  loopEnd.min = "0";
  loopEnd.step = "any";
  loopEndLabel.append(loopEnd);
  const markEnd = element("button", "", "Set end to current position");
  markEnd.type = "button";
  const applyLoop = element("button", "", "Repeat passage");
  applyLoop.type = "button";
  const clearLoop = element("button", "", "Stop repeating");
  clearLoop.type = "button";
  loopGroup.append(loopTitle, loopStartLabel, markStart, loopEndLabel, markEnd, applyLoop, clearLoop);
  panel.append(panelTitle, metronomeLabel, countInLabel, metronomeGainLabel, loopGroup, trackList);
  mix.append(mixSummary, panel);
  bar.append(transport, timeline, mix);
  const error = element("p", "sm-controls__error");
  error.setAttribute("role", "alert");
  root.append(bar, error);
  host.append(root);

  let trackKey = "";
  let markerKey = "";
  let trackControls: TrackControls[] = [];

  rewind.addEventListener("click", () => mixer.rewind());
  stop.addEventListener("click", () => mixer.stop());
  play.addEventListener("click", () => {
    error.textContent = "";
    if (mixer.snapshot().playing) mixer.pause();
    else void mixer.play().catch((reason: unknown) => {
      error.textContent = reason instanceof Error ? reason.message : String(reason);
    });
  });
  seek.addEventListener("input", () => mixer.seek(Number(seek.value) / 100 * mixer.snapshot().duration));
  metronome.addEventListener("change", () => mixer.setMetronomeEnabled(metronome.checked));
  countIn.addEventListener("change", () => mixer.setCountInEnabled(countIn.checked));
  metronomeGain.addEventListener("input", () => mixer.setMetronomeGain(Number(metronomeGain.value)));
  markStart.addEventListener("click", () => { loopStart.value = mixer.snapshot().playTime.toFixed(3); });
  markEnd.addEventListener("click", () => { loopEnd.value = mixer.snapshot().playTime.toFixed(3); });
  applyLoop.addEventListener("click", () => {
    try {
      if (!loopStart.value || !loopEnd.value) throw new RangeError("Choose both passage boundaries.");
      mixer.setLoop({ start: Number(loopStart.value), end: Number(loopEnd.value) });
      error.textContent = "";
    } catch (reason) {
      error.textContent = reason instanceof Error ? reason.message : String(reason);
    }
  });
  clearLoop.addEventListener("click", () => { mixer.setLoop(null); error.textContent = ""; });

  let wasReady = false;
  const unsubscribe = mixer.subscribe((state: MixerState) => {
    const ready = state.loadingProgress === 1 && state.duration > 0;
    if (!ready && wasReady) {
      loopStart.value = "";
      loopEnd.value = "";
    }
    wasReady = ready;
    loopStart.disabled = loopEnd.disabled = markStart.disabled = markEnd.disabled = applyLoop.disabled = !ready;
    clearLoop.disabled = !ready || !state.loop;
    applyLoop.setAttribute("aria-pressed", String(Boolean(state.loop)));
    loopStart.max = loopEnd.max = String(state.duration);
    rewind.disabled = !ready;
    play.disabled = !ready;
    stop.disabled = !ready;
    seek.disabled = !ready;
    play.textContent = state.playing ? "\u23f8" : "\u25b6";
    play.title = state.playing ? "Pause" : "Play";
    play.setAttribute("aria-label", play.title);
    seek.value = String(state.progress * 100);
    seek.style.setProperty("--sm-progress", `${state.progress * 100}%`);
    seek.setAttribute("aria-valuetext", `${formatTime(state.playTime)} of ${formatTime(state.duration)}`);
    elapsed.textContent = formatTime(state.playTime);
    duration.textContent = formatTime(state.duration);
    title.textContent = state.sourceId;
    metronome.checked = state.metronomeEnabled;
    countIn.checked = state.countInEnabled;
    countIn.disabled = !state.metronomeEnabled;
    metronomeGain.disabled = !state.metronomeEnabled;
    metronomeGain.value = String(state.metronomeGain);

    const newTrackKey = JSON.stringify([state.urls, state.names]);
    if (newTrackKey !== trackKey) {
      trackKey = newTrackKey;
      trackList.replaceChildren();
      trackControls = state.names.map((defaultName, index) => {
        const name = options.trackName?.(defaultName, index, state.urls[index]) ?? defaultName;
        const row = element("div", "sm-controls__track");
        const enabledLabel = element("label", "sm-controls__toggle");
        const enabled = element("input", "");
        enabled.type = "checkbox";
        enabledLabel.append(enabled, ` ${name}`);
        const soloLabel = element("label", "sm-controls__toggle");
        const solo = element("input", "");
        solo.type = "checkbox";
        soloLabel.append(solo, " Solo");
        solo.setAttribute("aria-label", `Solo ${name}`);
        const gainLabel = element("label", "sm-controls__field", `Volume: ${name}`);
        const gain = element("input", "");
        gain.type = "range";
        gain.min = "0";
        gain.max = "3";
        gain.step = "0.05";
        gainLabel.append(gain);
        const panLabel = element("label", "sm-controls__field", `Pan: ${name}`);
        const pan = element("input", "");
        pan.type = "range";
        pan.min = "-90";
        pan.max = "90";
        pan.step = "5";
        panLabel.append(pan);
        enabled.addEventListener("change", () => mixer.setTrackMuted(index, !enabled.checked));
        solo.addEventListener("change", () => mixer.setTrackSolo(index, solo.checked));
        gain.addEventListener("input", () => mixer.setTrackGain(index, Number(gain.value)));
        pan.addEventListener("input", () => mixer.setTrackPan(index, Number(pan.value)));
        row.append(enabledLabel, soloLabel, gainLabel, panLabel);
        trackList.append(row);
        return { enabled, solo, gain, pan };
      });
    }
    trackControls.forEach(({ enabled, solo, gain, pan }, index) => {
      enabled.checked = !state.mutes[index];
      enabled.disabled = !ready;
      solo.checked = state.solos[index];
      solo.disabled = !ready;
      gain.disabled = !ready || state.mutes[index];
      pan.disabled = !ready || state.mutes[index];
      gain.value = String(state.gains[index]);
      pan.value = String(state.pans[index]);
    });

    const newMarkerKey = JSON.stringify([state.markers, state.duration, ready]);
    if (newMarkerKey !== markerKey) {
      markerKey = newMarkerKey;
      const entries = ready ? Object.entries(state.markers)
        .map(([time, name]) => ({ time: Number(time), name }))
        .filter(({ time }) => Number.isFinite(time) && time >= 0 && time <= state.duration)
        .sort((a, b) => a.time - b.time) : [];
      markerRail.replaceChildren(...entries.map(({ time, name }) => {
        const marker = iconButton(`Seek to ${name} at ${formatTime(time)}`, "");
        marker.className = "sm-controls__marker";
        marker.style.left = `${time / state.duration * 100}%`;
        addMarkerLabel(marker, name);
        marker.addEventListener("click", () => mixer.seek(time));
        return marker;
      }));
    }
  });

  return () => {
    unsubscribe();
    root.remove();
  };
}
