import { TUNE_DEFAULT, TUNE_PRESETS, type TuneParams } from '../dsp/autotune.ts';
import { mkFx } from '../audio/fx.ts';
import { edit, P, Store } from '../core/store.ts';
import { uid, type FxInst, type Preset } from '../core/types.ts';
import { db } from './db.ts';
type R = Record<string, number>; const f = (t: string, p: R = {}) => mkFx(t, p);
const hp = (freq: number) => f('hp', { freq }), comp = (thr: number, ratio: number, gain: number, x: R = {}) => f('comp', { thr, ratio, gain, ...x }), ess = (thr = -34, range = 8) => f('deess', { thr, range });
/** Bands: 1 low shelf, 2 low mid, 3 mid, 4 presence, 5 air. */
const eq = (g1: number, g2: number, g3: number, g4: number, g5: number, lo = 90, x: R = {}) => f('eq', { f0: lo, g1, g2, g3, g4, g5, ...x });
const rev = (type: number, decay: number, mix: number, x: R = {}) => f('reverb', { type, decay, mix, ...x }), dly = (div: number, fb: number, mix: number, x: R = {}) => f('delay', { div, fb, mix, ...x });
const B = (name: string, tags: string, fx: () => FxInst[], tune?: Partial<TuneParams>): (() => Preset) => () => ({ id: 'b:' + name, name, tags, built: true, fx: fx(), ...(tune ? { tune: { ...TUNE_DEFAULT, on: true, ...tune } } : {}) });
const mk = [
  B('Clean Pop', 'lead bright natural', () => [eq(-1, -2.5, 0, 2, 2.5, 95), ess(), comp(-22, 3, 4), f('sat', { drive: 18, mix: 35 }), rev(3, 1.3, 14), dly(6, 22, 9)]),
  B('K-pop Lead', 'lead bright loud', () => [eq(-2, -3.5, -1, 3.5, 4, 110), ess(-36, 10), comp(-26, 4.5, 6, { att: 4, rel: 80 }), comp(-14, 2, 2, { att: 20, rel: 200 }), f('enhance', { presence: 45, air: 60, body: 10 }), rev(3, 1.6, 15, { pre: 35 }), dly(5, 20, 9)], TUNE_PRESETS['K-pop']),
  B('K-pop Backing', 'backing wide airy', () => [eq(-5, -4, -2, 1.5, 4, 180), ess(-40, 14), comp(-30, 5, 7, { att: 2, rel: 70 }), f('doubler', { detune: 11, time: 18, mix: 40 }), f('widener', { width: 160 }), rev(4, 2, 24, { pre: 15, low: 350 })], { ...TUNE_PRESETS['K-pop'], strength: 85 }),
  B('Bright and Airy', 'lead soft air', () => [eq(-2, -3, -1, 2, 5.5, 120), ess(-38, 12), comp(-25, 2.8, 4), f('enhance', { presence: 25, air: 75, body: 5 }), rev(3, 2.1, 20, { damp: 13000 })]),
  B('Dreamy Ethereal', 'ambient space soft', () => [eq(-3, -3, -2, 0, 4, 140), ess(-38, 10), comp(-26, 3, 4), f('chorus', { rate: 0.4, depth: 30, mix: 28 }), dly(7, 48, 24, { tone: 3500 }), rev(8, 5.5, 42, { pre: 40, low: 300 })]),
  B('Dark Pop', 'lead moody low', () => [eq(2, -1, -1.5, 0.5, -1.5, 80), ess(-34, 7), comp(-24, 4, 5), f('sat', { type: 2, drive: 38, mix: 45, tone: 7500 }), dly(5, 30, 13, { tone: 1800 }), rev(5, 3.2, 17, { damp: 3000, pre: 30 })]),
  B('Radio Ready', 'lead loud polished', () => [f('gate', { thr: -52, range: -20 }), eq(-1.5, -3, -0.5, 3, 3, 100), ess(-36, 10), comp(-28, 5, 7, { att: 3, rel: 60 }), comp(-16, 2.5, 2, { att: 15, rel: 180 }), f('sat', { drive: 25, mix: 40 }), f('limiter', { gain: 2, ceil: -2 }), rev(1, 0.7, 9), dly(6, 15, 7)]),
  B('Hyperpop', 'effect bright extreme', () => [eq(-5, -4, 0, 5, 6, 160), comp(-32, 8, 9, { att: 1, rel: 40 }), f('dist', { drive: 24, mix: 22, tone: 9000 }), f('formant', { formant: 2.5 }), f('widener', { width: 150 }), dly(3, 25, 12), rev(3, 1.1, 14)], TUNE_PRESETS.Hyperpop),
  B('Robotic', 'effect synthetic', () => [comp(-28, 6, 6, { att: 2 }), f('vocoder', { chord: 1, oct: 1, mix: 45, air: 45 }), f('flanger', { rate: 0.1, depth: 20, fb: 30, mix: 18 }), eq(-3, -2, 1, 3, 1)], TUNE_PRESETS.Robotic),
  B('Telephone', 'effect lofi thin', () => [comp(-28, 5, 5), f('phone', { drive: 45, noise: 6 })]),
  B('Distorted', 'effect aggressive', () => [hp(130), comp(-30, 6, 6, { att: 2 }), f('dist', { type: 0, drive: 58, tone: 5200, mix: 75 }), eq(-2, -2, 1.5, 2, -1), dly(3, 15, 8), rev(0, 0.6, 9)]),
  B('Whisper', 'soft intimate close', () => [f('denoise', { amount: 45 }), eq(-3, -2, 0, 3, 6, 150), ess(-42, 14), comp(-36, 5, 10, { att: 2, rel: 90 }), f('doubler', { detune: 7, time: 14, mix: 28 }), rev(1, 0.6, 9)]),
  B('Demonic', 'effect deep horror', () => [f('pitch', { semi: -7, keep: 0, mix: 62 }), f('dist', { drive: 34, mix: 32, tone: 3200 }), eq(5, 1, -2, -1, -3, 50), f('chorus', { rate: 0.2, depth: 45, mix: 30 }), rev(5, 4.5, 26, { damp: 2500 })]),
  B('Angelic', 'effect choir high', () => [eq(-6, -4, -1, 2, 6, 200), f('pitch', { semi: 12, keep: 1, mix: 26 }), f('doubler', { detune: 14, time: 26, mix: 50 }), dly(6, 38, 16), rev(8, 5, 44, { damp: 14000, low: 400 })]),
  B('Stadium', 'space big live', () => [eq(-1, -2, 0, 3, 2, 110), comp(-24, 4, 5), dly(8, 32, 17, { mode: 0, tone: 3000 }), rev(6, 4.2, 30, { pre: 85, low: 280 })]),
  B('Underwater', 'effect muffled', () => [f('lp', { freq: 620, q: 1.6 }), f('chorus', { rate: 0.35, depth: 75, mix: 55 }), f('autofilter', { freq: 520, rate: 0.18, depth: 28, q: 3 }), rev(4, 2.6, 34, { damp: 1600 })]),
  B('Glitch', 'effect rhythmic', () => [comp(-24, 4, 4), f('glitch', { div: 2, amount: 38 }), f('stutter', { div: 0, every: 3, len: 0 }), f('crush', { bits: 9, rate: 16000, mix: 25 }), dly(1, 20, 10)]),
  B('Vocal Chop', 'effect rhythmic bright', () => [hp(200), f('formant', { formant: 3.5 }), comp(-26, 6, 6, { att: 1, rel: 50 }), f('tremolo', { rate: 8, depth: 55, shape: 2 }), dly(5, 36, 20), rev(3, 1.8, 22)], TUNE_PRESETS['Hard Tune']),
  B('Lead Vocal', 'lead natural start', () => [eq(-1, -2, 0, 1.5, 1.5, 85), ess(-34, 7), comp(-22, 3, 4), rev(3, 1.2, 11)]),
  B('Backing Vocal', 'backing blend soft', () => [eq(-5, -3, -1.5, -0.5, 1.5, 170), ess(-38, 12), comp(-28, 4, 5, { att: 5 }), f('widener', { width: 145 }), rev(4, 1.8, 24, { low: 320 })]),
  B('Harmonies', 'backing wide stack', () => [eq(-6, -3, -2, 0, 2.5, 200), ess(-40, 14), comp(-30, 5, 6, { att: 3 }), f('doubler', { detune: 9, time: 20, mix: 35 }), f('widener', { width: 165 }), rev(4, 2.2, 28, { low: 380 })], { ...TUNE_PRESETS['Modern Pop'], strength: 75 }),
  B('Ad-libs', 'backing effect distant', () => [hp(260), f('lp', { freq: 7500 }), comp(-28, 5, 6), f('sat', { type: 2, drive: 40, mix: 40 }), dly(6, 42, 26), rev(4, 2.4, 25)]),
  B('Vocal Doubles', 'backing tight', () => [eq(-5, -3, -1, -1.5, 1, 160), ess(-42, 16), comp(-32, 6, 6, { att: 2, rel: 60 }), f('widener', { width: 170, spread: 55 })], TUNE_PRESETS['Modern Pop']),
];
export const builtIn = (): Preset[] => mk.map(b => b());
export const presets = new Store<{ list: Preset[] }>({ list: [] });
/** Set by the cloud layer to mirror changes to the signed-in account. */
export const presetSync: { push: null | ((p: Preset) => void); del: null | ((id: string) => void) } = { push: null, del: null };
export async function loadPresets() { presets.set({ list: (await db.all<Preset>('presets')).sort((a, b) => a.name.localeCompare(b.name)) }); }
const clone = (fx: FxInst[]) => fx.map(x => ({ ...x, id: uid(), p: { ...x.p } }));
export async function putPreset(p: Preset, sync = true) { p = { ...p, updated: Date.now() }; await db.put('presets', p.id, p); await loadPresets(); if (sync) presetSync.push?.(p); }
export async function savePreset(name: string, trackId: string, withTune: boolean) { const t = P().tracks.find(t => t.id === trackId)!; await putPreset({ id: uid(), name, fx: clone(t.fx), ...(withTune && t.tune.on ? { tune: { ...t.tune } } : {}) }); }
export async function delPreset(id: string) { await db.del('presets', id); await loadPresets(); presetSync.del?.(id); }
export function applyPreset(p: Preset, trackId: string) { edit(`Apply ${p.name}`, d => { const t = d.tracks.find(t => t.id === trackId); if (!t) return; t.fx = clone(p.fx); if (p.tune) t.tune = { ...p.tune, on: true, key: d.key, scale: d.scale }; }); }
