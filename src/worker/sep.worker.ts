/** Runs the voice separation network on this device. Songs are never uploaded: only the network itself is downloaded, once. */
import * as ort from 'onnxruntime-web/webgpu';
import wasm from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm?url';
import { MDX, separateVoice } from '../dsp/mdx.ts';
const FILES = ['voice-a9e034fe-1.bin', 'voice-a9e034fe-2.bin'], SIZE = 33410656, say = (m: any, t: Transferable[] = []) => (self as any).postMessage(m, t);
ort.env.wasm.wasmPaths = { wasm }; ort.env.wasm.numThreads = 1; ort.env.logLevel = 'error';
async function model(base: string) {
  let box: Cache | null = null; try { box = await caches.open('soundpop-models'); } catch { /* no storage here, so it is fetched each time */ } let got = 0; const parts: Uint8Array[] = [];
  for (const f of FILES) { const u = new URL('models/' + f, base).href, hit = await box?.match(u); if (hit) { const b = new Uint8Array(await hit.arrayBuffer()); parts.push(b); got += b.length; continue; }
    const r = await fetch(u); if (!r.ok || !r.body) throw new Error('The separation AI could not be downloaded. Check your connection and try again.'); const rd = r.body.getReader(), bits: Uint8Array[] = []; for (;;) { const { done, value } = await rd.read(); if (done) break; bits.push(value); got += value.length; say({ stage: 'load', v: Math.min(1, got / SIZE) }); } const b = new Uint8Array(bits.reduce((n, x) => n + x.length, 0)); let k = 0; for (const x of bits) { b.set(x, k); k += x.length; } parts.push(b); try { await box?.put(u, new Response(b)); } catch { /* storage is full */ } }
  const all = new Uint8Array(got); let k = 0; for (const p of parts) { all.set(p, k); k += p.length; } if (got !== SIZE) { try { await caches.delete('soundpop-models'); } catch { /* nothing stored */ } throw new Error('The separation AI did not download completely. Try again.'); } return all;
}
self.onmessage = async (e: MessageEvent) => {
  const { ch, base, gpu } = e.data as { ch: Float32Array[]; base: string; gpu: boolean };
  try {
    const bytes = await model(base); say({ stage: 'start' }); const open = (ep: string) => ort.InferenceSession.create(bytes, { executionProviders: [ep], graphOptimizationLevel: 'all' }); let on = 'wasm', S: ort.InferenceSession | null = null;
    if (gpu && (navigator as any).gpu) { try { const a = await (navigator as any).gpu.requestAdapter({ powerPreference: 'high-performance' }); if (a && !a.info?.isFallbackAdapter) { S = await open('webgpu'); on = 'webgpu'; } } catch { S = null; on = 'wasm'; } }
    S ??= await open('wasm'); const go = async (s: ort.InferenceSession, x: Float32Array) => { const o = await s.run({ input: new ort.Tensor('float32', x, [1, 4, MDX.bins, MDX.frames]) }), y = (await o.output.getData()) as Float32Array; o.output.dispose(); for (let i = 0; i < y.length; i += 997) if (!Number.isFinite(y[i])) throw new Error('bad numbers'); return y; };
    say({ stage: 'run', on }); const t0 = performance.now(), out = await separateVoice(ch, async x => { try { return await go(S!, x); } catch (err) { if (on === 'wasm') throw err; on = 'wasm'; S = await open('wasm'); say({ stage: 'run', on }); return go(S, x); } }, (d, of) => say({ stage: 'step', v: d / of, left: ((performance.now() - t0) / d) * (of - d) }));
    say({ out, on }, out.map(x => x.buffer as ArrayBuffer));
  } catch (err: any) { say({ error: /memory|alloc|bad_alloc|RangeError/i.test(String(err)) ? 'This device ran out of memory. Try a shorter clip, or use the quick split.' : String(err?.message ?? err) }); }
};
