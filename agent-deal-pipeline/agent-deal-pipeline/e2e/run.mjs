/* The core flow on a phone-sized screen, against the real worker and a real local database:
   import a spreadsheet, see what needs attention, act on it, refresh, restart the server, open on a second device. */
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const state = mkdtempSync(join(tmpdir(), 'deals-e2e-')), PORT = 8799, URL_ = process.env.E2E_URL || `http://127.0.0.1:${PORT}/`, local = !process.env.E2E_URL;
const wrangler = ['node_modules/wrangler/bin/wrangler.js'], step = m => console.log('ok - ' + m);
let server;
async function start() {
  server = spawn('node', [...wrangler, 'dev', '--port', PORT, '--ip', '127.0.0.1', '--persist-to', state], { stdio: 'ignore', env: { ...process.env, CI: '1' } });
  for (let i = 0; i < 120; i++) { try { if ((await fetch(URL_ + 'api/health')).ok) return; } catch {} await new Promise(r => setTimeout(r, 500)); }
  throw new Error('The local server did not start.');
}
const stop = () => new Promise(r => { if (!server) return r(); server.once('exit', r); server.kill('SIGTERM'); });
if (local) await start();

const iso = n => { const d = new Date(); d.setDate(d.getDate() + n); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, '0')).join('-'); };
const csv = `Client,Address,Status,Next Step,Due,Closing Date,List Price\n"Reyes, Maria",1418 Alder Ct,Pending,Deliver earnest money,${iso(-1)},${iso(20)},"$438,000"\nTom Hart,77 Mill Pond Rd,Active,Send new listings,${iso(0)},,410k\nTom Hart,77 Mill Pond Road,Active,,,,\nNora Quinn,118 Larkspur Way,Prospect,,,,\n`;
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
let code = 0;
try {
  const page = await (await browser.newContext(phone)).newPage(), errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.goto(URL_); await page.waitForSelector('.start'); step('opens with no login');
  await page.click('.start [data-to=import]');
  await page.setInputFiles('#file', { name: 'deals.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.click('[data-a=impNext]'); assert.ok(await page.isDisabled('[data-a=impGo]')); step('import waits for a decision on the duplicate');
  await page.click('[data-a=dup][data-k=skip]'); await page.click('[data-a=impGo]'); await page.click('[data-a=impDone][data-to=today]'); await page.waitForSelector('.first');
  assert.match(await page.innerText('h1'), /2 deals need attention/); assert.match(await page.innerText('.first'), /Deliver earnest money/); step('Today puts the overdue item first');
  const saved = page.waitForResponse(r => r.url().includes('/api/docs') && r.request().method() === 'POST' && r.ok());
  await page.click('.first [data-a=done]'); await saved;
  await page.reload(); await page.waitForSelector('.first'); assert.match(await page.innerText('h1'), /1 deal needs attention/); step('a completed task survives a refresh');
  if (local) { await stop(); await start(); await page.reload(); await page.waitForSelector('.first'); assert.match(await page.innerText('.first'), /Send new listings/); step('data survives a server restart'); }
  await page.click('#tabs a >> nth=1'); await page.click('[data-a=tab][data-i="1"]'); await page.click('[data-a=stageSheet]');
  const moved = page.waitForResponse(r => r.request().method() === 'POST' && r.ok()); await page.click('[data-a=setSt][data-k="Offer"]'); await moved; step('a deal changes stage from a phone');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); step('no sideways scrolling');
  const link = await page.evaluate(() => DealStore.link()), other = await (await browser.newContext(phone)).newPage();
  await other.goto(link); await other.waitForSelector('.first'); assert.match(await other.innerText('.first'), /Send new listings/); step('the private link opens the same deals on a second device');
  const stranger = await (await browser.newContext(phone)).newPage(); await stranger.goto(URL_); await stranger.waitForSelector('.start'); step('a new visitor cannot see those deals');
  assert.deepEqual(errors, []); step('no page errors');
} catch (e) { console.error('not ok -', e); code = 1; } finally { await browser.close(); await stop(); }
process.exit(code);
