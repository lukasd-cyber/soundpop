import { chromium } from 'playwright'; const out = process.argv[2] ?? '/tmp/shots'; import fs from 'node:fs'; fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'chromium', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] }), c = await b.newContext({ viewport: { width: 1600, height: 900 } }), p = await c.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
const U = 'http://localhost:4173/?e2e'; await p.goto(U); await p.waitForFunction(() => window.sp); await p.waitForTimeout(500); await p.screenshot({ path: out + '/landing.png' });
await p.click('text=Open the demo song'); await p.waitForSelector('.lanes canvas'); await p.waitForTimeout(1800); await p.screenshot({ path: out + '/studio.png' });
for (const n of ['AutoTune', 'Effects', 'Mix']) { await p.click(`.rail >> text="${n}"`); await p.waitForTimeout(300); await p.screenshot({ path: `${out}/p-${n}.png` }); }
console.log(errs); await b.close();
