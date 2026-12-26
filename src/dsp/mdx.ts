/** Everything around the voice separation network: turning audio into the picture it reads, and its answer back into sound. */
import { fftOf } from './fft.ts';
/** Complex FFT for a power of two times 15. */
class FFT15 {
  private f; private tw: { re: Float32Array; im: Float32Array }[] = []; private sr: Float32Array[]; private si: Float32Array[]; private base: number;
  constructor(public n: number) { this.base = n / 15; this.f = fftOf(this.base); for (const N of [this.base * 5, n]) { const re = new Float32Array(N), im = new Float32Array(N); for (let i = 0; i < N; i++) { re[i] = Math.cos((2 * Math.PI * i) / N); im[i] = -Math.sin((2 * Math.PI * i) / N); } this.tw.push({ re, im }); } this.sr = Array.from({ length: 15 }, () => new Float32Array(this.base)); this.si = Array.from({ length: 15 }, () => new Float32Array(this.base)); this.mr = [0, 1, 2].map(() => new Float32Array(this.base * 5)); this.mi = [0, 1, 2].map(() => new Float32Array(this.base * 5)); }
  private mr: Float32Array[]; private mi: Float32Array[];
  private join(R: number, M: number, xr: Float32Array[], xi: Float32Array[], tw: { re: Float32Array; im: Float32Array }, or: Float32Array, oi: Float32Array) { const N = R * M; for (let k = 0; k < N; k++) { const m = k % M; let a = 0, b = 0; for (let r = 0; r < R; r++) { const q = (r * k) % N, c = tw.re[q], s = tw.im[q], x = xr[r][m], y = xi[r][m]; a += x * c - y * s; b += x * s + y * c; } or[k] = a; oi[k] = b; } }
  forward(re: Float32Array, im: Float32Array) { const M = this.base; for (let r = 0; r < 15; r++) { const a = this.sr[r], b = this.si[r]; for (let i = 0; i < M; i++) { a[i] = re[i * 15 + r]; b[i] = im[i * 15 + r]; } this.f.forward(a, b); } for (let t = 0; t < 3; t++) this.join(5, M, [0, 1, 2, 3, 4].map(q => this.sr[q * 3 + t]), [0, 1, 2, 3, 4].map(q => this.si[q * 3 + t]), this.tw[0], this.mr[t], this.mi[t]); this.join(3, M * 5, this.mr, this.mi, this.tw[1], re, im); }
}
export const MDX = { sr: 44100, n: 7680, hop: 1024, bins: 3072, frames: 256, gain: 1.021 };
const { n: N, hop: H, bins: F, frames: T } = MDX, LEN = H * (T - 1), PAD = N / 2, HANN = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
let fft: FFT15 | null = null;
/** One stretch of stereo audio (LEN samples a side) as four planes: left and right, real and imaginary. */
export function toPlanes(l: Float32Array, r: Float32Array): Float32Array {
  fft ??= new FFT15(N); const o = new Float32Array(4 * F * T), a = new Float32Array(N), b = new Float32Array(N), at = (x: Float32Array, i: number) => x[i < 0 ? -i : i >= LEN ? 2 * LEN - 2 - i : i];
  for (let t = 0; t < T; t++) { for (let i = 0; i < N; i++) { const k = t * H + i - PAD; a[i] = at(l, k) * HANN[i]; b[i] = at(r, k) * HANN[i]; } fft.forward(a, b); for (let f = 3; f < F; f++) { const g = N - f, q = f * T + t; o[q] = (a[f] + a[g]) / 2; o[F * T + q] = (b[f] - b[g]) / 2; o[2 * F * T + q] = (b[f] + b[g]) / 2; o[3 * F * T + q] = (a[g] - a[f]) / 2; } }
  return o;
}
export function fromPlanes(p: Float32Array): [Float32Array, Float32Array] {
  fft ??= new FFT15(N); const L = new Float32Array(LEN + N), R = new Float32Array(LEN + N), W = new Float32Array(LEN + N), a = new Float32Array(N), b = new Float32Array(N), P = F * T;
  for (let t = 0; t < T; t++) { a.fill(0); b.fill(0); for (let f = 0; f < F; f++) { const q = f * T + t, lr = p[q], li = f ? p[P + q] : 0, rr = p[2 * P + q], ri = f ? p[3 * P + q] : 0; a[f] = lr - ri; b[f] = -(li + rr); if (f) { const g = N - f; a[g] = lr + ri; b[g] = -(rr - li); } } fft.forward(a, b); for (let i = 0; i < N; i++) { const k = t * H + i, w = HANN[i]; L[k] += (a[i] / N) * w; R[k] -= (b[i] / N) * w; W[k] += w * w; } }
  const l = L.slice(PAD, PAD + LEN), r = R.slice(PAD, PAD + LEN); for (let i = 0; i < LEN; i++) { const w = Math.max(1e-8, W[PAD + i]); l[i] /= w; r[i] /= w; } return [l, r];
}
/** Pull the voice out of a whole song, a few seconds at a time. `run` is the network. Input and output are at 44.1 kHz. */
export async function separateVoice(ch: Float32Array[], run: (planes: Float32Array) => Promise<Float32Array>, prog?: (done: number, of: number) => void): Promise<Float32Array[]> {
  const l = ch[0], r = ch[1] ?? ch[0], n = l.length, FADE = 11025, use = LEN - 2 * PAD, step = use - FADE, count = Math.max(1, Math.ceil((n - FADE) / step)), out = [new Float32Array(n), new Float32Array(n)], a = new Float32Array(LEN), b = new Float32Array(LEN);
  for (let c = 0; c < count; c++) { const s = c * step; let e = 0; for (let i = 0; i < LEN; i++) { const k = s - PAD + i; a[i] = k >= 0 && k < n ? l[k] : 0; b[i] = k >= 0 && k < n ? r[k] : 0; e += a[i] * a[i] + b[i] * b[i]; }
    if (e / LEN > 1e-9) { const [x, y] = fromPlanes(await run(toPlanes(a, b))); for (let i = 0; i < use && s + i < n; i++) { const w = Math.min(c ? (i + 0.5) / FADE : 1, c < count - 1 ? (use - i - 0.5) / FADE : 1, 1) * MDX.gain; out[0][s + i] += x[PAD + i] * w; out[1][s + i] += y[PAD + i] * w; } } prog?.(c + 1, count); }
  return out;
}
