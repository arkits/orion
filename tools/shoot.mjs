// Drives a page in Chromium with the real GPU and saves screenshots.
// Usage: node tools/shoot.mjs <url> <out-dir> <script.mjs>
// The script exports default async ({ page, shot, sleep }) => {}.
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const [url, out, script] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  channel: 'chromium',
  headless: true,
  args: [
    '--use-angle=metal',
    '--enable-gpu',
    '--ignore-gpu-blocklist',
    '--mute-audio',
    '--autoplay-policy=no-user-gesture-required',
  ],
});
const [w, h] = (process.env.SIZE ?? '1600x900').split('x').map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
const seen = new Set();
page.on('console', (m) => {
  const text = m.text();
  if (!['error', 'warning'].includes(m.type()) && !process.env.VERBOSE) return;
  if (seen.has(text)) return;
  seen.add(text);
  console.log(`[${m.type()}] ${text.slice(0, 1800)}`);
});
page.on('pageerror', (e) => console.log(`[pageerror] ${e.stack?.slice(0, 1500)}`));
await page.goto(url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name) => {
  await page.screenshot({ path: `${out}/${name}.jpg`, type: 'jpeg', quality: 88 });
  console.log(`shot ${name}`);
};
try {
  await (await import(resolve(script))).default({ page, shot, sleep });
} finally {
  await browser.close();
}
