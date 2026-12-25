import type { Ops } from '../worker/dsp.worker.ts';
import W from '../worker/dsp.worker.ts?worker';
type Job = { ok: (v: any) => void; no: (e: Error) => void; p?: (v: number) => void };
const N = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 2)), pool: { w: Worker; load: number }[] = [], jobs = new Map<number, Job & { slot: number }>(); let id = 0;
function spawn(i: number) { const w = new W(); w.onmessage = e => { const { id, r, e: er, p } = e.data, j = jobs.get(id); if (!j) return; if (p !== undefined) return j.p?.(p); jobs.delete(id); pool[j.slot].load--; er ? j.no(new Error(er)) : j.ok(r); }; w.onerror = () => { for (const [k, j] of jobs) if (j.slot === i) { jobs.delete(k); j.no(new Error('Audio processing stopped unexpectedly. The file may be too large for this device.')); } pool[i] = { w: spawn(i), load: 0 }; }; return w; }
/** Run a DSP operation on the least busy worker. */
export function dsp<K extends keyof Ops>(op: K, arg: Parameters<Ops[K]>[0], p?: (v: number) => void): Promise<Awaited<ReturnType<Ops[K]>>> {
  if (pool.length < N) pool.push({ w: spawn(pool.length), load: 0 }); let s = 0; for (let i = 1; i < pool.length; i++) if (pool[i].load < pool[s].load) s = i; pool[s].load++;
  return new Promise((ok, no) => { const k = ++id; jobs.set(k, { ok, no, p, slot: s }); pool[s].w.postMessage({ id: k, op, arg }); });
}
