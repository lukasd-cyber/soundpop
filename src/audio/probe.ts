/** Runs a short made-up voice through a chain offline, to find out how much louder or quieter the chain makes a singer. */
import procUrl from '../worklet/processor.ts?worker&url';
import type { FxInst } from '../core/types.ts';
import { RATE } from './assets.ts';
import { buildFx } from './fx.ts';
import { dsp } from './worker.ts';
let voice: Float32Array | null = null;
/** Four sung vowels with an S before each and a breath between, averaging -20 dB while singing. */
function sing(): Float32Array {
  const n = RATE * 4, x = new Float32Array(n), V = [[700, 1150, 2600], [350, 2000, 2800], [480, 900, 2500], [600, 1700, 2500]], M = [57, 60, 64, 62]; let seed = 7, ph = 0, h1 = 0; const rnd = () => (seed = (seed * 16807) % 2147483647) / 1073741823.5 - 1, y = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < n; i++) { const t = i / RATE, k = Math.floor(t), u = t - k, e = Math.max(0, Math.min(1, (u - 0.12) / 0.03, (0.8 - u) / 0.06)), f0 = 440 * 2 ** ((M[k] - 69 + 0.3 * Math.sin(2 * Math.PI * 5.5 * t)) / 12); ph = (ph + f0 / RATE) % 1; const src = ((ph < 0.6 ? Math.sin((Math.PI * ph) / 0.6) ** 2 : 0) - 0.3 + rnd() * 0.12) * e; let o = 0; V[k].forEach((F, j) => { const r = Math.exp((-Math.PI * (80 + j * 40)) / RATE), v = src * (1 - r) + 2 * r * Math.cos((2 * Math.PI * F) / RATE) * y[j * 2] - r * r * y[j * 2 + 1]; y[j * 2 + 1] = y[j * 2]; y[j * 2] = v; o += v * [1, 0.8, 0.8][j]; }); const w = rnd(), s = u < 0.12 ? (w - h1) * 0.14 * Math.sin((Math.PI * u) / 0.12) : 0; h1 = w; x[i] = o * 6 + s; }
  let e = 0, c = 0; for (let i = 0; i < n; i++) { const u = (i / RATE) % 1; if (u > 0.15 && u < 0.75) { e += x[i] * x[i]; c++; } } const g = 0.1 / Math.sqrt(e / c); for (let i = 0; i < n; i++) x[i] *= g; return x;
}
/** dB the chain adds to a sung line, by ear-weighted loudness. */
export async function chainGain(fx: FxInst[], bpm = 120): Promise<number> {
  voice ??= sing(); const go = async (l: FxInst[]) => { const c = new OfflineAudioContext(2, voice!.length + RATE, RATE); await c.audioWorklet.addModule(procUrl); const b = c.createBuffer(1, voice!.length, RATE); b.copyToChannel(voice! as any, 0); const s = c.createBufferSource(); s.buffer = b; let a: AudioNode = s; const on = l.filter(f => f.on).map(f => buildFx(c, f, { bpm })); for (const f of on) { a.connect(f.in); a = f.out; } a.connect(c.destination); s.start(0); await new Promise(r => setTimeout(r, 30)); const r = await c.startRendering(); on.forEach(f => f.kill()); return (await dsp('loudness', { ch: [r.getChannelData(0).slice(), r.getChannelData(1).slice()], sr: RATE })).lufs as number; };
  const [d, w] = [await go([]), await go(fx)]; return Number.isFinite(w - d) ? w - d : 0;
}
