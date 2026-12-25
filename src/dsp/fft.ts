/** Radix-2 in-place complex FFT with cached tables. */
export class FFT {
  readonly cos: Float32Array; readonly sin: Float32Array; readonly rev: Uint32Array;
  constructor(readonly n: number) {
    this.cos = new Float32Array(n / 2); this.sin = new Float32Array(n / 2); this.rev = new Uint32Array(n);
    for (let i = 0; i < n / 2; i++) { this.cos[i] = Math.cos((2 * Math.PI * i) / n); this.sin[i] = Math.sin((2 * Math.PI * i) / n); }
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); this.rev[i] = r; }
  }
  forward(re: Float32Array, im: Float32Array) { this.run(re, im, 1); }
  inverse(re: Float32Array, im: Float32Array) { this.run(re, im, -1); const k = 1 / this.n; for (let i = 0; i < this.n; i++) { re[i] *= k; im[i] *= k; } }
  private run(re: Float32Array, im: Float32Array, dir: number) {
    const { n, rev, cos, sin } = this;
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) for (let j = 0, k = 0; j < half; j++, k += step) {
        const wr = cos[k], wi = -dir * sin[k], a = i + j, b = a + half;
        const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }
}
const cache = new Map<number, FFT>();
export const fftOf = (n: number) => { let f = cache.get(n); if (!f) cache.set(n, (f = new FFT(n))); return f; };
export const hann = (n: number) => { const w = new Float32Array(n); for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); return w; };
