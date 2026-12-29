import type { MarkerMap, TempoMap, TimeSignatureMap } from "./audio-mixer";

function parseMap<T>(text: string, label: string, parseValue: (value: string) => T): Record<number, T> {
  const map: Record<number, T> = {};
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const match = line.match(/^\s*(\d+(?:\.\d+)?)\s*=\s*(.*?)\s*$/);
    if (!match || !match[2]) throw new Error(`${label}, line ${index + 1}: use seconds = value.`);
    const position = Number(match[1]);
    if (!Number.isFinite(position)) throw new Error(`${label}, line ${index + 1}: invalid position.`);
    if (Object.hasOwn(map, position)) throw new Error(`${label}, line ${index + 1}: duplicate position.`);
    try {
      map[position] = parseValue(match[2]);
    } catch (error) {
      throw new Error(`${label}, line ${index + 1}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return map;
}

export function readMaps(
  temposText: string,
  signaturesText: string,
  markersText: string,
): { tempos: TempoMap; timeSignatures: TimeSignatureMap; markers: MarkerMap } {
  const tempos = parseMap(temposText, "Tempo", (value) => {
    const bpm = Number(value);
    if (!Number.isFinite(bpm) || bpm < 20 || bpm > 400) throw new Error("BPM must be between 20 and 400.");
    return 60_000_000 / bpm;
  });
  const timeSignatures = parseMap(signaturesText, "Time signature", (value) => {
    const match = value.match(/^(\d+)\/(1|2|4|8|16|32)$/);
    if (!match || Number(match[1]) < 1 || Number(match[1]) > 32) {
      throw new Error("use 1–32 beats over 1, 2, 4, 8, 16 or 32 (e.g. 4/4).");
    }
    return `${Number(match[1])}/${match[2]}`;
  });
  if (!Object.hasOwn(tempos, 0) || !Object.hasOwn(timeSignatures, 0)) {
    throw new Error("Tempo and time signature maps must each have an entry at 0 seconds.");
  }
  return { tempos, timeSignatures, markers: parseMap(markersText, "Marker", (value) => value) };
}
