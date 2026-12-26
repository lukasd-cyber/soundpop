/** Voice styles: a tuning speed plus extra effects that go in front of the track's own chain. Everything they add is an ordinary effect you can open and change. */
import { mkFx } from '../audio/fx.ts';
import { TUNE_PRESETS, type TuneParams } from '../dsp/autotune.ts';
import { P } from '../core/store.ts';
import type { FxInst, Track } from '../core/types.ts';
import { updTrack } from '../core/actions.ts';
type R = Record<string, number>; const f = (t: string, p: R = {}) => mkFx(t, p);
/** Steps for the harmony effect */
const V = { octDown: 1, sixthDown: 2, fifthDown: 3, fourthDown: 4, thirdDown: 5, same: 6, third: 7, fourth: 8, fifth: 9, sixth: 10, oct: 11 };
const har = (v: number[], x: R = {}) => f('harmony', { v0: v[0] ?? 0, v1: v[1] ?? 0, v2: v[2] ?? 0, v3: v[3] ?? 0, ...x }), verb = (decay: number, mix: number) => f('reverb', { type: 4, decay, mix, low: 350, pre: 25 });
const soft = TUNE_PRESETS['Modern Pop'], hard = TUNE_PRESETS['Hard Tune'];
export interface Style { name: string; desc: string; tune: Partial<TuneParams>; fx: () => FxInst[] }
export const STYLES: Style[] = [
  { name: 'Low octave', desc: 'Hard tuning with your voice an octave lower underneath. Like Modern Rap in BandLab.', tune: hard, fx: () => [har([V.octDown], { level: 42, width: 0 })] },
  { name: 'Big harmony', desc: 'Four extra singers around you. Like Big Harmony in BandLab.', tune: soft, fx: () => [har([V.third, V.fifth, V.fourthDown, V.octDown], { level: 46, width: 90 })] },
  { name: 'Duet', desc: 'A second singer a third above. Like Duet in BandLab.', tune: soft, fx: () => [har([V.third], { level: 58, width: 25 })] },
  { name: 'Robot', desc: 'One flat, electronic note at a time. Like Robot in BandLab.', tune: hard, fx: () => [f('vocoder', { chord: 0, oct: 1, mix: 78, air: 45, rel: 25 })] },
  { name: 'Android', desc: 'Half human, half machine. Like Simulacrum in BandLab.', tune: hard, fx: () => [f('vocoder', { chord: 1, oct: 1, mix: 38, air: 40, rel: 40 }), f('sweepphaser', { rate: 0.18, fb: 45, mix: 38, lo: 300, hi: 4200 })] },
  { name: 'Third below', desc: 'A warm voice just under yours. Like Third in BandLab.', tune: soft, fx: () => [har([V.thirdDown], { level: 55, width: 20 })] },
  { name: 'Chip', desc: 'A tiny, high copy on top. Like Chip in BandLab.', tune: hard, fx: () => [har([V.oct], { level: 45, width: 15, formant: 5 })] },
  { name: 'Ocean', desc: 'A third below, drifting in a wide space. Like Ocean in BandLab.', tune: soft, fx: () => [har([V.thirdDown], { level: 50, width: 60 }), f('chorus', { rate: 0.25, depth: 40, mix: 28 }), verb(3, 20)] },
  { name: 'Phone call', desc: 'Tuned and squeezed through a phone line. Like Telephone in BandLab.', tune: soft, fx: () => [f('phone', { low: 420, high: 3200, drive: 30, noise: 0 })] },
  { name: 'Amped', desc: 'A robot through a loud, wide amp. Like Amped in BandLab.', tune: hard, fx: () => [f('vocoder', { chord: 1, oct: 1, mix: 45, air: 50, rel: 25 }), f('dist', { type: 0, drive: 34, tone: 6000, mix: 55 }), f('spreader', { lower: 10, upper: 75, freq: 400 })] },
  { name: 'Warm thirds', desc: 'Soft and mellow with thirds below. Like AppleX in BandLab.', tune: soft, fx: () => [har([V.thirdDown, V.sixthDown], { level: 44, width: 55 }), f('eq3', { low: 2, high: -5 }), f('doubler', { detune: 8, time: 18, mix: 24 })] },
  { name: 'Halo', desc: 'Synth chords that glow behind each word. Like Halo in BandLab.', tune: soft, fx: () => [f('vocoder', { chord: 2, oct: 2, mix: 34, air: 35, rel: 140 }), verb(3.4, 22)] },
  { name: 'Drone', desc: 'Your words over one long, low note. Like Drone in BandLab.', tune: hard, fx: () => [f('vocoder', { chord: 1, oct: 0, mix: 68, air: 45, rel: 160 })] },
  { name: 'Fourth above', desc: 'An open, folk-like harmony. Like Stone in BandLab.', tune: soft, fx: () => [har([V.fourth], { level: 50, width: 25 })] },
  { name: 'Fifth below', desc: 'A deep, solid voice under yours. Like Yummy in BandLab.', tune: soft, fx: () => [har([V.fifthDown], { level: 52, width: 20 })] },
  { name: 'Stacked', desc: 'Close harmonies squeezed tight together. Like Play Card in BandLab.', tune: hard, fx: () => [har([V.third, V.fifth, V.thirdDown, V.same], { level: 52, width: 65 }), f('fet', { input: 12, att: 5, rel: 6, ratio: 2, gain: -4 })] },
  { name: 'Wide open', desc: 'A fifth above and a fourth below. Like Ultrashift in BandLab.', tune: hard, fx: () => [har([V.fifth, V.fourthDown], { level: 50, width: 80 })] },
  { name: 'Hyper duet', desc: 'A gritty, shiny duet. Like Hyper in BandLab.', tune: TUNE_PRESETS.Hyperpop, fx: () => [har([V.third, V.oct], { level: 50, width: 60, formant: 2 }), f('dist', { type: 0, drive: 24, tone: 9000, mix: 40 })] },
  { name: 'Bits', desc: 'An old games console sings your line. Like Bitz in BandLab.', tune: hard, fx: () => [f('crush', { bits: 7, rate: 9000, mix: 62 })] },
  { name: 'Future', desc: 'Harmonies floating in space. Like Futurescape in BandLab.', tune: soft, fx: () => [har([V.third, V.fifth], { level: 45, width: 90 }), f('dimension', { mode: 3 }), f('shimmer', { mix: 24, tail: 55 })] },
  { name: 'Talking wah', desc: 'A filter that opens as you sing. Like Krafty in BandLab.', tune: hard, fx: () => [f('wah', { freq: 480, sens: 70, q: 3.5, mix: 75 })] },
  { name: 'Giant', desc: 'Only the low octave, huge and slow. Like Gorgon in BandLab.', tune: hard, fx: () => [har([V.octDown], { level: 95, dry: 12, width: 0, formant: -2.5 })] },
];
const front = (t: Track) => (t.fx[0]?.type === 'gain' && !t.fx[0].style ? 1 : 0);
/** Harmonies and synth voices that came with a style sing in the key AutoTune is set to. */
export function followKey(t: Track, all = false) { const min = t.tune.scale === 'minor' || (t.tune.scale === 'chromatic' && P().scale === 'minor'); for (const x of t.fx) if (x.style || all) { if (x.type === 'harmony') Object.assign(x.p, { key: t.tune.key, scale: min ? 1 : 0 }); if (x.type === 'vocoder') { x.p.key = t.tune.key; if (x.p.chord >= 2) x.p.chord = min ? 3 : 2; } } }
export const styleOf = (t: Track) => t.fx.find(x => x.style)?.style ?? null;
export function setStyle(id: string, name: string | null) {
  const s = STYLES.find(s => s.name === name), p = P(), other = p.tracks.some(x => x.tune.on); updTrack(id, s ? `Voice style: ${s.name}` : 'Remove voice style', t => { t.fx = t.fx.filter(x => !x.style); if (!s) return; const key = t.tune.on || other ? {} : { key: p.key, scale: p.scale }; t.tune = { ...t.tune, ...s.tune, ...key, on: true, preset: 'Custom' }; t.fx.splice(front(t), 0, ...s.fx().map(x => ({ ...x, style: s.name }))); followKey(t); });
}
