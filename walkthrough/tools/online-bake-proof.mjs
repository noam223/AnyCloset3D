// Proves editor → bake API → walk page. Auth redirects are stripped only on this local server.
import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const api = process.env.BAKE_API || 'http://127.0.0.1:8790';
const chrome = process.env.CHROME || '/usr/local/bin/google-chrome';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

function patch(urlPath, body) {
  let text = body.toString('utf8');
  if (urlPath === '/' || urlPath.endsWith('/index.html')) text = text.replaceAll("window.location.replace('login.html');", 'void 0;');
  if (urlPath.endsWith('/auth.js')) text = text.replace("if (!loggedIn) { window.location.href = 'login.html'; return false; }", 'if (!loggedIn) { return true; }');
  if (urlPath.includes('index-init.js')) {
    text = text.replace(/if \(subStatus && !subStatus\.active\) \{[\s\S]*?return;\s*\}/, 'if (false) { return; }');
  }
  return Buffer.from(text);
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  const file = path.join(root, urlPath === '/' ? 'index.html' : urlPath);
  if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, (err, body) => {
    if (err) { res.writeHead(404); res.end(); return; }
    const ext = path.extname(file);
    const data = (ext === '.js' || ext === '.html') ? patch(urlPath, body) : body;
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
console.log('editor', port, 'api', api);

const puppeteer = createRequire('/tmp/pw/package.json')('puppeteer-core');
const browser = await puppeteer.launch({
  executablePath: chrome, headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
});
const page = await browser.newPage();
page.setDefaultTimeout(120000);
await page.evaluateOnNewDocument(() => { try { localStorage.clear(); } catch (e) {} });
page.on('pageerror', e => console.log('PAGEERROR', e.message.slice(0, 300)));
await page.goto('http://127.0.0.1:' + port + '/index.html?bakeApi=' + encodeURIComponent(api), { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.cabinetGroup && window.cabinetGroup.children && window.cabinetGroup.children.length > 0, { timeout: 90000 });
await page.waitForFunction(() => window._woodFloorTex && window._woodFloorRoughTex && window._wallPlasterNormalTex, { timeout: 60000 });
const checks = await page.evaluate(async () => {
  window._roomWidth = 520; window._roomDepth = 420; window._roomHeight = 270;
  window._roomVisible = true; window._room3dPref = true;
  window._roomFloorStyle = { kind: 'parquet', tone: 'oak', finish: 'concrete', size: '60x120', gloss: 'glossy' };
  window._roomWallColor = { hex: '#f4f1eb', name: 'warm white' };
  window._roomWindows = [
    { id: 'room-win-1', wall: 'left', t: 0.62, width: 180, height: 150, sill: 85 },
    { id: 'room-win-2', wall: 'right', t: 0.42, width: 120, height: 130, sill: 90 }
  ];
  window._roomWindowSeq = 2;
  window._roomDoor = { wall: 'front', t: 0.72, width: 90, height: 210, hinge: 'left', swing: 'in', visible: true };
  window._nightstandVisible = true; window._nightstandPos = { x: 150, z: 180 };
  window._roomDeskVisible = true; window._roomDeskPos = { x: -90, z: 230 };
  if (typeof buildCabinet === 'function') buildCabinet();
  const parts = window._export3DDebug.collectRoom();
  const dxf = window._export3DDebug.dxf(parts);
  const objFiles = await window._export3DDebug.obj(parts, 'room');
  const mtl = objFiles.find(f => f.name.endsWith('.mtl'));
  return { parts: parts.length, dxf: dxf.includes('3DFACE'), obj: !!(mtl && String(mtl.data).includes('Kd ')) };
});
console.log('export still works', checks);
if (!checks.dxf || !checks.obj) process.exit(1);
await page.evaluate(() => window._openWalkthroughDialog());
await page.waitForSelector('#walk-online');
await page.click('#walk-online');
console.log('clicked online bake');
const deadline = Date.now() + 50 * 60 * 1000;
let last = '';
while (Date.now() < deadline) {
  const url = page.url();
  if (url.includes('walkthrough.html') && url.includes('base=')) {
    console.log('WALK_URL', url);
    await page.waitForFunction(() => window.__ready === true, { timeout: 120000 }).catch(e => console.log('walk wait', e.message));
    await new Promise(r => setTimeout(r, 800));
    fs.mkdirSync('/tmp/online-proof', { recursive: true });
    await page.screenshot({ path: '/tmp/online-proof/walk-opened.png' });
    console.log('opened walk');
    break;
  }
  const status = await page.$eval('#walk-status', e => e.textContent).catch(() => '');
  if (status && status !== last) { console.log('STATUS', status); last = status; }
  await new Promise(r => setTimeout(r, 15000));
}
if (!page.url().includes('walkthrough.html')) {
  console.log('DID_NOT_OPEN', page.url(), last);
  process.exitCode = 1;
}
await browser.close();
server.close();
