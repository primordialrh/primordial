/* Primordial on Fly.io: one machine that
     - runs the sequencer (the world, the live Pons trade feed, and the daily on-chain seal) as a child process,
       restarting it if it ever exits;
     - serves the website (dist/) and the world's published data under /world/ from the persistent volume.
   Environment (Fly secrets): RPC_URL, SEQUENCER_KEY, RECORD, TOKEN, and optionally WORLD_START, ETH_USD_FEED.
   Nothing secret is ever served: /world/ exposes only world.json, feed day files, latest.json and the daily
   checkpoints and records. */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), { fork } = require('child_process');

const PORT = +process.env.PORT || 8080;
const CANON = (process.env.CANONICAL_HOST || '').toLowerCase();
const SITE = path.resolve(process.env.SITE_DIR || path.join(__dirname, '..', 'dist'));
const DATA = path.resolve(process.env.DATA_DIR || '/data/world');
fs.mkdirSync(DATA, { recursive: true });

// ---------- the sequencer ----------
let child = null, restarts = 0, lastStart = 0, status = 'starting';
function startSequencer() {
  if (process.env.NO_SEQUENCER) { status = 'disabled'; return; }
  const missing = ['RPC_URL', 'SEQUENCER_KEY', 'RECORD'].filter(k => !process.env[k]);
  if (missing.length) { status = 'waiting for secrets: ' + missing.join(', '); console.log(status); return; }
  lastStart = Date.now(); status = 'running';
  child = fork(path.join(__dirname, '..', 'sequencer', 'sequencer.js'), ['--data', DATA], { stdio: 'inherit' });
  child.on('exit', code => {
    status = `exited (${code}); restarting`; console.log('sequencer ' + status);
    restarts++; child = null;
    // back off if it keeps failing quickly
    setTimeout(startSequencer, Date.now() - lastStart < 60000 ? Math.min(300000, 5000 * 2 ** Math.min(restarts, 6)) : 5000);
  });
}

// ---------- static files ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.mp4': 'video/mp4' };
const WORLD_OK = /^(world\.json|rand\.json|feed\/(day-\d+\.json|latest\.json)|days\/day-\d+\.(state|record)\.json)$/;

function send(res, code, body, type, extra) {
  res.writeHead(code, Object.assign({ 'content-type': type || 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' }, extra || {}));
  res.end(body);
}
function file(res, p, cache) {
  fs.stat(p, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'not found');
    res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream', 'content-length': st.size, 'cache-control': cache, 'x-content-type-options': 'nosniff', 'access-control-allow-origin': '*' });
    fs.createReadStream(p).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed');
  // one public address: the fly.dev name and www redirect to the canonical domain (health checks are left alone)
  const host = String(req.headers.host || '').toLowerCase().split(':')[0];
  if (CANON && req.url !== '/health' && (host === 'www.' + CANON || /\.fly\.dev$/.test(host))) { res.writeHead(301, { location: 'https://' + CANON + req.url, 'cache-control': 'public, max-age=3600' }); return res.end(); }
  let u; try { u = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch (e) { return send(res, 400, 'bad request'); }
  if (u === '/health') return send(res, 200, JSON.stringify({ ok: true, sequencer: status, restarts, uptimeS: Math.round(process.uptime()) }), 'application/json', { 'cache-control': 'no-store' });
  if (u.startsWith('/world/')) {
    const rel = u.slice('/world/'.length);
    if (!WORLD_OK.test(rel)) return send(res, 404, 'not found');
    // finished days never change; the current day's feed file and latest.json change every step
    const today = /latest\.json$/.test(rel) || rel === 'world.json' || rel === 'rand.json' || /^feed\//.test(rel);
    return file(res, path.join(DATA, rel), today ? 'no-cache' : 'public, max-age=31536000, immutable');
  }
  const p = path.normalize(path.join(SITE, u === '/' ? 'index.html' : u));
  if (!p.startsWith(SITE + path.sep) && p !== path.join(SITE, 'index.html')) return send(res, 404, 'not found');
  file(res, p, u === '/' || p.endsWith('.html') ? 'no-cache' : 'public, max-age=3600');
});

server.listen(PORT, () => { console.log(`serving ${SITE} and ${DATA} on :${PORT}`); startSequencer(); });
process.on('SIGTERM', () => { if (child) child.kill('SIGTERM'); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 5000); });
