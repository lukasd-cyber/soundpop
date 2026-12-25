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
const N: Record<string, string> = { expGate: 'Noise gate', bossGE7: 'Graphic EQ', threeBandEq: '3-band EQ', simpleStudioReverb: 'Studio Reverb', deEsser: 'De-esser', compressor: 'Compressor', backCompr: 'Bus Compressor', la2aCompr: 'Opto Compressor', compr1176: 'FET Compressor', rossCompr: 'Pedal Compressor', ddelay: 'Digital Delay', ddelayPlus: 'Digital Delay Plus', ddelayPlus2: 'Digital Delay Plus', beatSyncDelay2: 'Beat Sync Delay', pingpongDelay: 'Ping Pong Delay', reverbHybrid: 'Hybrid Reverb', univerb: 'Univerb', springReverb2: 'Spring Reverb', oneKnobRoom: 'Room', dimensionD: 'Dimension Chorus', bossCE5: 'Chorus Pedal', bossVB2: 'Vibrato', ehSmallStone: 'Phaser Pedal', antiSqueal: 'Anti-squeal', tubeScreamer: 'Tube Overdrive', tubeScreamer2: 'Tube Overdrive', bossBD2: 'Blues Overdrive', genericAmp: 'Guitar amp', guitarAmp: 'Guitar amp', guitarCab: 'Speaker cabinet', cabinet: 'Speaker cabinet', multibandComp2: 'Multiband Compressor', cleanLimiter: 'Limiter', masteringLimiter: 'Limiter', tapeSimulator: 'Tape', visualEq: 'Visual EQ', stereoSpreader: 'Stereo Spreader', autoPan: 'Auto-pan', lofi: 'Lo-fi', gain2: 'Gain' };
/** "autoPitchThing2" becomes "Auto pitch thing". */
export const label = (slug: string) => N[slug] ?? (s => s[0].toUpperCase() + s.slice(1).toLowerCase())(slug.replace(/\d+$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim() || slug);
const n = (x: any, d: number) => { const v = typeof x === 'string' && x.trim() ? Number(x) : x; return typeof v === 'number' && Number.isFinite(v) ? v : d; };
/** An effect with every value kept inside what its control allows. */
function f(type: string, p: R): FxInst { const d = FXMAP.get(type)!; return mkFx(type, Object.fromEntries(Object.entries(p).map(([k, v]) => { const q = d.params.find(x => x.k === k); if (!q) throw new Error(`${type} has no ${k}`); const c = Math.min(q.max, Math.max(q.min, Number.isFinite(v) ? v : q.d)); return [k, q.opts ? Math.round(c) : Math.round(c * 1000) / 1000]; }))); }
const NOTE: Record<string, [number, number]> = { wholeNote: [12, 4], halfNoteDotted: [13, 3], dottedHalfNote: [13, 3], halfNote: [8, 2], halfNoteTriplet: [9, 4 / 3], quarterNoteDotted: [7, 1.5], dottedQuarterNote: [7, 1.5], quarterNote: [6, 1], quarterNoteTriplet: [10, 2 / 3], eighthNoteDotted: [5, 0.75], dottedEighthNote: [5, 0.75], eighthNote: [3, 0.5], eighthNoteTriplet: [4, 1 / 3], sixteenthNoteDotted: [2, 0.375], dottedSixteenthNote: [2, 0.375], sixteenthNote: [1, 0.25], sixteenthNoteTriplet: [11, 1 / 6], thirtySecondNote: [0, 0.125] };
const FREE = 9;
/** Delay time from a note name when the effect follows the tempo, otherwise from seconds. */
function time(sync: boolean, note: any, sec: any, bpm: number): R { const t = sync ? NOTE[note] : undefined; return t && t[0] !== FREE ? { div: t[0] } : { div: FREE, time: t ? (t[1] * 60000) / bpm : n(sec, 0.35) * 1000 }; }
const off = { o0: 0, o1: 0, o2: 0, o3: 0, o4: 0, o5: 0 }, tenths = (x: any, d = 5) => (n(x, d) - 5) * 2.4;
const PLATE = 3, SPRING = 7, room = (ir: any) => { const s = String(ir ?? '').toLowerCase(); return /plate/.test(s) ? PLATE : /spring/.test(s) ? SPRING : /cathedral|church/.test(s) ? 5 : /hall|institute|theat/.test(s) ? 4 : /chamber|stair/.test(s) ? 2 : /booth|studio|class/.test(s) ? 1 : 0; };
type M = (p: V, bpm: number) => FxInst[];
const near: Record<string, M> = {
  expGate: p => [f('gate', { thr: n(p.threshold, -40), att: n(p.attack, 0.005) * 1000, rel: n(p.release, 0.2) * 1000, hold: 40, range: -40 })],
  // BandLab's compressor turns itself up the way the browser's own does, and presets put high gate thresholds after it that rely on that
  compressor: p => [f('comp', { thr: n(p.threshold, -24), ratio: n(p.ratio, 4), att: n(p.attack, 0.005) * 1000, rel: n(p.release, 0.1) * 1000, knee: n(p.knee, 6), gain: -0.6 * n(p.threshold, -24) * (1 - 1 / Math.max(1, n(p.ratio, 4))), sc: 20 })],
  deEsser: p => [f('deess', { thr: n(p.threshold, -20), freq: n(p.frequency, 7000), range: 12 })],
  bossGE7: p => [f('geq', { g100: n(p.gainAt100Hz, 0), g200: n(p.gainAt200Hz, 0), g400: n(p.gainAt400Hz, 0), g800: n(p.gainAt800Hz, 0), g1600: n(p.gainAt1600Hz, 0), g3200: n(p.gainAt3200Hz, 0), g6400: n(p.gainAt6400Hz, 0), out: n(p.level, 0) })],
  threeBandEq: p => [f('eq3', { low: n(p.lowGain, 0), mid: n(p.midGain, 0), high: n(p.highGain, 0), freq: n(p.midFreq, 1000) })],
  ddelay: p => { const d = n(p.dry, 100), w = n(p.wet, 20); return [f('delay', { mode: 0, div: FREE, time: n(p.time, 0.3) * 1000, fb: Math.min(85, n(p.regen, 20)), tone: n(p.lpf, 5000), low: n(p.hpf, 200), mix: (100 * w) / Math.max(1, d + w) })]; },
  ddelayPlus: (p, b) => { const d = n(p.dry, 1), w = n(p.wet, 0.2); return [f('delay', { mode: 0, ...time(p.delayUnitSelection === 'delayTimeBeats', p.delayTimeBeats, p.delayTimeMsec, b), fb: Math.min(85, n(p.feedback, 0.2) * 100), tone: n(p.lpf, 5000), low: n(p.hpf, 200), mix: (100 * w) / Math.max(0.01, d + w) })]; },
  beatSyncDelay: (p, b) => [f('delay', { mode: 0, ...time(p.delayUnitSelection !== 'delayTime', p.syncDelay, p.delayTime, b), fb: Math.min(85, n(p.feedback, 0.2) * 100), tone: n(p.cutoff, 5000), low: 20, mix: n(p.dryWetMix, 0.2) * 100 })],
  delay: (p, b) => near.beatSyncDelay({ ...p, delayUnitSelection: 'delayTime' }, b),
  pingpongDelay: (p, b) => [f('delay', { mode: 2, ...time(p.delayUnitSelection !== 'delayTimeSec', p.delayTimeBeats, p.delayTimeSec, b), fb: Math.min(85, n(p.feedback, 0.2) * 100), tone: n(p.cutoff, 5000), low: 20, mix: n(p.dryWetMix, 0.2) * 100 })],
  filter: p => { const t = String(p.filterType ?? 'peaking'), hz = n(p.frequency, 1000), g = n(p.gain, 0), q = n(p.q, 1); return /low-?pass|lpf/i.test(t) ? [f('lp', { freq: hz, q: Math.max(0.1, q), slope: 0 })] : /high-?pass|hpf/i.test(t) ? [f('hp', { freq: hz, q: Math.max(0.1, q), slope: 0 })] : /band-?pass/i.test(t) ? [f('autofilter', { type: 2, freq: hz, q, depth: 0, mix: 100 })] : [f('eq', { ...off, ...(/low-?shelf/i.test(t) ? { o1: 1, f1: hz, g1: g } : /high-?shelf/i.test(t) ? { o5: 1, f5: hz, g5: g } : { o3: 1, f3: hz, g3: g, q3: q }) })]; },
  visualEq: p => { const out: FxInst[] = []; let cur: R | null = null; const put = (k: number, x: R) => { if (!cur || cur['o' + k]) { if (cur) out.push(f('eq', cur)); cur = { ...off }; } cur['o' + k] = 1; for (const [a, v] of Object.entries(x)) cur[a + k] = v; }; let pk = 0; for (let i = 0; i < 12; i++) { const t = p[`filter${i}Type`]; if (!t || String(p[`filter${i}Active`]) !== 'true') continue; const x = { f: n(p[`filter${i}Freq`], 1000), g: n(p[`filter${i}Gain`], 0) }, bw = Math.max(0.05, n(p[`filter${i}Bandwidth`], 1)), q = 1 / (2 * Math.sinh((Math.LN2 / 2) * bw)); /high-?pass|low-?cut/i.test(t) ? put(0, { f: x.f, q: 0.7 }) : /low-?shelf/i.test(t) ? put(1, x) : /high-?shelf/i.test(t) ? put(5, x) : /peak|bell/i.test(t) ? put(2 + (pk++ % 3), { ...x, q }) : /low-?pass|high-?cut/i.test(t) && out.push(f('lp', { freq: x.f })); } if (cur) out.push(f('eq', cur)); return out; },
  gain: p => [f('gain', { gain: n(p.gain, 0) })],
  autoPan: (p, b) => { const k = { halfNote: 5, wholeNote: 6, quarterNote: 1, eighthNote: 2, eighthNoteTriplet: 3, sixteenthNote: 4 }[String(p.rateBeats)], sync = p.rateUnitSelection === 'rateBeats'; return [f('tremolo', { mode: 1, sync: sync && k ? k : 0, rate: sync && NOTE[p.rateBeats] ? b / 60 / NOTE[p.rateBeats][1] : n(p.rateHz, 1), depth: n(p.spread, 0.5) * 100, shape: 0 })]; },
  tremolo: p => [f('tremolo', { mode: n(p.spread, 0) > 90 ? 1 : 0, sync: 0, rate: n(p.rate, 4), depth: n(p.depth, 0.5) * 100, shape: 0 })],
  pitchShifter: p => [f('pitch', { semi: Math.trunc(n(p.shift, 0)), cents: (n(p.shift, 0) % 1) * 100, keep: 0, poly: p.inputType === 'percussion' ? 1 : 0, mix: n(p.mix, 1) * 100 })],
  lofi: p => [f('crush', { bits: n(p.bitDepth, 12), rate: 48000 / Math.max(1, n(p.downsample, 4)), mix: n(p.dryWetMix, 0.5) * 100 })],
};
Object.assign(near, { ddelayPlus2: near.ddelayPlus, beatSyncDelay2: near.beatSyncDelay, gain2: near.gain });
const od = (d: number, tone: number): FxInst => f('overdrive', { drive: d, tone, out: 0, mix: 80 });
const rough: Record<string, M> = {
  simpleStudioReverb: p => [f('reverb', { type: 1, decay: 0.3 + n(p.size, 3) * 0.3, pre: 12, damp: 1500 * 10 ** (n(p.color, 5) / 10), low: 180, mix: n(p.mix, 2) * 5 })],
  reverbHybrid: p => [f('reverb', { type: room(p.irType), decay: 0.4 + n(p.roomSize, 3) * 0.28, pre: 18, damp: n(p.dampening, 7000), low: 180, mix: n(p.dryWetMix, 0.3) * 75 })],
  univerb: p => [f('reverb', { type: room(p.irType), decay: /booth/i.test(p.irType) ? 0.35 : /class/i.test(p.irType) ? 0.8 : 1.8, pre: 10, damp: 7000, low: 150, mix: n(p.dryWetMix, 0.3) * 75 })],
  springReverb2: p => [f('reverb', { type: SPRING, decay: p.mode === 'long' ? 3 : p.mode === 'short' ? 1 : 1.9, mix: n(p.intensity, 40) * 0.6 })],
  oneKnobRoom: p => [f('reverb', { type: 0, decay: 0.3 + n(p.intensity, 40) / 100, mix: n(p.intensity, 40) * 0.35 })],
  // these three have knobs that are not in dB below full scale, so their thresholds are moved to match
  backCompr: p => [f('comp', { thr: n(p.threshold, 10) - 20, ratio: n(p.ratio, 4), att: n(p.attack, 0.01) * 1000, rel: n(p.release, 0.3) * 1000, knee: 4, gain: n(p.makeupGain, 0), sc: 20 })],
  la2aCompr: p => [f('comp', { thr: -n(p.threshold, 20), ratio: p.mode === 'limit' ? 10 : 3, att: 10, rel: 300, knee: 12, gain: n(p.makeupGain, 0), sc: 20 })],
  compr1176: p => { const a = Math.min(7, Math.max(1, n(p.attack, 4))), r = Math.min(7, Math.max(1, n(p.release, 4))); return [f('comp', { thr: -16 - n(p.gain, 6), ratio: n(p.ratio, 4), att: 0.8 * (0.02 / 0.8) ** ((a - 1) / 6), rel: 1100 * (50 / 1100) ** ((r - 1) / 6), knee: 2, gain: Math.max(0, n(p.gain, 6) + n(p.makeup, 0)), sc: 20 })]; },
  rossCompr: p => [f('comp', { thr: -10 - n(p.sustain, 20), ratio: 6, att: 5, rel: 200, knee: 6, gain: 6, sc: 20 })],
  compander: p => [f('gate', { thr: n(p.expThreshold, -50), att: 3, rel: 200, hold: 40, range: p.mode === 'compressedGater' ? -60 : -24 }), f('comp', { thr: Math.min(0, n(p.comprThreshold, -18)), ratio: 4, att: 5, rel: 120, knee: 6, gain: n(p.makeupGain, 0), sc: 20 }), ...(p.mode === 'brokenSpeaker' ? [f('dist', { type: 0, drive: 40, tone: 4000, mix: 60 })] : [])],
  multibandComp2: p => { const t = [0, 1, 2, 3].map(i => n(p[`band${i}_threshold`], 0)), g = [0, 1, 2, 3].map(i => n(p[`band${i}_makeupGain`], 0)); return [f('comp', { thr: t.reduce((a, b) => a + b) / 4, ratio: n(p.band1_ratio, 4), att: n(p.band1_attack, 20), rel: n(p.band1_release, 60), knee: 6, gain: Math.max(0, n(p.main_outputGain, 0) + g.reduce((a, b) => a + b) / 4), sc: 100, mix: 60 })]; },
  cleanLimiter: p => [f('limiter', { gain: Math.max(0, n(p.input, 0)), ceil: n(p.threshold, -1), rel: p.release === 'slow' ? 200 : 80 })],
  masteringLimiter: p => [f('limiter', { gain: Math.max(0, n(p.gain, 0)), ceil: Math.min(0, n(p.masterLevel, 0)) - 0.5, rel: n(p.release, 0.1) * 1000 })],
  bossCE5: p => [f('chorus', { rate: n(p.speed, 1), depth: n(p.depth, 5) * 6, width: 100, mix: n(p.wet, 5) * 5 })],
  dimensionD: p => { const k = Math.min(4, Math.max(1, n(p.preset, 1))); return [f('chorus', { rate: k < 3 ? 0.25 : 0.5, depth: 12 + k * 6, width: 100, mix: 22 + k * 5 })]; },
  chorus: p => [f('chorus', { rate: n(p.rate, 0.5), depth: n(p.depth, 0.5) * 50, width: 100, mix: n(p.mix ?? p.dryWetMix, 0.4) * 100 })],
  bossVB2: p => [f('chorus', { rate: n(p.speed, 4), depth: n(p.amount, 20) * 0.6, width: 0, mix: 100 })],
  phaser: p => [f('phaser', { rate: n(p.rate, 0.5), mix: 50 })], ehSmallStone: p => [f('phaser', { rate: n(p.speed, 1), fb: p.resonance === 'high' ? 60 : 25, mix: 50 })],
  overdrive: p => [od(n(p.amount, 2) * 8, n(p.tone, 6000))],
  tubeScreamer: p => [od(n(p.drive, 5) * 7, 1500 + n(p.tone, 5) * 800)], bossBD2: p => [od(n(p.drive, 5) * 7, 2000 + n(p.tone ?? p.mid, 5) * 700)],
  genericAmp: p => [od(n(p.drive, 5) * 8, 6500), f('tone', { bass: tenths(p.bass), mid: tenths(p.mid), treble: tenths(p.treble) })],
  guitarCab: () => [f('hp', { freq: 85, slope: 0 }), f('lp', { freq: 4800, slope: 1 })],
  tapeSimulator: p => [f('sat', { type: 1, drive: n(p.drive, 1) * 12, mix: 80, out: 0 })],
  enhancer: p => [f('enhance', { presence: n(p.dryWetMix, 0.3) * 60, air: n(p.dryWetMix, 0.3) * (p.mode === 'warm' ? 40 : 90), body: p.mode === 'warm' ? n(p.dryWetMix, 0.3) * 80 : 10 })],
  exciter: p => [f('enhance', { presence: 10, air: Math.max(10, n(p.harmonics, 30)), body: 0 })],
  stereoSpreader: p => [f('widener', { width: 100 + 50 * n(p.upperIntensity, 0.5), spread: 30 * n(p.upperIntensity, 0.5) })],
  antiSqueal: p => [f('deess', { thr: -30, freq: 3200, range: n(p.amount, 0.3) * 16 })],
  autoFilter: (p, b) => [f('autofilter', { type: /hp/i.test(p.filterType) ? 1 : /bp/i.test(p.filterType) ? 2 : 0, freq: n(p.frequency, 2000), q: Math.max(0.7, n(p.resonance, 1)), rate: p.lfoRateUnitSelection === 'syncLfoRate' && NOTE[p.syncLfoRate] ? b / 60 / NOTE[p.syncLfoRate][1] : n(p.lfoRate, 1), depth: n(p.lfoDepth, 0) * 100, mix: 100 }), ...(n(p.drive, 1) > 1.5 ? [od(n(p.drive, 1) * 6, 9000)] : [])],
  autoWah: p => [f('autofilter', { type: /lp/i.test(p.mode) ? 0 : 2, freq: 700, q: 3.5, rate: n(p.speed, 2), depth: n(p.depth, 20) * 2, mix: 70 })],
  reverser: p => [f('reverse', { div: { sixteenthNote: 1, eighthNoteTriplet: 2, eighthNote: 2, quarterNote: 3, halfNote: 4, wholeNote: 5 }[String(p.intervalTimeBeats)] ?? 3, pat: 0, mix: n(p.dryWetMix, 0.3) * 100 })],
};
Object.assign(rough, { tubeScreamer2: rough.tubeScreamer, guitarAmp: rough.genericAmp, cabinet: rough.guitarCab });
/** Effects never seen while this was written still get the right kind of effect, from what their name says and any controls that look familiar. */
const mixOf = (p: V, d: number) => { const m = n(p.dryWetMix ?? p.mix ?? p.wet, d); return m <= 1 ? m * 100 : m <= 10 ? m * 5 : m; };
const guess: [RegExp, M][] = [
  [/limiter/i, () => [f('limiter', { gain: 0, ceil: -1 })]], [/gate/i, p => near.expGate(p, 0)], [/de-?ess/i, p => near.deEsser(p, 0)], [/verb|room$|hall|plate/i, p => [f('reverb', { type: room(p.irType), mix: Math.min(40, mixOf(p, 0.2)) })]], [/delay|echo/i, (p, b) => near.beatSyncDelay({ ...p, delayUnitSelection: p.syncDelay ? '' : 'delayTime', delayTime: n(p.delayTime ?? p.time, 0.35), dryWetMix: Math.min(40, mixOf(p, 0.2)) / 100 }, b)],
  [/flang|bossBF/i, p => [f('flanger', { rate: n(p.rate ?? p.speed, 0.3) })]], [/phas/i, p => rough.phaser(p, 0)], [/chorus|bossCE/i, p => [f('chorus', { rate: n(p.rate ?? p.speed, 0.6) })]], [/trem/i, p => [f('tremolo', { rate: n(p.rate ?? p.speed, 4) })]], [/comp/i, p => [f('comp', { thr: Math.min(0, n(p.threshold, -22)), ratio: n(p.ratio, 4), gain: 0 })]], [/fuzz|muff/i, () => [f('dist', { type: 1 })]], [/dist|metal|rat$|bossDS/i, p => [f('dist', { drive: n(p.drive ?? p.dist, 5) * 9 })]], [/drive|screamer|boost/i, p => [od(n(p.drive ?? p.amount, 4) * 7, 6000)]], [/amp/i, p => rough.genericAmp(p, 0)], [/cab/i, p => rough.guitarCab(p, 0)], [/crush|lofi|bit/i, p => near.lofi(p, 0)], [/tape|satur/i, p => rough.tapeSimulator(p, 0)], [/pitch|octave/i, p => (p.shift === undefined ? [] : near.pitchShifter(p, 0))], [/widen|spread|stereo/i, p => rough.stereoSpreader(p, 0)], [/wah/i, p => rough.autoWah(p, 0)], [/pan/i, (p, b) => near.autoPan(p, b)], [/telephone|megaphone/i, () => [f('phone', {})]], [/radio/i, () => [f('radio', {})]], [/vibrato/i, p => rough.bossVB2(p, 0)],
];
export function convert(effects: BlEffect[], bpm = 120): Converted {
  const o: Converted = { fx: [], near: [], rough: [], missed: [] };
  for (const e of effects) { const p = e.params ?? {}, own = <T,>(t: Record<string, T>) => (Object.hasOwn(t, e.slug) ? t[e.slug] : undefined), a = own(near), b = a ? undefined : own(rough) ?? guess.find(g => g[0].test(e.slug))?.[1], l = (a ?? b)?.(p, bpm) ?? []; if (!l.length) { o.missed.push(label(e.slug)); continue; } for (const x of l) o.fx.push(e.bypass ? { ...x, on: false } : x); (a ? o.near : o.rough).push(label(e.slug)); }
  return o;
}
