/** Offline rendering: exports, stems, freezing, bouncing and analysis all come through here. */
import procUrl from '../worklet/processor.ts?worker&url';
import { audible, projectEnd } from '../core/project.ts';
import type { Project, Track } from '../core/types.ts';
import { assets, RATE } from './assets.ts';
import { dsp } from './worker.ts';
import { fxTail } from './fx.ts';
import { MixGraph } from './graph.ts';
import { instTail, prepInst } from './instruments.ts';
export interface RenderOpt { a?: number; b?: number; only?: Set<string>; noMaster?: boolean; tail?: boolean; prog?: (p: number) => void; signal?: AbortSignal }
const LEAD = 1;
export async function render(p: Project, o: RenderOpt = {}): Promise<{ ch: Float32Array[]; sr: number }> {
  const a = o.a ?? 0, end = o.b ?? projectEnd(p); if (end - a < 0.01) throw new Error('There is nothing to export yet. Add some audio or notes first.'); const heard = audible(p), only = new Set([...(o.only ?? heard)].filter(i => heard.has(i) || o.only)); const clips = p.clips.filter(c => !c.muted && only.has(c.track) && c.start < end && c.start + c.dur > a);
  const sch = new OfflineAudioContext(2, 1, RATE); for (const c of clips) { if (o.signal?.aborted) throw new Error('Cancelled'); const t = p.tracks.find(t => t.id === c.track)!; if (t.frozen) await assets.load(t.frozen.assetId); else if (c.kind === 'audio') await assets.prepare(c); else if (c.kind === 'midi') await prepInst(sch, t.inst); }
  const tr = p.tracks.filter(t => only.has(t.id)), tail = o.tail === false ? 0 : Math.min(10, Math.max(0, ...tr.map(t => Math.max(0, ...t.fx.map(fxTail)) + instTail(t.inst)), ...p.master.fx.map(fxTail)));
  const len = end - a + tail, c = new OfflineAudioContext(2, Math.ceil((len + LEAD + 0.3) * RATE), RATE); await c.audioWorklet.addModule(procUrl); const g = new MixGraph(c, false, c.destination, { noMaster: o.noMaster }); const need = new Set(only); for (const t of tr) { let q: string | null = t.parent; while (q) { need.add(q); q = p.tracks.find(x => x.id === q)?.parent ?? null; } } g.sync(p, need);
  g.setTransport(true, LEAD, a, p.bpm); const miss = new Set<string>(); g.schedule(a, end, end, true, x => LEAD + x - a, miss, only); if (miss.size) throw new Error('Some audio in this project could not be loaded, so the export was stopped.'); await new Promise(r => setTimeout(r, 30));
  const step = Math.max(2, len / 40); if ((c as any).suspend) for (let t = step; t < len + LEAD; t += step) (c as any).suspend(t).then(() => { o.prog?.(Math.min(1, t / (len + LEAD))); if (!o.signal?.aborted) c.resume(); }).catch(() => {});
  const b = await new Promise<AudioBuffer>((ok, no) => { o.signal?.addEventListener('abort', () => no(new Error('Cancelled'))); c.startRendering().then(ok, no); }); const s = Math.round((LEAD + g.mchain.latency) * RATE), n = Math.round(len * RATE); return { ch: [0, 1].map(i => b.getChannelData(i).slice(s, s + n)), sr: RATE };
}
/** One track through its own effects, at unity volume and centre pan. */
export const renderTrack = (p: Project, t: Track, o: RenderOpt = {}) => render({ ...p, tracks: p.tracks.map(x => (x.id === t.id ? { ...x, vol: 0, pan: 0, line: undefined, mute: false, solo: false, parent: null, frozen: null } : { ...x, solo: false })) }, { ...o, only: new Set([t.id]), noMaster: true });
export async function encode(r: { ch: Float32Array[]; sr: number }, f: { type: 'wav' | 'mp3'; sr: number; bits: 16 | 24 | 32; kbps: number }, prog?: (p: number) => void): Promise<Blob> {
  let ch = r.ch; if (f.sr !== r.sr) ch = await dsp('resample', { ch, ratio: r.sr / f.sr }); return f.type === 'wav' ? new Blob([(await dsp('wav', { ch, sr: f.sr, bits: f.bits })) as any], { type: 'audio/wav' }) : new Blob([(await dsp('mp3', { ch, sr: f.sr, kbps: f.kbps }, prog)) as any], { type: 'audio/mpeg' });
}
/** Minimal store-only ZIP, enough for stems and backups. */
const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; } return t; })();
const crc = (u: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export async function zip(files: { name: string; data: Blob }[]): Promise<Blob> {
  const out: BlobPart[] = [], cen: BlobPart[] = [], enc = new TextEncoder(); let off = 0, cs = 0; for (const f of files) { const n = enc.encode(f.name), k = crc(new Uint8Array(await f.data.arrayBuffer())), h = new DataView(new ArrayBuffer(30)), d = new DataView(new ArrayBuffer(46)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint32(14, k, true); h.setUint32(18, f.data.size, true); h.setUint32(22, f.data.size, true); h.setUint16(26, n.length, true); d.setUint32(0, 0x02014b50, true); d.setUint16(4, 20, true); d.setUint16(6, 20, true); d.setUint16(8, 0x800, true); d.setUint32(16, k, true); d.setUint32(20, f.data.size, true); d.setUint32(24, f.data.size, true); d.setUint16(28, n.length, true); d.setUint32(42, off, true); out.push(h.buffer as ArrayBuffer, n as any, f.data); cen.push(d.buffer as ArrayBuffer, n as any); off += 30 + n.length + f.data.size; cs += 46 + n.length; }
  const e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cs, true); e.setUint32(16, off, true); return new Blob([...out, ...cen, e.buffer as ArrayBuffer], { type: 'application/zip' });
}
export async function unzip(b: Blob): Promise<Map<string, Blob>> {
  const tail = new DataView(await b.slice(Math.max(0, b.size - 66000)).arrayBuffer()); let e = tail.byteLength - 22; while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error('This is not a SoundPop backup file.'); const n = tail.getUint16(e + 10, true), cs = tail.getUint32(e + 12, true), co = tail.getUint32(e + 16, true), c = new DataView(await b.slice(co, co + cs).arrayBuffer()), dec = new TextDecoder(), m = new Map<string, Blob>(); let o = 0;
  for (let i = 0; i < n; i++) { if (c.getUint16(o + 10, true) !== 0) throw new Error('This backup was re-compressed by another program. Use the original file.'); const sz = c.getUint32(o + 20, true), nl = c.getUint16(o + 28, true), x = c.getUint16(o + 30, true) + c.getUint16(o + 32, true), at = c.getUint32(o + 42, true), name = dec.decode(new Uint8Array(c.buffer, o + 46, nl)), lh = new DataView(await b.slice(at, at + 30).arrayBuffer()), st = at + 30 + lh.getUint16(26, true) + lh.getUint16(28, true); m.set(name, b.slice(st, st + sz)); o += 46 + nl + x; } return m;
}
export async function saveFile(blob: Blob, name: string) {
  const cl = (window as any).claude; if (cl?.use) { const d = await cl.use('downloads'); if (!d) throw new Error('Downloads are not available in this preview. Open the public SoundPop link instead.'); await d.save({ filename: name, data: blob }); return; }
  const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
}
export const safeName = (s: string) => s.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().slice(0, 80) || 'SoundPop';
