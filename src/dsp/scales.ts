export const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const SCALES: Record<string, number[]> = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] };
export const midiName = (m: number) => NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
export const midiFreq = (m: number) => 440 * 2 ** ((m - 69) / 12);
export const freqMidi = (f: number) => 69 + 12 * Math.log2(f / 440);
export const inScale = (m: number, key: number, scale: string) => (SCALES[scale] ?? SCALES.chromatic).includes((((m - key) % 12) + 12) % 12);
/** Nearest allowed scale note to a fractional midi pitch. */
export function nearestNote(m: number, key: number, scale: string): number {
  const r = Math.round(m); let best = r, bd = 99;
  for (let c = r - 3; c <= r + 3; c++) if (inScale(c, key, scale)) { const d = Math.abs(c - m); if (d < bd) { bd = d; best = c; } }
  return best;
}
