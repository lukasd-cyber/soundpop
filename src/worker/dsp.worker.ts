/** Heavy offline work lives here, away from the UI and audio threads. */
import * as A from '../dsp/analysis.ts';
import { harmonise, type HarmonyJob } from '../dsp/harmoniser.ts';
import { trackPitch, segmentNotes } from '../dsp/pitch.ts';
import { renderRatioCurve } from '../dsp/psola.ts';
import { stretchPitch, warpTime, resample } from '../dsp/stretch.ts';
import { encodeMp3, encodeWav } from '../dsp/encode.ts';
export interface ClipJob { ch: Float32Array[]; sr: number; pitchCurve?: Float32Array; warp?: [number, number][]; stretch: number; semis: number; keep: boolean; reverse: boolean }
export const ops = {
  clip(j: ClipJob, p: (v: number) => void) {
    let c = j.ch; if (j.pitchCurve) c = renderRatioCurve(c, j.sr, j.pitchCurve); if (j.warp?.length) c = warpTime(c, j.sr, j.warp);
    if (Math.abs(j.stretch - 1) > 1e-4 || Math.abs(j.semis) > 1e-3) c = stretchPitch(c, j.sr, j.stretch, j.semis, j.keep, p);
    if (j.reverse) c = c.map(x => x.slice().reverse()); return c;
  },
  peaks: (j: { ch: Float32Array[] }) => A.peaksOf(j.ch),
  tempo: (j: { ch: Float32Array[]; sr: number }) => ({ ...A.detectBpm(j.ch, j.sr) }),
  key: (j: { ch: Float32Array[]; sr: number }) => A.detectKey(j.ch, j.sr),
  songKey: (j: { backing: { ch: Float32Array[]; sr: number }[]; voices: { ch: Float32Array[]; sr: number }[]; midi: number[] | null; bass: number[] | null }) => A.songKey(j.backing, j.voices, j.midi, j.bass),
  level: (j: { ch: Float32Array[]; sr: number }) => A.activeLevel(j.ch, j.sr),
  loudness: (j: { ch: Float32Array[]; sr: number }) => A.loudness(j.ch, j.sr),
  pitch: (j: { ch: Float32Array[]; sr: number }, p: (v: number) => void) => { const t = trackPitch(A.toMono(j.ch), j.sr, 70, 1100, p); return { track: t, notes: segmentNotes(t) }; },
  harmonise: (j: HarmonyJob, p: (v: number) => void) => harmonise(j, p),
  silence: (j: { ch: Float32Array[]; sr: number; thr: number | null; min: number }) => { const thr = j.thr ?? A.autoSilenceThreshold(j.ch, j.sr); return { thr, spans: A.findSilence(j.ch, j.sr, thr, j.min) }; },
  align: (j: { a: Float32Array[]; srA: number; startA: number; b: Float32Array[]; srB: number; startB: number; tight: number }) => A.alignVocals(j.a, j.srA, j.startA, j.b, j.srB, j.startB, j.tight),
  timing: (j: { ch: Float32Array[]; sr: number; start: number; grid: number; strength: number }) => A.timingMap(j.ch, j.sr, j.start, j.grid, j.strength),
  separate: (j: { ch: Float32Array[]; sr: number }, p: (v: number) => void) => A.separateCentre(j.ch, j.sr, p),
  diagnose: (j: { ch: Float32Array[]; sr: number; key: number; scale: number[] }) => A.diagnose(j.ch, j.sr, j.key, j.scale),
  resample: (j: { ch: Float32Array[]; ratio: number }) => j.ch.map(c => resample(c, j.ratio)),
  wav: (j: { ch: Float32Array[]; sr: number; bits: 16 | 24 | 32 }) => encodeWav(j.ch, j.sr, j.bits),
  mp3: (j: { ch: Float32Array[]; sr: number; kbps: number }, p: (v: number) => void) => encodeMp3(j.ch, j.sr, j.kbps, p),
};
export type Ops = typeof ops;
const buffers = (v: any, out: Set<ArrayBuffer> = new Set()) => { if (ArrayBuffer.isView(v)) out.add(v.buffer as ArrayBuffer); else if (Array.isArray(v)) { if (typeof v[0] === 'object') v.forEach(x => buffers(x, out)); } else if (v && typeof v === 'object') Object.values(v).forEach(x => buffers(x, out)); return out; };
self.onmessage = async (e: MessageEvent) => {
  const { id, op, arg } = e.data;
  try { const r = await (ops as any)[op](arg, (p: number) => (self as any).postMessage({ id, p })); (self as any).postMessage({ id, r }, [...buffers(r)]); }
  catch (err: any) { (self as any).postMessage({ id, e: String(err?.message ?? err) }); }
};
