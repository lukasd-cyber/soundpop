/** Building blocks shared by every effect: control descriptions, native node helpers, worklet nodes, rooms and note lengths. */
import { Biquad, kernelLatency } from '../dsp/kernels.ts';
export interface Param { k: string; n: string; min: number; max: number; d: number; u?: string; log?: boolean; step?: number; opts?: string[] }
export interface FxNode { in: AudioNode; out: AudioNode; latency: number; set(p: Record<string, number>, now?: boolean): void; transport?(t: any): void; kill(): void; onMeter?: (m: number[]) => void }
export interface Env { bpm: number; transport?: any; /** effects that can report levels, and whether anyone is looking */ ports?: MessagePort[]; watch?: boolean; /** the singer is listening to themselves through this, so nothing may wait */ live?: boolean }
export interface FxDef { id: string; name: string; cat: string; desc: string; params: Param[]; build(c: BaseAudioContext, p: Record<string, number>, e: Env): FxNode; rebuild?: string[]; /** seconds it rings on */ tail?: (p: Record<string, number>) => number; /** built around the tempo */ tempo?: boolean }
export const p = (k: string, n: string, min: number, max: number, d: number, u = '', x: Partial<Param> = {}): Param => ({ k, n, min, max, d, u, ...x });
export const hz = (k: string, n: string, min: number, max: number, d: number) => p(k, n, min, max, d, 'Hz', { log: true });
export const pct = (k: string, n: string, d: number) => p(k, n, 0, 100, d, '%'), db = (k: string, n: string, a: number, b: number, d: number) => p(k, n, a, b, d, 'dB', { step: 0.1 }), ms = (k: string, n: string, a: number, b: number, d: number) => p(k, n, a, b, d, 'ms');
export const pick = (k: string, n: string, opts: string[], d = 0): Param => ({ k, n, min: 0, max: opts.length - 1, d, step: 1, opts });
export const lin = (d: number) => 10 ** (d / 20);
export const at = (a: AudioParam, v: number, c: BaseAudioContext, now?: boolean) => { if (now) a.setValueAtTime(v, 0); else a.setTargetAtTime(v, c.currentTime, 0.015); };
export const G = (c: BaseAudioContext, v = 1) => { const g = c.createGain(); g.gain.value = v; return g; };
export const F = (c: BaseAudioContext, t: BiquadFilterType, f: number, q = 0.707, g = 0) => { const b = c.createBiquadFilter(); b.type = t; b.frequency.value = f; b.Q.value = q; b.gain.value = g; return b; };
export const link = (...n: AudioNode[]) => { for (let i = 0; i < n.length - 1; i++) n[i].connect(n[i + 1]); };
export function kernelNode(c: BaseAudioContext, kind: string, params: any, e: Env, tail = 0.5): FxNode {
  const n = new AudioWorkletNode(c, 'sp-fx', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { kind, params: e.live ? { ...params, live: true } : params, transport: e.transport, tail: tail + 0.2, watch: !!e.watch } }); e.ports?.push(n.port);
  const o: FxNode = { in: n, out: n, latency: kernelLatency(kind, c.sampleRate, e.live ? { ...params, live: true } : params) / c.sampleRate, set: q => n.port.postMessage({ set: q }), transport: t => n.port.postMessage({ transport: t }), kill: () => { n.port.postMessage({ kill: 1 }); n.port.onmessage = null; n.disconnect(); } };
  n.port.onmessage = m => { if (m.data) o.onMeter?.(m.data); }; return o;
}
export const kern = (kind: string, tail?: number) => (c: BaseAudioContext, q: any, e: Env) => kernelNode(c, kind, q, e, tail);
/** Dry/wet wrapper around a native chain. */
export function wet(c: BaseAudioContext, q: Record<string, number>, make: (i: GainNode, o: GainNode) => { set(q: Record<string, number>, now?: boolean): void; stop?: AudioScheduledSourceNode[] }, parallel = false): FxNode {
  const i = G(c), o = G(c), d = G(c), w = G(c); i.connect(d).connect(o); w.connect(o); const m = make(i, w); m.stop?.forEach(s => s.start(0));
  const set = (q: Record<string, number>, now?: boolean) => { const x = (q.mix ?? 100) / 100; at(w.gain, parallel ? Math.sin((x * Math.PI) / 2) : x, c, now); at(d.gain, parallel ? Math.cos((x * Math.PI) / 2) : 1 - x, c, now); m.set(q, now); }; set(q, true);
  return { in: i, out: o, latency: 0, set, kill: () => { m.stop?.forEach(s => { try { s.stop(); } catch { /* not started */ } }); i.disconnect(); o.disconnect(); w.disconnect(); d.disconnect(); } };
}
/** Series chain without a dry path. */
export function serial(c: BaseAudioContext, q: Record<string, number>, nodes: AudioNode[], set: (q: Record<string, number>, now?: boolean) => void): FxNode { link(...nodes); set(q, true); return { in: nodes[0], out: nodes[nodes.length - 1], latency: 0, set, kill: () => nodes.forEach(n => n.disconnect()) }; }
export const osc = (c: BaseAudioContext, f: number, t: OscillatorType = 'sine') => { const o = c.createOscillator(); o.type = t; o.frequency.value = f; return o; };
export const shape = (f: (x: number) => number) => { const n = 2049, a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = f((i / (n - 1)) * 2 - 1); return a; };
export const CURVES = { warm: shape(x => Math.tanh(x * 1.2) / Math.tanh(1.2) * 0.92 + 0.08 * x * x * Math.sign(x)), tape: shape(x => x / (1 + 0.35 * x * x) * 1.35), tube: shape(x => (x >= 0 ? 1 - Math.exp(-2.2 * x) : -(1 - Math.exp(1.5 * x)) * 1.08) / 0.9), hard: shape(x => Math.max(-0.75, Math.min(0.75, x * 1.6))), soft: shape(x => (2 / Math.PI) * Math.atan(x * 3.2) * 1.25), fold: shape(x => Math.sin(x * Math.PI * 1.5) * 0.8), fuzz: shape(x => Math.sign(x) * Math.min(0.8, Math.abs(x * 5) ** 0.6)) };
export function drive(c: BaseAudioContext, q: Record<string, number>, curves: Float32Array[], pre: number): FxNode {
  return wet(c, q, (i, o) => { const g = G(c), w = c.createWaveShaper(), dc = F(c, 'highpass', 18), t = F(c, 'lowpass', 12000), l = G(c); w.oversample = '4x'; link(i, g, w, dc, t, l, o);
    return { set(q, now) { const d = lin((q.drive / 100) * pre); at(g.gain, d, c, now); const cv = curves[q.type ?? 0] ?? curves[0]; if (w.curve !== cv) w.curve = cv as any; at(l.gain, lin(q.out ?? 0) / Math.max(1, d ** 0.62), c, now); at(t.frequency, q.tone ?? 12000, c, now); } }; });
}
export const irs = new Map<string, AudioBuffer>();
export const ROOMS = ['Room', 'Studio', 'Chamber', 'Plate', 'Hall', 'Cathedral', 'Stadium', 'Spring', 'Ethereal'];
export function impulse(c: BaseAudioContext, type: number, decay: number, damp: number): AudioBuffer {
  const key = `${type}|${decay.toFixed(2)}|${Math.round(damp)}|${c.sampleRate}`, hit = irs.get(key); if (hit) return hit;
  const sr = c.sampleRate, R = [[0.012, 9, 0.7], [0.006, 14, 0.5], [0.02, 10, 0.8], [0.002, 0, 0.25], [0.034, 8, 1], [0.05, 6, 1.2], [0.075, 5, 1.1], [0.004, 0, 0.3], [0.06, 3, 1.6]][type], len = Math.max(2400, Math.floor(sr * Math.min(9, decay * 1.15))), b = c.createBuffer(2, len, sr); let seed = 1234 + type * 77; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; };
  for (let ch = 0; ch < 2; ch++) {
    const x = b.getChannelData(ch); let l1 = 0, l2 = 0; const build = R[2] * 0.03 * sr;
    let a = 0, fall = 1; const drop = Math.exp(-6.9 / decay / sr), one = type === 3; for (let i = 0; i < len; i++) { if (!(i & 31)) a = 1 - Math.exp((-2 * Math.PI * Math.min(damp * Math.exp((-i / sr) * 1.4 / decay) + 900, sr * 0.45)) / sr); const s = rnd(); l1 += a * (s - l1); l2 += a * (l1 - l2); x[i] = (one ? l1 : l2) * fall * (i < build ? Math.min(1, i / build + 0.15) : 1); fall *= drop; }
    for (let k = 0; k < R[1]; k++) { const i = Math.floor(sr * R[0] * (1 + k * 0.62 + (rnd() + 1) * 0.35)); if (i < len) x[i] += (k % 2 ? -1 : 1) * 1.1 * Math.exp(-k * 0.28); }
    if (type === 7) for (let k = 1; k < 14; k++) { const o = Math.floor(sr * 0.033 * k * (1 + ch * 0.03)); for (let i = 0; i < 900 && o + i < len; i++) x[o + i] += Math.sin(i * i * 0.00042 + k) * Math.exp(-i / 260 - k * 0.35) * 0.9; }
    if (type === 8) { let ph = 0; for (let i = 0; i < len; i++) { ph += 0.00018; x[i] *= 0.75 + 0.25 * Math.sin(ph + ch * 1.6); } }
    // level-match in the vocal range, so dark and bright rooms sit equally loud at the same mix
    const h = new Biquad(sr).type('hp', 250), w = new Biquad(sr).type('lp', 3000); let e = 0; for (let i = 0; i < len; i++) { const v = w.tick(h.tick(x[i])); e += v * v; } const g = 0.3 / Math.sqrt(e + 1e-9); for (let i = 0; i < len; i++) x[i] *= g;
  }
  if (irs.size > 40) irs.delete(irs.keys().next().value!); irs.set(key, b); return b;
}
export const DIVS = ['1/32', '1/16', '1/16 dotted', '1/8', '1/8 triplet', '1/8 dotted', '1/4', '1/4 dotted', '1/2', 'Free (ms)', '1/4 triplet', '1/16 triplet', '1 bar', '1/2 dotted'], DIVB = [0.125, 0.25, 0.375, 0.5, 1 / 3, 0.75, 1, 1.5, 2, 0, 2 / 3, 1 / 6, 4, 3]; // saved projects store the position in this list, so only ever add to the end

