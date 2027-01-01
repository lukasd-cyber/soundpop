/** Source audio: storage, decoding, waveform peaks, and non-destructive processed versions of clips. */
import { db } from '../data/db.ts';
import { dsp } from './worker.ts';
import { busy, proj } from '../core/store.ts';
import { uid, type Asset, type Clip } from '../core/types.ts';
export const RATE = 48000;
let ctx: BaseAudioContext | null = null; const dctx = () => (ctx ??= new OfflineAudioContext(2, 1, RATE));
const bufs = new Map<string, AudioBuffer>(), wait = new Map<string, Promise<AudioBuffer>>(), derived = new Map<string, AudioBuffer>(), dwait = new Map<string, Promise<AudioBuffer>>(), peaks = new Map<string, Int8Array>(), listeners = new Set<() => void>();
export const chans = (b: AudioBuffer) => Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, i) => b.getChannelData(i));
export function toBuffer(ch: Float32Array[], sr = RATE) { const b = dctx().createBuffer(ch.length, Math.max(1, ch[0].length), sr); ch.forEach((c, i) => b.getChannelData(i).set(c)); return b; }
const notify = () => listeners.forEach(f => f());
/** Fetches a cloud copy when the audio is not on this device yet. Set by the sync layer. */
export const remote: { fetch: null | ((id: string) => Promise<Blob | null>) } = { fetch: null };
/** Key of everything that changes a clip's samples. */
export const clipKey = (c: Clip) => { const s = c.semis + c.cents / 100, n = c.notes?.filter(n => Math.abs(n.to - n.m) > 0.005 && n.amt > 0); return [c.assetId, c.reverse ? 'r' : '', c.stretch.toFixed(5), s.toFixed(3), s && c.keep ? 'k' : '', n?.length ? n.map(x => `${x.s.toFixed(3)}:${x.e.toFixed(3)}:${x.m.toFixed(2)}>${x.to.toFixed(2)}*${x.amt}`).join(',') : '', c.warp?.length ? c.warp.map(w => w.map(v => v.toFixed(3)).join('>')).join(',') : ''].join('|'); };
const plain = (c: Clip) => clipKey(c) === `${c.assetId}||1.00000|0.000|||`;
function noteCurve(c: Clip, len: number, sr: number) { const hop = 256, n = Math.ceil(len / hop) + 1, v = new Float32Array(n).fill(0); for (const q of c.notes ?? []) { const d = (q.to - q.m) * q.amt; if (Math.abs(d) < 0.005) continue; const a = Math.max(0, Math.round((q.s * sr) / hop)), b = Math.min(n, Math.round((q.e * sr) / hop)); for (let i = a; i < b; i++) v[i] = d; } const o = new Float32Array(n); let y = 0; for (let i = 0; i < n; i++) { y += (v[i] - y) * 0.35; o[i] = 2 ** (y / 12); } return o; }
/** While a slider is being dragged every position is a different sound. Wait for it to settle, and skip positions already left behind. */
const soon = new Set<string>(); function later(c: Clip, k: string) { if (soon.has(k) || dwait.has(k)) return; soon.add(k); setTimeout(() => { soon.delete(k); const now = proj.s.p?.clips.find(x => x.id === c.id); if (now && clipKey(now) !== k) return; assets.prepare(c).catch(() => {}); }, 160); }
/** Forget processed sounds that no clip uses any more, oldest first. */
function tidy(fresh: string) { const size = (b: AudioBuffer) => b.length * b.numberOfChannels * 4; let sum = 0; derived.forEach(b => (sum += size(b))); if (derived.size <= 24 && sum < 3e8) return; const used = new Set((proj.s.p?.clips ?? []).filter(c => c.assetId).map(clipKey)); for (const [k, b] of [...derived]) { if (derived.size <= 24 && sum < 3e8) return; if (k === fresh || used.has(k)) continue; derived.delete(k); peaks.delete(k); peaks.delete(k + '!'); sum -= size(b); } }
export const assets = {
  onChange(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; },
  peek: (id: string) => bufs.get(id),
  put(id: string, b: AudioBuffer) { bufs.set(id, b); notify(); },
  load(id: string): Promise<AudioBuffer> {
    const h = bufs.get(id); if (h) return Promise.resolve(h); let w = wait.get(id); if (w) return w;
    w = (async () => { let blob = (await db.get<{ blob: Blob }>('assets', id))?.blob; if (!blob && remote.fetch) { busy('dl' + id, 'Downloading audio'); try { blob = (await remote.fetch(id)) ?? undefined; if (blob) await db.put('assets', id, { id, blob, synced: true }); } finally { busy('dl' + id, null); } } if (!blob) throw new Error('This audio is not on this device.'); const b = await decode(await blob.arrayBuffer()); bufs.set(id, b); notify(); return b; })().finally(() => wait.delete(id)); wait.set(id, w); return w;
  },
  /** The buffer to play for a clip. Returns undefined while it is still being prepared, and starts that work. */
  playable(c: Clip): AudioBuffer | undefined {
    if (!c.assetId) return undefined; if (plain(c)) { const b = bufs.get(c.assetId); if (!b) this.load(c.assetId).catch(() => {}); return b; } const k = clipKey(c), d = derived.get(k); if (d) { derived.delete(k); derived.set(k, d); return d; } later(c, k); return undefined;
  },
  isReady: (c: Clip) => !c.assetId || (plain(c) ? bufs.has(c.assetId) : derived.has(clipKey(c))),
  async prepare(c: Clip): Promise<AudioBuffer | null> {
    if (!c.assetId) return null; const src = await this.load(c.assetId); if (plain(c)) return src; const k = clipKey(c), h = derived.get(k); if (h) return h; let w = dwait.get(k); if (w) return w;
    w = (async () => { busy(k, `Processing ${c.name}`); try { const ch = chans(src), r = await dsp('clip', { ch, sr: src.sampleRate, pitchCurve: c.notes?.some(n => Math.abs(n.to - n.m) > 0.005 && n.amt > 0) ? noteCurve(c, src.length, src.sampleRate) : undefined, warp: c.warp, stretch: c.stretch, semis: c.semis + c.cents / 100, keep: c.keep, reverse: !!c.reverse }, p => busy(k, `Processing ${c.name} ${Math.round(p * 100)}%`)), b = toBuffer(r, src.sampleRate); derived.set(k, b); tidy(k); return b; } finally { busy(k, null); notify(); } })().finally(() => dwait.delete(k)); dwait.set(k, w); return w;
  },
  /** Waveform peaks for drawing; computed once, then cached on disk. */
  peaks(c: Clip): Int8Array | undefined {
    if (!c.assetId) return; const k = plain(c) || !derived.has(clipKey(c)) ? c.assetId : clipKey(c), h = peaks.get(k); if (h) return h; const b = k === c.assetId ? bufs.get(k) : derived.get(k); if (!b || peaks.has(k + '!')) return; peaks.set(k + '!', new Int8Array(0)); dsp('peaks', { ch: chans(b) }).then(p => { peaks.set(k, p); notify(); }); return;
  },
  peaksOf: (id: string) => peaks.get(id),
  async add(blob: Blob, name: string, kind: Asset['kind'], buffer?: AudioBuffer): Promise<Asset> {
    const b = buffer ?? (await decode(await blob.arrayBuffer())), id = uid(), a: Asset = { id, name, dur: b.duration, sr: b.sampleRate, ch: b.numberOfChannels, mime: blob.type || 'audio/wav', size: blob.size, kind }; await db.put('assets', id, { id, blob, name, at: Date.now() }); bufs.set(id, b); notify(); return a;
  },
  async addPcm(ch: Float32Array[], sr: number, name: string, kind: Asset['kind'], bits: 24 | 32 = 24) { const w = await dsp('wav', { ch, sr, bits }); return this.add(new Blob([w as any], { type: 'audio/wav' }), name, kind, toBuffer(ch, sr)); },
  /** Drop decoded audio the open project does not use. */
  trim() { const p = proj.s.p, keep = new Set(Object.keys(p?.assets ?? {})); for (const k of bufs.keys()) if (!keep.has(k)) bufs.delete(k); derived.clear(); for (const k of peaks.keys()) if (![...keep].some(i => k.startsWith(i))) peaks.delete(k); },
};
export async function decode(ab: ArrayBuffer): Promise<AudioBuffer> {
  const v = new DataView(ab), tag = ab.byteLength > 12 ? String.fromCharCode(...new Uint8Array(ab, 0, 4)) + String.fromCharCode(...new Uint8Array(ab, 8, 4)) : ''; if (/^FORMAIF[FC]/.test(tag)) return aiff(v);
  try { return await dctx().decodeAudioData(ab.slice(0)); } catch { throw new Error('This file could not be decoded. It may be damaged, or your browser may not support its format.'); }
}
function aiff(v: DataView): AudioBuffer {
  let o = 12, ch = 1, bits = 16, sr = 44100, data = -1, n = 0, le = false; const id = (p: number) => String.fromCharCode(v.getUint8(p), v.getUint8(p + 1), v.getUint8(p + 2), v.getUint8(p + 3));
  while (o + 8 < v.byteLength) { const t = id(o), s = v.getUint32(o + 4), q = o + 8; if (t === 'COMM') { ch = v.getInt16(q); n = v.getUint32(q + 2); bits = v.getInt16(q + 6); const e = v.getUint16(q + 8) & 0x7fff; sr = Math.round(v.getUint32(q + 10) * 2 ** (e - 16383 - 31)); if (s > 18) { const c = id(q + 18); if (c === 'sowt') le = true; else if (c !== 'NONE' && c !== 'twos') throw new Error('Compressed AIFF is not supported. Convert it to WAV first.'); } } else if (t === 'SSND') data = q + 8 + v.getUint32(q); o = q + s + (s & 1); }
  if (data < 0) throw new Error('This AIFF file has no audio in it.'); const B = bits / 8, out = Array.from({ length: ch }, () => new Float32Array(n)); for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const p = data + (i * ch + c) * B; if (p + B > v.byteLength) break; out[c][i] = B === 2 ? v.getInt16(p, le) / 32768 : B === 3 ? ((v.getInt8(p) << 16) | (v.getUint8(p + 1) << 8) | v.getUint8(p + 2)) / 8388608 : B === 4 ? v.getInt32(p) / 2147483648 : v.getInt8(p) / 128; } return toBuffer(out.slice(0, 2), sr);
}
/** Import any audio or video file the browser can decode. Falls back to playing a video through and capturing its sound. */
export async function importFile(f: File, prog: (m: string) => void): Promise<Asset> {
  if (f.size > 1.5e9) throw new Error('That file is over 1.5 GB, which is too large to open in a browser.'); const video = f.type.startsWith('video') || /\.(mp4|mov|webm|mkv|m4v|avi)$/i.test(f.name), base = f.name.replace(/\.[^.]+$/, ''); prog('Reading file'); const ab = await f.arrayBuffer(); let b: AudioBuffer; prog(video ? 'Extracting audio' : 'Decoding');
  try { b = await decode(ab); } catch (e) { if (!video) throw e; b = await captureVideo(f, prog); }
  if (b.duration < 0.01) throw new Error('This file has no audio in it.'); if (!video && f.size < 60e6) return assets.add(f, base, 'import', b); prog('Saving audio'); return assets.addPcm(chans(b), b.sampleRate, base, 'import');
}
async function captureVideo(f: File, prog: (m: string) => void): Promise<AudioBuffer> {
  const { engine } = await import('./engine.ts'), c = await engine.ready(), v = document.createElement('video'), url = URL.createObjectURL(f); v.src = url; v.preload = 'auto';
  try { await new Promise((ok, no) => { v.onloadedmetadata = ok; v.onerror = () => no(new Error('This video format is not supported by your browser. Try an MP4 with AAC audio.')); }); const s = c.createMediaElementSource(v), parts: Float32Array[][] = [[], []], split = c.createChannelSplitter(2), mute = c.createGain(), recs = [0, 1].map(i => { const r = new AudioWorkletNode(c, 'sp-rec', { channelCount: 1, channelCountMode: 'explicit' }); r.port.onmessage = e => { if (e.data.c) parts[i].push(e.data.c); }; split.connect(r, i); r.connect(mute); return r; }); mute.gain.value = 0; mute.connect(c.destination); s.connect(split); await v.play(); await new Promise<void>((ok, no) => { v.onended = () => ok(); v.onerror = () => no(new Error('The video stopped partway. It may be damaged.')); v.ontimeupdate = () => prog(`Extracting audio in real time ${Math.round((v.currentTime / v.duration) * 100)}%`); }); recs.forEach(r => r.port.postMessage(0)); await new Promise(r => setTimeout(r, 80)); s.disconnect(); const join = (p: Float32Array[]) => { const o = new Float32Array(p.reduce((a, x) => a + x.length, 0)); let k = 0; for (const x of p) { o.set(x, k); k += x.length; } return o; }, a = join(parts[0]), b2 = join(parts[1]); return toBuffer(b2.some(x => x) ? [a, b2.subarray(0, a.length)] : [a], c.sampleRate); } finally { URL.revokeObjectURL(url); }
}
