import { AudioMixer, mountStyledControls, type MixerState } from "stemmixer.js";
import "stemmixer.js/styled-controls.css";

declare const mixer: AudioMixer;
declare const host: HTMLElement;
const state: MixerState = mixer.snapshot();
const unmount: () => void = mountStyledControls(host, mixer);
void state;
void unmount;
