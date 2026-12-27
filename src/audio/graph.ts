/** The mixer. Live playback and export build exactly the same graph, so what you hear is what you get.
 *  Order per track: clip gain and fades > AutoTune > effects > volume > pan > folder > master effects > mastering > master volume. */
import { audible, barSec, beatSec, clipEnd } from '../core/project.ts';
import { dbGain, type Clip, type LinePt, type FxInst, type Project, type Track } from '../core/types.ts';
import { lineAt, lineSteps } from '../core/line.ts';
import { assets, clipKey } from './assets.ts';
import { drumBuffer, PADPAN } from './drums.ts';
import { buildFx, buildMastering, fullParams, fxSig, followsTempo, kernelNode, type FxNode } from './fx.ts';
import { instReady, playNote, prepInst } from './instruments.ts';
export interface Handle { t: string; end: number; kill(fade?: number): void }
/** A track's finished sound, made ahead of time */
export interface Ahead { parts: { at: number; buf: AudioBuffer }[]; key: unknown[]; bytes: number }
interface Chain { ports: MessagePort[]; sig: string; nodes: { id: string; n: FxNode; key?: string; ports?: MessagePort[] }[]; tune: FxNode | null; latency: number }
export class TrackNode {
  in: GainNode; post: GainNode; vol: GainNode; /** follows the volume line */ ride: GainNode; private sway: ConstantSourceNode | null = null; pan: StereoPannerNode; an: AnalyserNode | null = null; /** what the live effects feed */ wet: GainNode; /** what the finished sound feeds */ pre: GainNode; ahead: Ahead | null = null; /** both exist while one fades into the other */ both = false; private eyes = false; chain: Chain = { ports: [], sig: '', nodes: [], tune: null, latency: 0 }; out: AudioNode | null = null; meters = new Map<string, number[]>(); private lastFx?: FxInst[]; private lastTune?: any; private bpm = 0;
  constructor(private g: MixGraph, public id: string) { const c = g.c; this.in = c.createGain(); this.post = c.createGain(); this.vol = c.createGain(); this.ride = c.createGain(); this.pan = c.createStereoPanner(); /* always stereo into the panner: a mono input would otherwise play 3 dB quieter than the same track with an effect on it */ this.vol.channelCount = 2; this.vol.channelCountMode = 'explicit'; this.post.connect(this.vol).connect(this.ride).connect(this.pan); if (g.live) { this.an = c.createAnalyser(); this.an.fftSize = 512; this.pan.connect(this.an); } this.wet = c.createGain(); this.pre = c.createGain(); this.wet.connect(this.post); this.pre.connect(this.post); this.in.connect(this.wet); }
  /** Switch between live effects and the finished sound, at once or with a short crossfade at `when`. */
  use(a: Ahead | null, when?: number) { this.ahead = a; const n = this.g.c.currentTime; for (const [P, v] of [[this.wet.gain, a ? 0 : 1], [this.pre.gain, a ? 1 : 0]] as const) { P.cancelScheduledValues(0); if (when === undefined) P.setValueAtTime(v, n); else { P.setValueAtTime(1 - v, n); P.setValueAtTime(1 - v, when); P.linearRampToValueAtTime(v, when + 0.02); } } }
  /** Level readings cost time, so effects only send them while they are on screen. */
  watch(on: boolean) { if (on !== this.eyes) { this.eyes = on; this.chain.ports.forEach(p => p.postMessage({ watch: on })); } }
  sync(t: Track, on: boolean, bpm: number, dest: AudioNode) {
    const { c, live } = this.g, fz = !!t.frozen || (!!this.ahead && !this.both), fx = fz ? [] : t.fx.filter(f => f.on), tune = !fz && t.tune.on && t.type !== 'folder' && t.type !== 'drum', sig = `${this.g.liveTrack === t.id ? 'L' : ''}${tune ? 'T' + t.tune.range : ''}|${fx.map(f => f.id + fxSig(f)).join(',')}`;
    if (sig !== this.chain.sig || (bpm !== this.bpm && fx.some(followsTempo))) this.rebuild(t, fx, tune, sig, bpm);
    else { if (tune && t.tune !== this.lastTune) this.chain.tune!.set(t.tune as any); if (t.fx !== this.lastFx) for (const f of fx) { const p = this.lastFx?.find(q => q.id === f.id); if (p !== f && p?.p !== f.p) this.chain.nodes.find(n => n.id === f.id)?.n.set(fullParams(f)); } }
    this.lastFx = t.fx; this.lastTune = t.tune; this.bpm = bpm; const v = on ? dbGain(t.vol) : 0; if (live) { this.vol.gain.setTargetAtTime(v, c.currentTime, 0.012); this.pan.pan.setTargetAtTime(t.pan, c.currentTime, 0.012); } else { this.vol.gain.value = v; this.pan.pan.value = t.pan; }
    if (dest !== this.out) { if (this.out) try { this.pan.disconnect(this.out); } catch { /* already gone */ } this.pan.connect(dest); this.out = dest; }
  }
  private rebuild(t: Track, fx: FxInst[], tune: boolean, sig: string, bpm: number) {
    // effects that did not change keep running, tails and all; only what is new gets built
    const { c, transport } = this.g, old = this.chain, live = this.g.liveTrack === t.id, env = () => ({ bpm, transport, live, ports: [] as MessagePort[], watch: this.eyes }), keep = new Map(old.nodes.map(x => [x.key, x])); this.in.disconnect(); old.tune?.out.disconnect(); for (const x of old.nodes) x.n.out.disconnect();
    const te = env(), T = tune ? kernelNode(c, 'tune', { ...t.tune }, te, 0.3) : null, nodes = fx.map(f => { const key = `${f.id}${fxSig(f)}|${live}|${followsTempo(f) ? bpm : ''}`, had = keep.get(key); if (had) { keep.delete(key); had.n.set(fullParams(f)); return had; } const e = env(); return { id: f.id, n: buildFx(c, f, e), key, ports: e.ports }; }); let cur: AudioNode = this.in, lat = 0;
    for (const n of [...(T ? [T] : []), ...nodes.map(x => x.n)]) { cur.connect(n.in); cur = n.out; lat += n.latency; } cur.connect(this.wet); if (T) T.onMeter = m => this.meters.set('tune', m); for (const x of nodes) x.n.onMeter = m => this.meters.set(x.id, m);
    this.chain = { ports: [...te.ports, ...nodes.flatMap(x => x.ports ?? [])], sig, nodes, tune: T, latency: lat }; for (const x of keep.values()) x.n.kill(); old.tune?.kill();
  }
  /** Follow the volume and pan lines from a to b. `first` starts afresh, otherwise it carries on from the last call. */
  follow(t: Track, a: number, b: number, at: (p: number) => number, first: boolean, late: number) {
    const c = this.g.c, now = this.g.live ? c.currentTime + 0.002 : 0, T = (x: number) => Math.max(now, at(x) - late), run = (P: AudioParam, p: LinePt[] | undefined, unit: number, conv: (v: number) => number, idle: number) => { if (!p?.length) { if (first) { P.cancelScheduledValues(0); P.setValueAtTime(idle, T(a)); } return; } const s = T(a); if (first) { P.cancelScheduledValues(s); P.setValueAtTime(conv(lineAt(p, a)), s); } for (const [x, v] of lineSteps(p, a, b, unit)) { const w = T(x); if (w > s) P.linearRampToValueAtTime(conv(v), w); } };
    run(this.ride.gain, t.line?.vol, 1, dbGain, 1); if (t.line?.pan?.length && !this.sway) { this.sway = c.createConstantSource(); this.sway.offset.value = 0; this.sway.connect(this.pan.pan); this.sway.start(0); } if (this.sway) run(this.sway.offset, t.line?.pan, 3, v => v, 0);
  }
  /** Stay at the level reached, so nothing jumps when playback stops. */
  rest() { const n = this.g.c.currentTime; for (const P of [this.ride.gain, this.sway?.offset]) if (P) { const v = P.value; P.cancelScheduledValues(0); P.setValueAtTime(v, n); } }
  kill() { try { this.sway?.stop(); } catch { /* not started */ } this.sway?.disconnect(); this.chain.nodes.forEach(x => x.n.kill()); this.chain.tune?.kill(); [this.in, this.wet, this.pre, this.post, this.vol, this.ride, this.pan].forEach(n => n.disconnect()); }
}
export class MixGraph {
  tracks = new Map<string, TrackNode>(); master: GainNode; mpost: GainNode; mvol: GainNode; out: AudioNode; an: AnalyserNode[] = []; mchain: { sig: string; nodes: { id: string; n: FxNode }[]; m: FxNode | null; latency: number } = { sig: '-', nodes: [], m: null, latency: 0 }; transport: any = null; p!: Project; /** track the singer is hearing themselves through, which gets the low-delay AutoTune */ liveTrack: string | null = null; meters = new Map<string, number[]>();
  constructor(public c: BaseAudioContext, public live: boolean, dest: AudioNode, public opt: { noMaster?: boolean } = {}) { this.master = c.createGain(); this.mpost = c.createGain(); this.mvol = c.createGain(); this.mpost.connect(this.mvol).connect(dest); this.out = this.mvol; if (live) { const s = c.createChannelSplitter(2); this.mvol.connect(s); this.an = [0, 1].map(i => { const a = c.createAnalyser(); a.fftSize = 1024; s.connect(a, i); return a; }); } }
  sync(p: Project, only?: Set<string>) {
    this.p = p; const on = audible(p), ids = new Set(p.tracks.map(t => t.id)); for (const [id, n] of this.tracks) if (!ids.has(id)) { n.kill(); this.tracks.delete(id); }
    for (const t of p.tracks) if (!this.tracks.has(t.id) && (!only || only.has(t.id))) this.tracks.set(t.id, new TrackNode(this, t.id));
    for (const t of p.tracks) { const n = this.tracks.get(t.id); if (!n) continue; const par = t.parent ? this.tracks.get(t.parent) : undefined; n.sync(t, on.has(t.id), p.bpm, par ? par.in : this.master); }
    const fx = this.opt.noMaster ? [] : p.master.fx.filter(f => f.on), ms = !this.opt.noMaster && p.master.mastering.on, sig = `${this.liveTrack ? 'L' : ''}${ms}|${fx.map(f => f.id + fxSig(f)).join()}|${fx.some(followsTempo) ? p.bpm : ''}`;
    if (sig !== this.mchain.sig) { const o = this.mchain; this.master.disconnect(); const e = { bpm: p.bpm, transport: this.transport, live: !!this.liveTrack, watch: this.live }, nodes = fx.map(f => ({ id: f.id, n: buildFx(this.c, f, e) })), m = ms ? buildMastering(this.c, p.master.mastering.p, e) : null; let cur: AudioNode = this.master, lat = 0; for (const n of [...nodes.map(x => x.n), ...(m ? [m] : [])]) { cur.connect(n.in); cur = n.out; lat += n.latency; } cur.connect(this.mpost); if (m) m.onMeter = v => this.meters.set('master', v); this.mchain = { sig, nodes, m, latency: lat }; o.nodes.forEach(x => x.n.kill()); o.m?.kill(); }
    else { this.mchain.m?.set(p.master.mastering.p); for (const f of fx) this.mchain.nodes.find(n => n.id === f.id)?.n.set(fullParams(f)); }
    const v = this.opt.noMaster ? 1 : dbGain(p.master.vol); if (this.live) this.mvol.gain.setTargetAtTime(v, this.c.currentTime, 0.012); else this.mvol.gain.value = v;
  }
  /** Seconds of processing delay between a track's input and the mix bus. Clips are started this much early. */
  latency(id: string | null): number { let s = 0, g = 0; while (id && g++ < 60) { const n = this.tracks.get(id); if (!n) break; s += n.chain.latency; id = this.p.tracks.find(t => t.id === id)?.parent ?? null; } return s; }
  setTransport(playing: boolean, ctx0: number, pos0: number, bpm: number) {
    this.transport = { playing, ctx0, pos0, bpm }; const tell = (nodes: { n: FxNode }[], end: number, tune = 0) => { let b = tune; for (const { n } of nodes) { n.transport?.({ playing, ctx0: ctx0 - end + b, pos0, bpm }); b += n.latency; } };
    for (const [id, t] of this.tracks) if (t.chain.nodes.length) tell(t.chain.nodes, this.latency(id), t.chain.tune?.latency ?? 0); tell(this.mchain.nodes, 0);
  }
  /** Start everything that sounds between two project times. `first` also picks up clips already under way at `a`. */
  schedule(a: number, b: number, stopAt: number, first: boolean, at: (pos: number) => number, need?: Set<string>, only?: Set<string>, clips?: Set<string>): Handle[] {
    const p = this.p, H: Handle[] = [], bt = beatSec(p); if (!clips) this.follow(a, b, at, first, only); for (const c of p.clips) {
      if (c.muted || (clips && !clips.has(c.id)) || (only && !only.has(c.track)) || c.start >= b || clipEnd(c) <= a) continue; const fresh = c.start >= a, tn = this.tracks.get(c.track), t = p.tracks.find(x => x.id === c.track); if (!tn || !t || t.frozen || tn.ahead) continue; const L = this.latency(c.track);
      if (c.kind === 'audio') { if (fresh || first) { const h = this.audio(c, tn, L, fresh ? c.start : a, Math.min(clipEnd(c), stopAt), at); if (h) H.push(h); else need?.add(c.id); } continue; }
      if (c.kind === 'midi' && t.inst) { if (!instReady(t.inst)) { need?.add(c.id); prepInst(this.c, t.inst).catch(() => {}); continue; } const g = dbGain(c.gain); for (const n of c.midi ?? []) { let s = c.start + (n.s - c.offset) * bt, l = n.l * bt; if (n.s < c.offset - 1e-6 || s >= clipEnd(c)) continue; if (s < a) { if (!first || s + l <= a + 0.05) continue; l -= a - s; s = a; } else if (s >= b) continue; l = Math.min(l, clipEnd(c) - s, stopAt - s); const v = playNote(this.c, tn.in, t.inst, n.p, Math.min(127, n.v * g), Math.max(at(s) - L, this.live ? this.c.currentTime : 0), Math.max(0.02, l)); if (v) H.push({ t: c.track, end: at(s + l) + 2, kill: () => v.stop(this.c.currentTime) }); } continue; }
      const pt = p.patterns.find(x => x.id === c.pattern); if (!pt) continue; const st = bt / pt.div, len = pt.steps * st, g = dbGain(c.gain); const k0 = Math.max(0, Math.floor((a - c.start) / st) - 1), k1 = Math.ceil((Math.min(b, clipEnd(c)) - c.start) / st);
      for (let k = k0; k < k1; k++) { const s = c.start + k * st + (k % 2 ? (pt.swing / 100) * st * 0.66 : 0); if (s < a - 1e-9 || s >= b || s >= clipEnd(c) - 1e-4) continue; for (const [pad, row] of Object.entries(pt.rows)) { const v = row[(k + Math.round(c.offset / st)) % pt.steps]; if (!v) continue; const n = this.hit(t.kit ?? 'pop', pad, v * g, at(s) - L, tn.in); H.push({ t: c.track, end: at(s) + 2, kill: () => { try { n.stop(); } catch { /* ended */ } } }); } } void len;
    }
    for (const [id, tn] of this.tracks) if (tn.ahead && (!only || only.has(id)) && !clips) for (const q of tn.ahead.parts) {
      const z = q.at + q.buf.duration; if (q.at >= b || z <= a || (q.at < a && !first)) continue; const pl = this.latency(this.p.tracks.find(t => t.id === id)?.parent ?? null), s = this.catchUp(Math.max(a, q.at), at, pl), e = Math.min(z, stopAt); if (e - s < 0.002) continue; const n = this.c.createBufferSource(), g = this.c.createGain(), w = Math.max(this.live ? this.c.currentTime + 0.001 : 0, at(s) - pl); n.buffer = q.buf; n.connect(g).connect(tn.pre); if (s > q.at) { g.gain.setValueAtTime(0, w); g.gain.linearRampToValueAtTime(1, w + 0.004); } if (e < z) { g.gain.setValueAtTime(1, w + Math.max(0.004, e - s - 0.004)); g.gain.linearRampToValueAtTime(0, w + e - s); }
      n.start(w, s - q.at, e - s); n.onended = () => g.disconnect(); H.push({ t: id, end: w + e - s + 0.5, kill: (f = 0.006) => { const x = this.c.currentTime; try { g.gain.cancelScheduledValues(0); g.gain.setTargetAtTime(0, x, f / 3); n.stop(x + f * 2); } catch { /* ended */ } } }); }
    for (const t of p.tracks) if (t.frozen && first && (!only || only.has(t.id)) && (!clips || clips.has(t.id))) { const b = assets.peek(t.frozen.assetId); if (!b) { need?.add(t.id); assets.load(t.frozen.assetId).catch(() => {}); continue; } const s = this.catchUp(Math.max(a, t.frozen.start), at, this.latency(t.id)), off = s - t.frozen.start; if (off < b.duration && s < stopAt) { const n = this.c.createBufferSource(); n.buffer = b; n.connect(this.tracks.get(t.id)!.in); n.start(Math.max(0, at(s) - this.latency(t.id)), off, stopAt - s); H.push({ t: t.id, end: Infinity, kill: () => { try { n.stop(); } catch { /* ended */ } n.disconnect(); } }); } }
    return H;
  }
  /** When the page was too busy to start something on time, join in further along instead of playing all of it late. */
  private catchUp(from: number, at: (pos: number) => number, lat: number) { if (!this.live) return from; const late = this.c.currentTime + 0.004 - (at(from) - lat); return late > 0 ? from + late : from; }
  /** Move every track's volume and pan along its lines. */
  follow(a: number, b: number, at: (pos: number) => number, first: boolean, only?: Set<string>) { for (const t of this.p.tracks) { const n = this.tracks.get(t.id); if (n && (!only || only.has(t.id)) && (first || t.line)) n.follow(t, a, b, at, first, this.latency(t.parent)); } }
  hit(kit: string, pad: string, v: number, when: number, dest: AudioNode) { const n = this.c.createBufferSource(), g = this.c.createGain(), pn = this.c.createStereoPanner(); n.buffer = drumBuffer(this.c, kit, pad); g.gain.value = Math.min(1.6, (v / 100) ** 1.3); pn.pan.value = PADPAN[pad] ?? 0; n.connect(g).connect(pn).connect(dest); n.start(Math.max(0, when)); n.onended = () => pn.disconnect(); return n; }
  private audio(c: Clip, tn: TrackNode, L: number, from: number, to: number, at: (p: number) => number): Handle | null {
    const buf = assets.playable(c); if (!buf) return null; from = this.catchUp(from, at, L); if (to - from <= 0.0005) return { t: c.track, end: 0, kill() {} }; let into = from - c.start, off = c.offset + into; if (off < 0) { from -= off; into -= off; off = 0; } const dur = Math.min(to - from, buf.duration - off); if (dur <= 0.0005) return { t: c.track, end: 0, kill() {} };
    const x = this.c, s = x.createBufferSource(), g = x.createGain(), when = Math.max(at(from) - L, this.live ? x.currentTime + 0.001 : 0), G = dbGain(c.gain); s.buffer = buf; s.connect(g);
    // seamless joins keep full level; bare edges get a tiny fade so they never click
    const k = clipKey(c), join = (o: Clip) => o.id !== c.id && o.track === c.track && o.kind === 'audio' && o.assetId === c.assetId && clipKey(o) === k, L0 = this.p.clips.some(o => join(o) && Math.abs(clipEnd(o) - c.start) < 0.002 && Math.abs(o.offset + o.dur - c.offset) < 0.002), R0 = this.p.clips.some(o => join(o) && Math.abs(o.start - clipEnd(c)) < 0.002 && Math.abs(c.offset + c.dur - o.offset) < 0.002);
    const fi = c.fadeIn > 0.001 ? c.fadeIn : L0 ? 0 : 0.002, fo = c.fadeOut > 0.001 ? c.fadeOut : R0 ? 0 : 0.003, env = (t: number) => { let e = 1; if (fi && t < fi) e = Math.sin((Math.max(0, t / fi) * Math.PI) / 2); if (fo && t > c.dur - fo) e *= Math.sin((Math.max(0, (c.dur - t) / fo) * Math.PI) / 2); return e * G; };
    const P = g.gain, end = into + dur, curve = (u: number, v: number) => { const n = 48, a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = env(u + ((v - u) * i) / (n - 1)); P.setValueCurveAtTime(a, when + u - into, Math.max(0.0005, v - u - 0.00002)); }, A = Math.min(end, fi), B = Math.max(into, c.dur - fo, A);
    if (into < A - 0.0005) curve(into, A); else P.setValueAtTime(env(into), when); if (B < end - 0.0005 && fo) { curve(B, end); } if (into > 0.001 && this.live) { /* starting mid-clip */ const d = x.createGain(); d.gain.setValueAtTime(0, when); d.gain.linearRampToValueAtTime(1, when + 0.004); g.connect(d); this.mutes(c, d, into, end, when, tn.in); } else this.mutes(c, g, into, end, when, tn.in);
    s.start(when, off, dur); s.onended = () => g.disconnect();
    return { t: c.track, end: when + dur + 1, kill: (f = 0.006) => { const n = x.currentTime; try { P.cancelScheduledValues(0); P.setTargetAtTime(0, n, f / 3); s.stop(n + f * 2); } catch { /* ended */ } } };
  }
  private mutes(c: Clip, src: AudioNode, into: number, end: number, when: number, dest: AudioNode) {
    if (!c.mutes?.length) { src.connect(dest); return; } const m = this.c.createGain(); src.connect(m).connect(dest); m.gain.setValueAtTime(1, when); const F = 0.012;
    for (const [a0, b0] of c.mutes) { const a = a0 - c.offset, b = b0 - c.offset; if (b <= into || a >= end) continue; const T = (t: number) => when + t - into; if (a > into + F) { m.gain.setValueAtTime(1, T(a)); m.gain.linearRampToValueAtTime(0, T(a + F)); } else m.gain.setValueAtTime(0, when); if (b < end) { m.gain.setValueAtTime(0, T(Math.max(into, b - F))); m.gain.linearRampToValueAtTime(1, T(b)); } }
  }
  destroy() { this.tracks.forEach(t => t.kill()); this.mchain.nodes.forEach(x => x.n.kill()); this.mchain.m?.kill(); this.mvol.disconnect(); }
}
export { barSec };
