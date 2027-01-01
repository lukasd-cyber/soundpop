/** Starting points for the formant shifter. Anything not listed goes back to its resting value. */
const Z = { formant: 0, pitch: 0, link: 0, mode: 0, note: 12, throat: 0, mouth: 0, reso: 0, breath: 0, bfrom: 100, wob: 0, sync: 3, rate: 1, shape: 0, loud: 0, follow: 0, spread: 0, tone: 0, drive: 0, mix: 100 };
const S = (n: string, x: Partial<typeof Z>) => ({ n, p: { ...Z, ...x } });
export const SIZES = [
  S('Deeper', { formant: -3 }), S('Brighter', { formant: 3 }), S('Giant', { formant: -7, pitch: -5, reso: 15 }), S('Kid', { formant: 4.5, pitch: 5 }), S('Chipmunk', { pitch: 9, link: 1 }), S('Slowed', { pitch: -3, link: 1 }),
  S('Hard tuned', { mode: 1, formant: 1.5 }), S('Robot', { mode: 2, note: 9, drive: 15 }), S('Whisper', { breath: 100, bfrom: 250 }), S('Breathy', { breath: 35, bfrom: 1800, tone: 10 }), S('Demon', { formant: -8, pitch: -12, drive: 35, spread: 45, mix: 85 }),
  S('Alien', { throat: -6, mouth: 6, reso: 55, pitch: 3, spread: 40 }), S('Nasal', { throat: 4, mouth: -2, reso: 45 }), S('Talking wobble', { wob: 6, sync: 6, shape: 0, reso: 30 }), S('Glitch steps', { wob: 8, sync: 7, shape: 5 }), S('Wide double', { spread: 80, mix: 100 }),
];
