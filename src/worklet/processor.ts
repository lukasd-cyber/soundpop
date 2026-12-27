import { KERNELS, type Kernel } from '../dsp/kernels.ts';
/** Far below anything audible (-300 dB). Without it, filters fading towards zero hit numbers so small that processors slow down many times over. */
const HISS = Float32Array.from({ length: 1024 }, () => (Math.random() - 0.5) * 2e-15);
class FxProcessor extends AudioWorkletProcessor {
  private k: Kernel; private alive = true; private watch: boolean; private quiet = 0; private tick = 0; private zero = new Float32Array(128); private a = new Float32Array(128); private b = new Float32Array(128); private h = 0; private tail: number;
  constructor(o: AudioWorkletNodeOptions) {
    super(); const { kind, params, transport, tail = 1, watch = false } = o.processorOptions; this.watch = watch; this.tail = tail * sampleRate;
    this.k = KERNELS[kind](sampleRate, params); if (transport) this.k.transport?.(transport);
    this.port.onmessage = e => { const m = e.data; if (m.set) this.k.set(m.set); if (m.transport) this.k.transport?.(m.transport); if (m.watch !== undefined) this.watch = m.watch; if (m.kill) this.alive = false; };
  }
  process(inp: Float32Array[][], out: Float32Array[][]) {
    const i = inp[0], o = out[0], n = o[0].length, l = i[0] ?? this.zero, r = i[1] ?? l;
    // skip work once the input and the tail are silent
    let s = 0; if (i.length) for (let k = 0; k < n; k += 4) s += Math.abs(l[k]); if (s < 1e-7) this.quiet += n; else this.quiet = 0;
    if (this.quiet > this.tail) return this.alive;
    if (this.a.length < n) { this.a = new Float32Array(n); this.b = new Float32Array(n); } const a = this.a, b = this.b, h = this.h; for (let k = 0; k < n; k++) { const z = HISS[(h + k) & 1023]; a[k] = l[k] + z; b[k] = r[k] - z; } this.h = (h + n + 37) & 1023;
    this.k.process(a, b, o[0], o[1] ?? o[0], n, currentTime);
    if (this.watch && this.k.meter && (this.tick = (this.tick + 1) % 12) === 0) this.port.postMessage(this.k.meter());
    return this.alive;
  }
}
class RecProcessor extends AudioWorkletProcessor {
  private buf = new Float32Array(2048); private hush = new Float32Array(128); private n = 0; private on = true; private t0 = -1;
  constructor() { super(); this.port.onmessage = () => { this.flush(); this.on = false; this.port.postMessage({ end: true }); }; }
  private flush() { if (this.n) { const c = this.buf.slice(0, this.n); this.port.postMessage({ c, t: this.t0 }, [c.buffer]); this.n = 0; } }
  process(inp: Float32Array[][]) {
    // a microphone that stalls gives no input at all, and a busy computer can skip frames: neither may shift what follows
    const x = inp[0][0] ?? (this.t0 >= 0 ? this.hush : undefined); if (this.on && x) { if (this.n && currentFrame !== this.t0 + this.n) this.flush(); if (!this.n) this.t0 = currentFrame; this.buf.set(x, this.n); this.n += x.length; if (this.n >= 2048) this.flush(); }
    return this.on;
  }
}
registerProcessor('sp-fx', FxProcessor); registerProcessor('sp-rec', RecProcessor);