export const BEATS = ['1/32', '1/16', '1/8', '1/4', '1/2', '1 bar'], EVERY = ['1 beat', '2 beats', '1 bar', '2 bars', '4 bars'], LEN = ['1/2 beat', '1 beat', '2 beats', '4 beats'];
export function modDelay(c: BaseAudioContext, q: Record<string, number>, voices: { base: number; ph: number; pan: number }[], fb: boolean): FxNode {
  return wet(c, q, (i, o) => { const L = voices.map(v => { const d = c.createDelay(0.08), l = osc(c, 1), g = G(c, 0), f = G(c, 0), pn = c.createStereoPanner(), ps = c.createDelay(4); ps.delayTime.value = v.ph; link(l, ps, g); g.connect(d.delayTime); i.connect(d); if (fb) { d.connect(f); f.connect(d); } link(d, pn, o); pn.pan.value = v.pan; d.delayTime.value = v.base; return { d, l, g, f, pn, ps, v }; });
    return { stop: L.map(x => x.l), set(q, now) { for (const x of L) { at(x.l.frequency, q.rate, c, now); at(x.g.gain, (q.depth / 100) * x.v.base * 0.62, c, now); at(x.ps.delayTime, x.v.ph / Math.max(0.1, q.rate), c, now); if (fb) at(x.f.gain, (q.fb ?? 0) / 100, c, now); at(x.pn.pan, x.v.pan * ((q.width ?? 100) / 100), c, now); } } }; });
}
export function filt(type: BiquadFilterType, name: string, id: string, d: number, desc: string): FxDef {
  return { id, name, cat: 'EQ & filter', desc, params: [hz('freq', 'Cutoff', 20, 20000, d), p('q', 'Resonance', 0.1, 12, 0.7, '', { step: 0.1 }), pick('slope', 'Slope', ['12 dB', '24 dB'], 1)], build: (c, q) => { const a = F(c, type, d), b = F(c, type, d); return serial(c, q, [a, b], (q, now) => { const two = q.slope === 1; at(a.frequency, q.freq, c, now); at(a.Q, q.q - 0.7 + (two ? -5.3 : -3), c, now); at(b.frequency, two ? q.freq : type === 'highpass' ? 10 : 22000, c, now); at(b.Q, two ? 2.3 : -3, c, now); }); } };
}
