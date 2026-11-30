// Builds walkthrough/sample-input from the live editor (default closet + windows).
// Local only: the static server answers auth.js / index-init.js with the login redirect skipped
// so a headless browser can run the same room code. The shipped app still requires login.
//   node walkthrough/tools/export-sample.mjs
import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = path.join(root, 'walkthrough', 'sample-input');
const chrome = process.env.CHROME || '/usr/local/bin/google-chrome';

const types = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream', '.svg': 'image/svg+xml', '.woff2': 'font/woff2'
};

function patch(urlPath, body) {
  let text = body.toString('utf8');
  const isHtml = urlPath === '/' || urlPath.endsWith('/index.html');
  if (isHtml) {
    text = text.replaceAll("window.location.replace('login.html');", 'void 0;');
  }
  if (urlPath.endsWith('/auth.js')) {
    text = text.replace(
      "if (!loggedIn) { window.location.href = 'login.html'; return false; }",
      'if (!loggedIn) { return true; }'
    );
  }
  if (urlPath.includes('index-init.js')) {
    text = text.replace(
      `if (subStatus && !subStatus.active) {
            // Trial expired or subscription inactive — projects.html shows the paywall
            window.location.href = 'projects.html';
            return;
        }`,
      'if (false && subStatus && !subStatus.active) { return; }'
    );
  }
  return Buffer.from(text);
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  let file = path.join(root, urlPath === '/' ? 'index.html' : urlPath);
  if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, (err, body) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    const ext = path.extname(file);
    const data = (ext === '.js' || ext === '.html') ? patch(urlPath, body) : body;
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
console.log('serving', port);

function loadPuppeteer() {
  const tries = [import.meta.url, '/tmp/pw/package.json'];
  for (const from of tries) {
    try { return createRequire(from)('puppeteer-core'); } catch (e) { /* next */ }
  }
  throw new Error('Install puppeteer-core (npm i puppeteer-core) to rebuild the sample.');
}
const puppeteer = loadPuppeteer();
const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
});
const page = await browser.newPage();
page.setDefaultTimeout(120000);
await page.evaluateOnNewDocument(() => { try { localStorage.clear(); } catch (e) {} });
page.on('console', msg => {
  const t = msg.text();
  if (/error|walkthrough|export3d|fail/i.test(t)) console.log('PAGE', t);
});
page.on('pageerror', err => console.log('PAGEERROR', err.message));
await page.goto('http://127.0.0.1:' + port + '/index.html', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.cabinetGroup && window.cabinetGroup.children && window.cabinetGroup.children.length > 0, { timeout: 90000 });
await page.waitForFunction(() => window._woodFloorTex && window._woodFloorRoughTex && window._wallPlasterNormalTex, { timeout: 60000 });
console.log('cabinet ready');

const result = await page.evaluate(async () => {
  window._roomWidth = 520;
  window._roomDepth = 420;
  window._roomHeight = 270;
  window._roomVisible = true;
  window._room3dPref = true;
  window._roomFloorStyle = { kind: 'parquet', tone: 'oak', finish: 'concrete', size: '60x120', gloss: 'glossy' };
  window._roomWallColor = { hex: '#f4f1eb', name: 'warm white' };
  window._roomWindows = [
    { id: 'room-win-1', wall: 'left', t: 0.62, width: 180, height: 150, sill: 85 },
    { id: 'room-win-2', wall: 'right', t: 0.42, width: 120, height: 130, sill: 90 }
  ];
  window._roomWindowSeq = 2;
  window._roomDoor = { wall: 'front', t: 0.72, width: 90, height: 210, hinge: 'left', swing: 'in', visible: true };
  window._nightstandVisible = true;
  window._nightstandPos = { x: 150, z: 180 };
  window._roomDeskVisible = true;
  window._roomDeskPos = { x: -90, z: 230 };
  if (typeof buildCabinet === 'function') buildCabinet();
  const built = await window._buildWalkthroughExport();
  const u8 = new Uint8Array(built.glb);
  let bin = '';
  const step = 0x2000;
  for (let i = 0; i < u8.length; i += step) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, Math.min(i + step, u8.length)));
  }
  const parts = window._export3DDebug.collectRoom();
  const dxf = window._export3DDebug.dxf(parts);
  const objFiles = await window._export3DDebug.obj(parts, 'room');
  const daeFiles = await window._export3DDebug.dae(parts, 'room');
  const mtl = objFiles.find(f => f.name.endsWith('.mtl'));
  const dae = daeFiles.find(f => f.name.endsWith('.dae'));
  const checks = {
    parts: parts.length,
    dxf: dxf.includes('3DFACE') && dxf.includes('Room'),
    obj: !!(mtl && String(mtl.data).includes('Kd ') && String(mtl.data).includes('newmtl')),
    dae: !!(dae && String(dae.data).includes('lambert') && String(dae.data).includes('library_geometries'))
  };
  return {
    b64: btoa(bin),
    lighting: built.lighting,
    summary: built.summary,
    checks
  };
});

if (!result.checks.dxf || !result.checks.obj || !result.checks.dae) {
  console.error('EXISTING EXPORT CHECK FAILED', result.checks);
  process.exitCode = 1;
} else {
  console.log('existing OBJ/DAE/DXF ok', result.checks);
}
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'room.glb'), Buffer.from(result.b64, 'base64'));
fs.writeFileSync(path.join(outDir, 'lighting.json'), JSON.stringify(result.lighting, null, 2));
console.log('wrote', outDir, 'glb', result.summary, 'bytes', Buffer.from(result.b64, 'base64').length);
await browser.close();
server.close();
