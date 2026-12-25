/** Synthesised drum kits. Everything is generated, so there is nothing to license. */
export const PADS = ['Kick', 'Snare', 'Clap', 'Hat', 'Open hat', 'Rim', 'Tom low', 'Tom high', 'Crash', 'Ride', 'Shaker', 'Cowbell', 'Perc', 'Snap', '808', 'FX'];
export const KITS: Record<string, { name: string; k: Record<string, number> }> = {
  pop: { name: 'Pop', k: { kf: 52, kd: 0.32, kp: 170, kc: 0.5, sf: 195, sd: 0.19, sn: 0.8, hh: 8200, hd: 0.045, tone: 1, dr: 1.3 } }, trap: { name: 'Trap', k: { kf: 44, kd: 0.5, kp: 210, kc: 0.7, sf: 220, sd: 0.15, sn: 1, hh: 9500, hd: 0.03, tone: 1.1, dr: 2.2 } },
  '808': { name: 'Classic 808', k: { kf: 48, kd: 0.75, kp: 95, kc: 0.15, sf: 178, sd: 0.16, sn: 0.6, hh: 7600, hd: 0.05, tone: 1, dr: 1 } }, house: { name: 'House', k: { kf: 54, kd: 0.28, kp: 240, kc: 0.8, sf: 205, sd: 0.17, sn: 0.85, hh: 9000, hd: 0.055, tone: 1, dr: 1.8 } },
  acoustic: { name: 'Acoustic', k: { kf: 62, kd: 0.2, kp: 110, kc: 0.65, sf: 185, sd: 0.24, sn: 0.95, hh: 6800, hd: 0.07, tone: 0.9, dr: 1.15 } }, lofi: { name: 'Lo-fi', k: { kf: 58, kd: 0.22, kp: 100, kc: 0.2, sf: 170, sd: 0.2, sn: 0.7, hh: 5200, hd: 0.05, tone: 0.75, dr: 2.6, lp: 4200 } },
  kpop: { name: 'K-pop punch', k: { kf: 50, kd: 0.36, kp: 260, kc: 1, sf: 210, sd: 0.21, sn: 1.05, hh: 10000, hd: 0.035, tone: 1.15, dr: 2.4 } }, hyper: { name: 'Hyper', k: { kf: 46, kd: 0.42, kp: 320, kc: 1, sf: 260, sd: 0.18, sn: 1.1, hh: 11000, hd: 0.025, tone: 1.3, dr: 5 } },
};
function render(pad: string, k: Record<string, number>, sr: number): Float32Array {
  const dur = { Kick: k.kd * 2.2, '808': 1.9, Crash: 2.4, Ride: 1.7, 'Open hat': 0.5, FX: 1.6 }[pad] ?? 0.55, n = Math.floor(dur * sr), x = new Float32Array(n); let s = 1 + PADS.indexOf(pad) * 991; const R = () => { s = (s * 48271) % 2147483647; return s / 1073741823.5 - 1; };
  const T = 2 * Math.PI, hp = (f: number) => { let l = 0; const a = 1 - Math.exp((-T * f) / sr); return (v: number) => { l += a * (v - l); return v - l; }; }, lp = (f: number) => { let l = 0; const a = 1 - Math.exp((-T * Math.min(f, sr * 0.45)) / sr); return (v: number) => (l += a * (v - l)); }, bp = (f: number, w = 2) => { const a = hp(f / w), b = lp(f * w); return (v: number) => b(a(v)); };
  const metal = (t: number, f: number) => { let m = 0; for (const r of [1, 1.342, 1.2312, 1.6532, 1.9523, 2.1523]) m += Math.sign(Math.sin(T * f * r * t)); return m / 6; }; let ph = 0; const tone = (f: number) => (ph += (T * f) / sr); const h1 = hp(k.hh * 0.7), h2 = hp(k.hh * 0.7), b1 = bp(1500, 1.8), b2 = bp(k.sf * 14, 3), h3 = hp(900), cl = hp(2500), L = lp(k.lp ?? 20000), L2 = lp(k.lp ?? 20000);
  for (let i = 0; i < n; i++) {
    const t = i / sr; let v = 0;
    switch (pad) {
      case 'Kick': v = Math.sin(tone(k.kf + k.kp * Math.exp(-t / 0.028) + k.kp * 1.5 * Math.exp(-t / 0.006))) * Math.exp(-t / (k.kd * 0.42)) + cl(R()) * Math.exp(-t / 0.004) * k.kc * 0.5; break;
      case '808': v = Math.tanh(Math.sin(tone(43.65 + 120 * Math.exp(-t / 0.022))) * Math.exp(-t / 0.7) * 1.6) * 0.9; break;
      case 'Snare': v = (Math.sin(tone(k.sf * (1 + 0.6 * Math.exp(-t / 0.012)))) * Math.exp(-t / 0.075) * 0.7 + Math.sin(T * k.sf * 1.78 * t) * Math.exp(-t / 0.05) * 0.25 + h3(b2(R())) * 1.5 * k.sn * Math.exp(-t / k.sd / 0.55)); break;
      case 'Clap': { let e = 0; for (const d of [0, 0.011, 0.021]) if (t >= d) e = Math.max(e, Math.exp(-(t - d) / 0.006)); if (t > 0.029) e = Math.max(e, Math.exp(-(t - 0.029) / 0.085) * 0.85); v = b1(R()) * e * 3; break; }
      case 'Hat': v = h2(h1(metal(t, 410 * k.tone) * 0.5 + R() * 0.6)) * Math.exp(-t / k.hd) * 1.2; break;
      case 'Open hat': v = h2(h1(metal(t, 410 * k.tone) * 0.5 + R() * 0.6)) * Math.exp(-t / 0.16) * 1.1; break;
      case 'Rim': v = (Math.sin(T * 1720 * t) + Math.sin(T * 520 * t) * 0.7) * Math.exp(-t / 0.012) + cl(R()) * Math.exp(-t / 0.003); break;
      case 'Tom low': case 'Tom high': { const f = pad === 'Tom low' ? 92 : 148; v = Math.sin(tone(f * (1 + 0.7 * Math.exp(-t / 0.035)))) * Math.exp(-t / 0.17) + b1(R()) * Math.exp(-t / 0.02) * 0.3; break; }
      case 'Crash': v = h1(metal(t, 290) * 0.35 + R() * 0.7) * (Math.exp(-t / 0.55) + Math.exp(-t / 0.05) * 0.5) * 0.8; break;
      case 'Ride': v = h1(metal(t, 520) * 0.6 + R() * 0.12) * Math.exp(-t / 0.45) * 0.7 + Math.sin(T * 3150 * t) * Math.exp(-t / 0.2) * 0.12; break;
      case 'Shaker': v = h1(R()) * Math.min(1, t / 0.018) * Math.exp(-Math.max(0, t - 0.018) / 0.04); break;
      case 'Cowbell': v = (Math.sign(Math.sin(T * 540 * t)) + Math.sign(Math.sin(T * 800 * t))) * 0.35 * (Math.exp(-t / 0.02) * 0.6 + Math.exp(-t / 0.14) * 0.6); break;
      case 'Perc': v = Math.sin(tone(420 * k.tone * (1 + 0.35 * Math.exp(-t / 0.02)))) * Math.exp(-t / 0.07); break;
      case 'Snap': v = bp(2300, 1.35)(0) + b1(R()) * (Math.exp(-t / 0.004) * 0.6 + (t > 0.012 ? Math.exp(-(t - 0.012) / 0.028) : 0)) * 3.4; break;
      default: v = Math.sin(tone(1800 * Math.exp(-t / 0.35) + 60)) * Math.exp(-t / 0.5) * 0.7 + h1(R()) * Math.exp(-t / 0.4) * 0.2;
    }
    v = Math.tanh(v * k.dr) / Math.tanh(k.dr); if (k.lp) v = L2(L(v)); x[i] = v * Math.min(1, (n - i) / (0.01 * sr));
  }
  let pk = 0; for (const v of x) pk = Math.max(pk, Math.abs(v)); const G = { Kick: 0.72, '808': 0.7, Snare: 0.6, Clap: 0.52, Hat: 0.3, 'Open hat': 0.3, Shaker: 0.26, Crash: 0.36, Ride: 0.28 }[pad] ?? 0.48; for (let i = 0; i < n; i++) x[i] *= G / pk; return x;
}
const cache = new Map<string, AudioBuffer>();
export function drumBuffer(c: BaseAudioContext, kit: string, pad: string): AudioBuffer { const K = KITS[kit] ? kit : 'pop', key = `${K}|${pad}|${c.sampleRate}`; let b = cache.get(key); if (!b) { const x = render(pad, KITS[K].k, c.sampleRate); b = c.createBuffer(1, x.length, c.sampleRate); b.getChannelData(0).set(x); cache.set(key, b); } return b; }
export const PADPAN: Record<string, number> = { Hat: 0.18, 'Open hat': 0.18, 'Tom low': -0.35, 'Tom high': 0.3, Crash: -0.4, Ride: 0.4, Shaker: -0.28, Cowbell: 0.25, Perc: 0.3, Rim: -0.12 };
