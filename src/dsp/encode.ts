import { Mp3Encoder } from '@breezystack/lamejs';
export function encodeWav(ch: Float32Array[], sr: number, bits: 16 | 24 | 32): Uint8Array {
  const n = ch[0].length, C = ch.length, B = bits / 8, size = n * C * B, buf = new ArrayBuffer(44 + size), v = new DataView(buf), s = (o: number, t: string) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  s(0, 'RIFF'); v.setUint32(4, 36 + size, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, bits === 32 ? 3 : 1, true); v.setUint16(22, C, true); v.setUint32(24, sr, true); v.setUint32(28, sr * C * B, true); v.setUint16(32, C * B, true); v.setUint16(34, bits, true); s(36, 'data'); v.setUint32(40, size, true);
  let o = 44; for (let i = 0; i < n; i++) for (let c = 0; c < C; c++) {
    const x = ch[c][i]; if (bits === 32) v.setFloat32(o, x, true);
    else if (bits === 16) { const d = Math.random() - Math.random(); v.setInt16(o, Math.max(-32768, Math.min(32767, Math.round(x * 32767 + (x === 0 ? 0 : d)))), true); }
    else { const q = Math.max(-8388608, Math.min(8388607, Math.round(x * 8388607))); v.setUint8(o, q & 255); v.setUint8(o + 1, (q >> 8) & 255); v.setUint8(o + 2, (q >> 16) & 255); }
    o += B;
  }
  return new Uint8Array(buf);
}
export function encodeMp3(ch: Float32Array[], sr: number, kbps: number, prog?: (p: number) => void): Uint8Array {
  const enc = new Mp3Encoder(2, sr, kbps), n = ch[0].length, B = 1152, parts: Uint8Array[] = [], i16 = (x: Float32Array) => { const o = new Int16Array(x.length); for (let i = 0; i < x.length; i++) o[i] = Math.max(-32768, Math.min(32767, x[i] * 32767)); return o; }, L = i16(ch[0]), R = ch[1] ? i16(ch[1]) : L;
  for (let i = 0; i < n; i += B) { const m = enc.encodeBuffer(L.subarray(i, i + B), R.subarray(i, i + B)); if (m.length) parts.push(new Uint8Array(m)); if (prog && (i / B) % 200 === 0) prog(i / n); }
  const t = enc.flush(); if (t.length) parts.push(new Uint8Array(t)); const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
