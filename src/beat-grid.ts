export interface Beat {
  time: number;
  accent: boolean;
}

interface Segment {
  start: number;
  end: number;
  anchorTime: number;
  anchorBeat: number;
  beatDuration: number;
  beatsPerBar: number;
}

// Absorbs floating point error when a beat falls exactly on a boundary.
const EPSILON = 1e-6;
// Map positions are often rounded, so ignore a beat this close before a new bar.
const BAR_TOLERANCE = 0.01;

/**
 * Beat positions (in song seconds) derived from tempo and time signature maps.
 * Tempo changes keep the current beat phase; time signature changes start a new bar.
 */
export class BeatGrid {
  private constructor(private segments: Segment[]) {}

  static create(tempos: Record<number, number>, signatures: Record<number, string>, compoundMeter = false): BeatGrid | null {
    // Object keys that are not integers (e.g. "1.5") are not enumerated in numeric order.
    const tempoList = Object.entries(tempos)
      .map(([time, value]) => ({ time: Number(time), value }))
      .filter(({ value }) => value > 0)
      .sort((a, b) => a.time - b.time);
    const signatureList = Object.entries(signatures)
      .map(([time, value]) => {
        const [numerator, denominator] = value.split("/").map(Number);
        return { time: Number(time), numerator, denominator };
      })
      .filter(({ numerator, denominator }) => numerator > 0 && denominator > 0)
      .sort((a, b) => a.time - b.time);
    if (!tempoList.length || !signatureList.length) return null;

    const times = [...new Set([...tempoList, ...signatureList].map(({ time }) => time))].sort((a, b) => a - b);
    const segments: Segment[] = [];
    for (const time of times) {
      const tempo = tempoList.filter((entry) => entry.time <= time).at(-1) ?? tempoList[0];
      const signature = signatureList.filter((entry) => entry.time <= time).at(-1) ?? signatureList[0];
      const grouped = compoundMeter && signature.denominator === 8 && signature.numerator % 3 === 0;
      const beatDuration = (tempo.value / 1_000_000) * 4 / signature.denominator * (grouped ? 3 : 1);
      const segment: Segment = {
        start: time,
        end: Infinity,
        anchorTime: time,
        anchorBeat: 0,
        beatDuration,
        beatsPerBar: signature.numerator / (grouped ? 3 : 1),
      };
      const previous = segments.at(-1);
      if (!previous) {
        // The first entry also covers any lead-in before it.
        segment.start = -Infinity;
      } else if (signatureList.some((entry) => entry.time === time)) {
        previous.end = time - BAR_TOLERANCE;
      } else {
        previous.end = time;
        const beats = Math.ceil((time - previous.anchorTime) / previous.beatDuration - EPSILON);
        const remaining = beats - (time - previous.anchorTime) / previous.beatDuration;
        segment.anchorTime = time + remaining * beatDuration;
        segment.anchorBeat = previous.anchorBeat + beats;
      }
      segments.push(segment);
    }
    return new BeatGrid(segments);
  }

  /** Beats with `from <= time < to`. */
  beatsBetween(from: number, to: number): Beat[] {
    const beats: Beat[] = [];
    for (const segment of this.segments) {
      const end = Math.min(to, segment.end);
      let index = Math.ceil((Math.max(from, segment.start) - segment.anchorTime) / segment.beatDuration - EPSILON);
      let time = segment.anchorTime + index * segment.beatDuration;
      while (time < end - EPSILON) {
        beats.push({ time, accent: isDownbeat(segment.anchorBeat + index, segment.beatsPerBar) });
        time = segment.anchorTime + ++index * segment.beatDuration;
      }
    }
    return beats;
  }

  /**
   * Clicks leading into `offset`, in phase with the first beat at or after it.
   * Times are in song seconds and all lie before `offset`.
   */
  countIn(offset: number, bars: number): Beat[] {
    const segment = this.segments.filter((candidate) => candidate.start <= offset + EPSILON).at(-1) ?? this.segments[0];
    const { beatDuration, beatsPerBar } = segment;
    const index = Math.ceil((offset - segment.anchorTime) / beatDuration - EPSILON);
    const target = segment.anchorTime + index * beatDuration;
    const count = bars * beatsPerBar;
    return Array.from({ length: count }, (_, i) => ({
      time: target - (count - i) * beatDuration,
      accent: isDownbeat(segment.anchorBeat + index - (count - i), beatsPerBar),
    }));
  }
}

function isDownbeat(beat: number, beatsPerBar: number): boolean {
  return beat % beatsPerBar === 0;
}
