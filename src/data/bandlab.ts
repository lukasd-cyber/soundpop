/** Turns a shared BandLab preset into a SoundPop chain. The conversion is plain data in, plain data out; only fetchPreset touches the network. */
import { mkFx, FXMAP } from '../audio/fx.ts';
import type { FxInst } from '../core/types.ts';
type V = Record<string, any>; type R = Record<string, number>;
export interface BlEffect { slug: string; bypass?: boolean; params?: V }
export interface BlPreset { name: string; by: string; effects: BlEffect[] }
/** near: same controls, same numbers. rough: SoundPop's closest effect, set by ear-level guesswork. */
export interface Converted { fx: FxInst[]; near: string[]; rough: string[]; missed: string[] }
/** Every preset id in a pasted text, in order, without repeats. */
export const presetIds = (text: string): string[] => [...new Set([...text.matchAll(/bandlab\.com\/(?:[a-z-]+\/)?effect-presets\/([\w-]{4,200})/gi)].map(m => m[1]))];
export const presetLink = (id: string) => 'https://www.bandlab.com/effect-presets/' + id;
export async function fetchPreset(id: string): Promise<BlPreset> {
  let r: Response; try { r = await fetch('https://www.bandlab.com/api/v1.3/effect-presets/' + encodeURIComponent(id), { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000) }); } catch { throw new Error((window as any).claude ? 'This preview cannot reach BandLab. Use the public SoundPop link for this.' : 'Could not reach BandLab. Check your connection and try again.'); }
  if (r.status === 404 || r.status === 403 || r.status === 401) throw new Error('BandLab says this preset is private or was deleted.'); if (r.status === 429) throw new Error('BandLab asked us to slow down. Try again in a few minutes.'); if (!r.ok) throw new Error(`BandLab did not answer properly (${r.status}). Try again later.`);
  const j = await r.json().catch(() => null); if (!Array.isArray(j?.effects)) throw new Error('BandLab sent something SoundPop does not understand.');
  return { name: String(j.displayName ?? '').trim().slice(0, 80) || 'BandLab preset', by: String(j.attributors?.at?.(-1)?.username ?? '').slice(0, 60), effects: j.effects.filter((e: any) => typeof e?.slug === 'string').slice(0, 40) };
}
const N: Record<string, string> = { expGate: 'Noise gate', bossGE7: 'Graphic EQ', threeBandEq: '3-band EQ', simpleStudioReverb: 'Studio Reverb', deEsser: 'De-esser', compressor: 'Compressor', backCompr: 'Bus Compressor', la2aCompr: 'Opto Compressor', compr1176: 'FET Compressor', rossCompr: 'Pedal Compressor', ddelay: 'Digital Delay', ddelayPlus: 'Digital Delay Plus', ddelayPlus2: 'Digital Delay Plus', beatSyncDelay2: 'Beat Sync Delay', pingpongDelay: 'Ping Pong Delay', reverbHybrid: 'Hybrid Reverb', univerb: 'Univerb', springReverb2: 'Spring Reverb', oneKnobRoom: 'One Knob Room', oneKnobToasty: 'One Knob Toasty', oneKnobBrighter: 'One Knob Brighter', oneKnobEcho: 'One Knob Echo', oneKnobPunchy: 'One Knob Punchy', oneKnobBassy: 'One Knob Bassy', oneKnobLeveller: 'One Knob Leveller', oneKnobDirty: 'One Knob Dirty', vocalVerb2: 'Vocal Verb', vocalDoubler: 'Vocal Doubler', threeBandEq2: 'EQ with filters', exciter: 'Exciter', dimensionD: 'Dimension Chorus', bossCE5: 'Chorus Pedal', bossVB2: 'Vibrato', ehSmallStone: 'Phaser Pedal', antiSqueal: 'Anti-squeal', tubeScreamer: 'Tube Overdrive', tubeScreamer2: 'Tube Overdrive', bossBD2: 'Blues Overdrive', genericAmp: 'Guitar amp', guitarAmp: 'Guitar amp', guitarCab: 'Speaker cabinet', cabinet: 'Speaker cabinet', multibandComp2: 'Multiband Compressor', cleanLimiter: 'Limiter', masteringLimiter: 'Limiter', tapeSimulator: 'Tape', visualEq: 'Visual EQ', stereoSpreader: 'Stereo Spreader', autoPan: 'Auto-pan', lofi: 'Lo-fi', gain2: 'Gain' };
/** "autoPitchThing2" becomes "Auto pitch thing". */
export const label = (slug: string) => N[slug] ?? (s => s[0].toUpperCase() + s.slice(1).toLowerCase())(slug.replace(/\d+$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim() || slug);
const n = (x: any, d: number) => { const v = typeof x === 'string' && x.trim() ? Number(x) : x; return typeof v === 'number' && Number.isFinite(v) ? v : d; };
/** An effect with every value kept inside what its control allows. */
function f(type: string, p: R): FxInst { const d = FXMAP.get(type)!; return mkFx(type, Object.fromEntries(Object.entries(p).map(([k, v]) => { const q = d.params.find(x => x.k === k); if (!q) throw new Error(`${type} has no ${k}`); const c = Math.min(q.max, Math.max(q.min, Number.isFinite(v) ? v : q.d)); return [k, q.opts ? Math.round(c) : Math.round(c * 1000) / 1000]; }))); }
const NOTE: Record<string, [number, number]> = { wholeNote: [12, 4], halfNoteDotted: [13, 3], dottedHalfNote: [13, 3], halfNote: [8, 2], halfNoteTriplet: [9, 4 / 3], quarterNoteDotted: [7, 1.5], dottedQuarterNote: [7, 1.5], quarterNote: [6, 1], quarterNoteTriplet: [10, 2 / 3], eighthNoteDotted: [5, 0.75], dottedEighthNote: [5, 0.75], eighthNote: [3, 0.5], eighthNoteTriplet: [4, 1 / 3], sixteenthNoteDotted: [2, 0.375], dottedSixteenthNote: [2, 0.375], sixteenthNote: [1, 0.25], sixteenthNoteTriplet: [11, 1 / 6], thirtySecondNote: [0, 0.125] };
const FREE = 9;
/** Delay time from a note name when the effect follows the tempo, otherwise from seconds. */
function time(sync: boolean, note: any, sec: any, bpm: number): R { const t = sync ? NOTE[note] : undefined; return t && t[0] !== FREE ? { div: t[0] } : { div: FREE, time: t ? (t[1] * 60000) / bpm : n(sec, 0.35) * 1000 }; }
const yes = (x: any) => x === true || x === 1 || String(x) === 'true' || String(x) === 'on';
/** Amounts come as 0 to 1, or already as a percentage. */
const pc = (x: any, d: number) => { const v = n(x, NaN); return Number.isNaN(v) ? d : Math.abs(v) <= 1 ? v * 100 : v; };
const curve = (t: any) => { const s = String(t).toLowerCase(); return /low-?_?shelf/.test(s) ? 2 : /high-?_?shelf/.test(s) ? 4 : /high-?_?pass|hpf|low-?_?cut/.test(s) ? 1 : /low-?_?pass|lpf|high-?_?cut/.test(s) ? 5 : /band-?_?pass/.test(s) ? 6 : /notch|stop/.test(s) ? 7 : 3; };
const PLATE = 3, SPRING = 7, room = (ir: any) => { const s = String(ir ?? '').toLowerCase(); return /plate/.test(s) ? PLATE : /spring/.test(s) ? SPRING : /cathedral|church/.test(s) ? 5 : /hall|institute|theat/.test(s) ? 4 : /chamber|stair/.test(s) ? 2 : /booth|studio|class/.test(s) ? 1 : 0; };
type M = (p: V, bpm: number) => FxInst[];
const near: Record<string, M> = {
  expGate: p => [f('gate', { thr: n(p.threshold, -40), att: n(p.attack, 0.005) * 1000, rel: n(p.release, 0.2) * 1000, hold: 40, range: -40 })],
  // BandLab's compressor turns itself up the way the browser's own does, and presets put high gate thresholds after it that rely on that
  compressor: p => [f('comp', { thr: n(p.threshold, -24), ratio: n(p.ratio, 4), att: n(p.attack, 0.005) * 1000, rel: n(p.release, 0.1) * 1000, knee: n(p.knee, 6), gain: -0.6 * n(p.threshold, -24) * (1 - 1 / Math.max(1, n(p.ratio, 4))), sc: 20 })],
  deEsser: p => [f('deess', { thr: n(p.threshold, -20), freq: n(p.frequency, 7000), range: 12 })],
  bossGE7: p => [f('geq', { g100: n(p.gainAt100Hz, 0), g200: n(p.gainAt200Hz, 0), g400: n(p.gainAt400Hz, 0), g800: n(p.gainAt800Hz, 0), g1600: n(p.gainAt1600Hz, 0), g3200: n(p.gainAt3200Hz, 0), g6400: n(p.gainAt6400Hz, 0), out: n(p.level, 0) })],
  threeBandEq: p => [f('eq3', { low: n(p.lowGain, 0), mid: n(p.midGain, 0), high: n(p.highGain, 0), freq: n(p.midFreq, 1000) })],
  ddelay: p => [f('ddelay', { dry: n(p.dry, 100), wet: n(p.wet, 20), div: FREE, time: n(p.time, 0.3) * 1000, fb: n(p.regen, 20), lpf: n(p.lpf, 5000), hpf: n(p.hpf, 200), spread: n(p.stereo, 0) ? 45 : 0, level: n(p.level, 0) })],
  ddelayPlus: (p, b) => [f('ddelay', { dry: n(p.dry, 1) * 100, wet: n(p.wet, 0.2) * 100, ...time(p.delayUnitSelection === 'delayTimeBeats', p.delayTimeBeats, p.delayTimeMsec, b), fb: n(p.feedback, 0.2) * 100, lpf: n(p.lpf, 5000), hpf: n(p.hpf, 200), spread: n(p.spread, 0) * 100, level: n(p.level, 0) })],
  beatSyncDelay: (p, b) => [f('delay', { mode: 0, ...time(p.delayUnitSelection !== 'delayTime', p.syncDelay, p.delayTime, b), fb: Math.min(85, n(p.feedback, 0.2) * 100), tone: n(p.cutoff, 5000), low: 20, mix: n(p.dryWetMix, 0.2) * 100 })],
  delay: (p, b) => near.beatSyncDelay({ ...p, delayUnitSelection: 'delayTime' }, b),
  pingpongDelay: (p, b) => { const o = time(p.delayOffsetUnitSelection !== 'delayOffsetSec', p.delayOffsetBeats ?? p.delayTimeBeats, p.delayOffsetSec ?? p.delayTimeSec, b); return [f('pingpong', { ...time(p.delayUnitSelection !== 'delayTimeSec', p.delayTimeBeats, p.delayTimeSec, b), odiv: o.div, ...(o.time ? { otime: o.time } : {}), fb: n(p.feedback, 0.2) * 100, cut: n(p.cutoff, 5000), spread: n(p.spread, 0.85) * 100, mix: n(p.dryWetMix, 0.2) * 100 })]; },
  filter: p => [f('filter', { t0: curve(p.filterType ?? 'peaking'), f0: n(p.frequency, 1000), g0: n(p.gain, 0), q0: n(p.q, 1) })],
  visualEq: p => { const L: R[] = []; for (let i = 0; i < 12; i++) { const t = p[`filter${i}Type`]; if (!t) continue; L.push({ t: String(p[`filter${i}Active`] ?? 'true') === 'true' ? curve(t) : 0, f: n(p[`filter${i}Freq`], 1000), g: n(p[`filter${i}Gain`], 0), w: Math.max(0.05, n(p[`filter${i}Bandwidth`], 1)) }); } const out: FxInst[] = []; for (let i = 0; i < Math.max(1, L.length); i += 3) out.push(f('veq', Object.fromEntries([0, 1, 2].flatMap(k => { const x = L[i + k]; return x ? Object.entries(x).map(([a, v]) => [a + k, v]) : [['t' + k, 0]]; })))); return out; },
  threeBandEq2: p => [f('veq', { t0: 1, f0: n(p.hpfFreq, 20), t1: 3, f1: n(p.peakFreq, 1000), g1: n(p.peakGain, 0), w1: (2 / Math.LN2) * Math.asinh(1 / (2 * Math.max(0.1, n(p.peakQ, 1)))), t2: 5, f2: n(p.lpfFreq, 20000) })],
  simpleStudioReverb: p => [f('studioverb', { mix: n(p.mix, 2), size: n(p.size, 3), color: n(p.color, 5) })],
  reverbHybrid: p => [f('hybridverb', { ir: /chamber/i.test(p.irType) ? 0 : /plate/i.test(p.irType) ? 1 : /room/i.test(p.irType) ? 2 : 3, size: n(p.roomSize, 3), damp: n(p.dampening, 7000), spread: n(p.spread, 5), mix: pc(p.dryWetMix, 30) })],
  univerb: p => { const i = ['atrium', 'institute', 'booth', 'college', 'union', 'class'].findIndex(k => String(p.irType ?? '').toLowerCase().includes(k)); return [f('places', { place: i < 0 ? 1 : i, mix: pc(p.dryWetMix, 25) })]; },
  springReverb2: p => [f('spring', { mode: p.mode === 'short' ? 0 : p.mode === 'long' ? 2 : 1, amount: n(p.intensity, 40) })],
  vocalVerb2: p => [f('vocalverb', { mix: pc(p.dryWetMix, 30), size: pc(p.size, 45), refl: n(p.earlyReflectGain, 0.22) < 0 ? 100 * 10 ** (n(p.earlyReflectGain, 0) / 20) : pc(p.earlyReflectGain, 22), duck: yes(p.duckingActive) ? 1 : 0, thr: n(p.duckingThreshold, -23), amount: pc(p.duckingAmount, 54) })],
  vocalDoubler: p => [f('doubler', { detune: 4 + pc(p.depth, 50) * 0.16, time: 12 + pc(p.depth, 50) * 0.16, width: pc(p.spread, 80), mix: 20 + pc(p.depth, 50) * 0.45 })],
  backCompr: p => [f('fbk', { thr: n(p.threshold, 10), ratio: n(p.ratio, 4), att: n(p.attack, 0.01) * 1000, rel: n(p.release, 0.3) * 1000, gain: n(p.makeupGain, 0) })],
  la2aCompr: p => [f('opto', { red: n(p.threshold, 20), mode: p.mode === 'limit' ? 1 : 0, gain: n(p.makeupGain, 0) })],
  compr1176: p => [f('fet', { input: n(p.gain, 6), gain: n(p.makeup, 0), att: n(p.attack, 4), rel: n(p.release, 4), ratio: Math.max(0, [4, 8, 12, 20].indexOf(n(p.ratio, 4))) })],
  rossCompr: p => [f('pedalcomp', { sus: n(p.sustain, 20), level: n(p.level, 0) })],
  compander: p => [f('compander', { mode: p.mode === 'compressedGater' ? 1 : p.mode === 'brokenSpeaker' ? 2 : 0, low: n(p.expThreshold, -50), high: n(p.comprThreshold, -18), gain: n(p.makeupGain, 0) })],
  multibandComp2: p => [f('multicomp', { input: n(p.main_inputGain, 0), out: n(p.main_outputGain, 0), x0: n(p.crossover0, 200), x1: n(p.crossover1, 1000), x2: n(p.crossover2, 4600), ...Object.fromEntries([0, 1, 2, 3].flatMap(i => [['t' + i, n(p[`band${i}_threshold`], 0)], ['q' + i, n(p[`band${i}_ratio`], 4)], ['a' + i, n(p[`band${i}_attack`], 50)], ['r' + i, n(p[`band${i}_release`], 50)], ['g' + i, n(p[`band${i}_makeupGain`], 0)], ['s' + i, yes(p[`band${i}_solo`]) ? 1 : 0]])) })],
  cleanLimiter: p => [f('cleanlimit', { input: n(p.input, 0), thr: n(p.threshold, -1), style: /low/i.test(p.type) ? 1 : 0, rel: p.release === 'fast' ? 1 : 0 })],
  masteringLimiter: p => [f('masterlimit', { gain: n(p.gain, 0), enhance: n(p.enhance, 0) * 10, rel: n(p.release, 0.2) * 1000, out: n(p.masterLevel, 0) })],
  bossCE5: p => [f('choruspedal', { rate: n(p.speed, 1), depth: n(p.depth, 5), level: n(p.wet, 5), low: n(p.low, 5), high: n(p.high, 5) })],
  dimensionD: p => [f('dimension', { mode: n(p.preset, 1) - 1 })],
  bossVB2: p => [f('vibrato', { rate: n(p.speed, 5), depth: n(p.amount, 25) })],
  phaser: p => [f('sweepphaser', { rate: n(p.rate, 0.5), phase: n(p.phase, 0), lo: n(p.minFrequency, 400), hi: n(p.maxFrequency, 5000), fb: pc(p.feedback, 30) })],
  ehSmallStone: p => [f('sweepphaser', { rate: n(p.speed, 1), phase: 0, lo: 180, hi: 3200, fb: p.resonance === 'high' ? 62 : 18, mix: 50 })],
  tubeScreamer: p => [f('screamer', { drive: n(p.drive, 5), tone: n(p.tone, 5), level: n(p.level, 5) })],
  tubeScreamer2: p => [f('blues', { drive: n(p.drive, 5), mid: n(p.mid, 5), level: n(p.level, 5) })],
  bossBD2: p => [f('blues', { drive: n(p.drive, 5), mid: n(p.mid ?? p.tone, 5), level: n(p.level, 5) })],
  tapeSimulator: p => [f('tape', { drive: n(p.drive, 2), bias: n(p.bias, 60), speed: n(p.speed, 15), wow: n(p.wow, 0), level: n(p.level, 0) })],
  enhancer: p => [f('enhancer', { mode: p.mode === 'warm' ? 0 : 1, mix: pc(p.dryWetMix, 30) })],
  exciter: p => [f('exciter', { tune: n(p.tune, 4000), harm: n(p.harmonics, 40), thr: n(p.threshold, -8), mix: n(p.mix, -14) })],
  stereoSpreader: p => [f('spreader', { lower: pc(p.lowerIntensity, 0), upper: pc(p.upperIntensity, 50), freq: n(p.upperFrequency, 500) })],
  antiSqueal: p => [f('squeal', { amount: pc(p.amount, 30) })],
  autoFilter: (p, b) => [f('envfilter', { type: /hp|high/i.test(p.filterType) ? 1 : /bp|band/i.test(p.filterType) ? 2 : 0, freq: n(p.frequency, 2000), q: n(p.resonance, 1), sens: n(p.sensitivity, 0) * 10, rate: p.lfoRateUnitSelection === 'syncLfoRate' && NOTE[p.syncLfoRate] ? b / 60 / NOTE[p.syncLfoRate][1] : n(p.lfoRate, 1), depth: n(p.lfoDepth, 0) * 100, drive: ((n(p.drive, 1) - 1) / 9) * 100, mix: 100 })],
  autoWah: p => [f('wah', { type: /lp/i.test(p.mode) ? 0 : /hp/i.test(p.mode) ? 1 : 2, freq: 200 * 20 ** (n(p.filter, 30) / 100), sens: n(p.sensitivity, 50), depth: n(p.depth, 0), rate: n(p.speed, 4), rel: n(p.release, 0.2) * 1000, dir: /neg|down/i.test(p.polarity) ? 1 : 0, out: n(p.outLevel, 0) })],
  reverser: p => [f('reverse', { div: { sixteenthNote: 1, eighthNoteTriplet: 2, eighthNote: 2, quarterNote: 3, halfNote: 4, wholeNote: 5 }[String(p.intervalTimeBeats)] ?? 3, pat: 0, mix: n(p.dryWetMix, 0.3) * 100 })],
  gain: p => [f('gain', { gain: n(p.gain, 0) })],
  autoPan: (p, b) => { const k = { halfNote: 5, wholeNote: 6, quarterNote: 1, eighthNote: 2, eighthNoteTriplet: 3, sixteenthNote: 4 }[String(p.rateBeats)], sync = p.rateUnitSelection === 'rateBeats'; return [f('tremolo', { mode: 1, sync: sync && k ? k : 0, rate: sync && NOTE[p.rateBeats] ? b / 60 / NOTE[p.rateBeats][1] : n(p.rateHz, 1), depth: n(p.spread, 0.5) * 100, shape: 0 })]; },
  tremolo: p => [f('tremolo', { mode: n(p.spread, 0) > 90 ? 1 : 0, sync: 0, rate: n(p.rate, 4), depth: n(p.depth, 0.5) * 100, shape: 0 })],
  pitchShifter: p => [f('pitch', { semi: Math.trunc(n(p.shift, 0)), cents: (n(p.shift, 0) % 1) * 100, keep: 0, poly: p.inputType === 'percussion' ? 1 : 0, mix: n(p.mix, 1) * 100 })],
  lofi: p => [f('crush', { bits: n(p.bitDepth, 12), rate: 48000 / Math.max(1, n(p.downsample, 4)), mix: n(p.dryWetMix, 0.5) * 100 })],
};
Object.assign(near, { ddelayPlus2: near.ddelayPlus, beatSyncDelay2: near.beatSyncDelay, gain2: near.gain });
const od = (d: number, tone: number): FxInst => f('overdrive', { drive: d, tone, out: 0, mix: 80 });
const model = (v: any) => { const s = String(v ?? '').toLowerCase(); return /bass(?!man)|svt|ampeg/.test(s) ? 6 : /mesa|rect|5150|diezel|engl|high/.test(s) ? 5 : /800|lead|soldano/.test(s) ? 4 : /marsh|jcm|jtm|plexi|brit|orange/.test(s) ? 3 : /vox|ac30|ac15|chime/.test(s) ? 2 : /tweed|bassman|deluxe|champ/.test(s) ? 1 : /clean|twin|jazz|jc120|fender/.test(s) ? 0 : 3; };
const box = (v: any) => { const s = String(v ?? '').toLowerCase(); return /bass|8x10|810/.test(s) ? 5 : /tweed/.test(s) ? 4 : /mesa|recto|modern/.test(s) ? 3 : /twin|2x12|212/.test(s) ? 1 : /1x12|112/.test(s) ? 0 : 2; };
const rough: Record<string, M> = {
  overdrive: p => [od(n(p.amount, 2) * 8, n(p.tone, 6000))],
  genericAmp: p => [f('amp', { model: model(p.staticModel), drive: n(p.drive, 5), bass: n(p.bass, 5), mid: n(p.mid, 5), treble: n(p.treble, 5), pres: n(p.presence, 5), vol: n(p.volume, 5) })],
  guitarAmp: p => [f('amp', { model: /mesa/i.test(p.irType) ? 5 : 1, drive: n(p.drive, 5), bass: n(p.bass, 5), mid: n(p.mid, 5), treble: n(p.treble, 5), pres: n(p.presence, 5), vol: n(p.master ?? p.volume, 5) }), f('cab', { cab: box(p.irType) })],
  guitarCab: p => [f('cab', { cab: box(p.cabModel ?? p.irType), mic: /121|ribbon|royer|r-?160/i.test(p.micModel) ? 2 : /condens|414|u87|u67|km|c12/i.test(p.micModel) ? 1 : 0, pos: /off/i.test(p.micPosition) ? 1 : 0 })],
  chorus: p => [f('chorus', { rate: n(p.rate, 0.5), depth: n(p.depth, 0.5) * 50, width: 100, mix: n(p.mix ?? p.dryWetMix, 0.4) * 100 })],
};
Object.assign(rough, { cabinet: rough.guitarCab });
/** Effects never seen while this was written still get the right kind of effect, from what their name says and any controls that look familiar. */
const mixOf = (p: V, d: number) => { const m = n(p.dryWetMix ?? p.mix ?? p.wet, d); return m <= 1 ? m * 100 : m <= 10 ? m * 5 : m; };
const KNOB = ['bright', 'echo', 'punch', 'room', 'toast', 'bass', 'level', 'dirt'];
/** The first of several possible names a control might have. */
const any = (p: V, ...k: string[]) => { for (const q of k) { const z = Object.keys(p).find(x => x.toLowerCase().includes(q)); if (z) return p[z]; } return undefined; };
const guess: [RegExp, M][] = [
  [/one.?knob/i, () => []], [/shimmer/i, p => [f('shimmer', { mix: pc(any(p, 'mix', 'wet'), 40), mod: pc(any(p, 'mod'), 50), tail: pc(any(p, 'tail', 'decay'), 60), diff: pc(any(p, 'diff'), 80) })]],
  [/shaper|transient/i, p => [f('shaper', { trans: pc(any(p, 'transient', 'attack'), 0), sus: pc(any(p, 'sustain'), 0) })]], [/doub|adt/i, p => near.vocalDoubler(p, 0)],
  [/gater|slicer/i, p => { const t = String(any(p, 'time', 'rate') ?? '').toLowerCase(), i = /thirtysecond|1\/32/.test(t) ? 0 : /sixteenth.*trip|1\/16t/.test(t) ? 1 : /sixteenth|1\/16/.test(t) ? 2 : /eighth.*trip|1\/8t/.test(t) ? 3 : /eighth|1\/8/.test(t) ? 4 : /quarter|1\/4/.test(t) ? 5 : 2; return [f('gater', { div: i, depth: pc(any(p, 'depth', 'amount'), 90) })]; }],
  [/limiter/i, () => [f('limiter', { gain: 0, ceil: -1 })]], [/gate/i, p => near.expGate(p, 0)], [/de-?ess/i, p => near.deEsser(p, 0)], [/verb|room$|hall|plate/i, p => [f('reverb', { type: room(p.irType), mix: Math.min(40, mixOf(p, 0.2)) })]], [/delay|echo/i, (p, b) => near.beatSyncDelay({ ...p, delayUnitSelection: p.syncDelay ? '' : 'delayTime', delayTime: n(p.delayTime ?? p.time, 0.35), dryWetMix: Math.min(40, mixOf(p, 0.2)) / 100 }, b)],
  [/flang|bossBF/i, p => [f('flanger', { rate: n(p.rate ?? p.speed, 0.3) })]], [/phas/i, p => near.phaser(p, 0)], [/chorus|bossCE/i, p => [f('chorus', { rate: n(p.rate ?? p.speed, 0.6) })]], [/trem/i, p => [f('tremolo', { rate: n(p.rate ?? p.speed, 4) })]], [/comp/i, p => [f('comp', { thr: Math.min(0, n(p.threshold, -22)), ratio: n(p.ratio, 4), gain: 0 })]], [/fuzz|muff/i, () => [f('dist', { type: 1 })]], [/dist|metal|rat$|bossDS/i, p => [f('dist', { drive: n(p.drive ?? p.dist, 5) * 9 })]], [/screamer/i, p => near.tubeScreamer(p, 0)], [/drive|boost/i, p => [od(n(p.drive ?? p.amount, 4) * 7, 6000)]], [/amp/i, p => rough.genericAmp(p, 0)], [/cab/i, p => rough.guitarCab(p, 0)], [/crush|lofi|bit/i, p => near.lofi(p, 0)], [/tape|satur/i, p => near.tapeSimulator(p, 0)], [/pitch|octave/i, p => (p.shift === undefined ? [] : near.pitchShifter(p, 0))], [/widen|spread|stereo/i, p => near.stereoSpreader(p, 0)], [/wah/i, p => near.autoWah(p, 0)], [/pan/i, (p, b) => near.autoPan(p, b)], [/telephone|megaphone/i, () => [f('phone', {})]], [/radio/i, () => [f('radio', {})]], [/vibrato/i, p => near.bossVB2(p, 0)],
];
/** Every One Knob effect has a name for its style and a single amount. */
const oneKnob = (slug: string, p: V): FxInst[] | null => { const i = /one.?knob/i.test(slug) ? KNOB.findIndex(k => slug.toLowerCase().includes(k)) : -1; return i < 0 ? null : [f('oneknob', { style: i, amount: pc(p.intensity ?? any(p, 'amount', 'knob', 'mix'), 40) })]; };
/** Raise when the conversion gets better, so presets imported before can be offered the new version. */
export const CONVERTER = 2;
export function convert(effects: BlEffect[], bpm = 120): Converted {
  const o: Converted = { fx: [], near: [], rough: [], missed: [] };
  for (const e of effects) { const p = e.params ?? {}, ok1 = oneKnob(e.slug, p), own = <T,>(t: Record<string, T>) => (Object.hasOwn(t, e.slug) ? t[e.slug] : undefined), a = ok1 ? () => ok1 : own(near), b = a ? undefined : own(rough) ?? guess.find(g => g[0].test(e.slug))?.[1], l = (a ?? b)?.(p, bpm) ?? []; if (!l.length) { o.missed.push(label(e.slug)); continue; } for (const x of l) o.fx.push(e.bypass ? { ...x, on: false } : x); (a ? o.near : o.rough).push(label(e.slug)); }
  return o;
}
