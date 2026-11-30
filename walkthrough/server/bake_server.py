#!/usr/bin/env python3
# One-shot Cycles bake worker for AnyCloset walkthroughs.
# Designers call it when they export. Visitors never touch it: they only
# download the finished lightmaps and draw them on their own GPU.
#
#   POST /api/walkthrough/jobs          multipart: room (glb), lighting (json)
#   GET  /api/walkthrough/jobs/<id>     {status, message, error}
#   GET  /api/walkthrough/jobs/<id>/assets/<file>
#   GET  /api/walkthrough/health
#
# Env: BLENDER, WALK_ROOT, WALK_JOBS, WALK_SPP, WALK_RES, WALK_FLOOR_RES, PORT
import json, os, re, shutil, subprocess, threading, time, uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.environ.get('WALK_ROOT') or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JOBS = os.environ.get('WALK_JOBS') or os.path.join(ROOT, 'jobs')
BLENDER = os.environ.get('BLENDER') or os.path.expanduser('~/blender/blender')
PORT = int(os.environ.get('PORT') or '8790')
SPP = os.environ.get('WALK_SPP') or '64'
RES = os.environ.get('WALK_RES') or '1024'
FLOOR = os.environ.get('WALK_FLOOR_RES') or '2048'
SCRIPT = os.path.join(ROOT, 'blender', 'bake_room.py')

os.makedirs(JOBS, exist_ok=True)
LOCK = threading.Lock()
QUEUE = []


def _write(job, **patch):
    path = os.path.join(JOBS, job, 'status.json')
    cur = {}
    if os.path.isfile(path):
        try:
            cur = json.load(open(path, encoding='utf-8'))
        except Exception:
            cur = {}
    cur.update(patch)
    json.dump(cur, open(path, 'w', encoding='utf-8'), indent=2)


def _status(job):
    path = os.path.join(JOBS, job, 'status.json')
    if not os.path.isfile(path):
        return None
    return json.load(open(path, encoding='utf-8'))


def _message_from_log(text):
    last = ''
    for line in text.splitlines():
        if line.startswith('BAKED') or line.startswith('DENOISED') or line.startswith('KTX2') or line.startswith('EXTERIOR') or line.startswith('SOLIDIFY'):
            last = line
    return last or 'מכין את הסצנה…'


def _run_job(job):
    folder = os.path.join(JOBS, job)
    out = os.path.join(folder, 'output')
    log_path = os.path.join(folder, 'bake.log')
    _write(job, status='running', message='Blender מתחיל…', started=time.time())
    cmd = [BLENDER, '-b', '--python', SCRIPT, '--', os.path.join(folder, 'input'), out, '--spp', SPP, '--res', RES, '--floor-res', FLOOR]
    try:
        with open(log_path, 'w', encoding='utf-8') as log:
            proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
            buf = []
            marker = 'מכין את הסצנה…'
            for line in proc.stdout:
                log.write(line)
                log.flush()
                buf.append(line)
                if len(buf) > 80:
                    buf = buf[-80:]
                found = _message_from_log(''.join(buf))
                if found and not found.startswith('מכין'):
                    marker = found
                _write(job, status='running', message=marker)
            code = proc.wait()
        if code != 0:
            tail = open(log_path, encoding='utf-8', errors='replace').read()[-1500:]
            _write(job, status='error', error='Blender exited %s' % code, message=tail, finished=time.time())
            return
        assets = os.path.join(out, 'assets')
        if not os.path.isfile(os.path.join(assets, 'room.glb')):
            _write(job, status='error', error='bake finished without room.glb', finished=time.time())
            return
        _write(job, status='done', message='האפייה הסתיימה', finished=time.time(),
               assets=assets, seconds=round(time.time() - _status(job).get('started', time.time())))
    except Exception as e:
        _write(job, status='error', error=str(e), finished=time.time())


def _pump():
    while True:
        job = None
        with LOCK:
            if QUEUE:
                job = QUEUE.pop(0)
        if job:
            _run_job(job)
        else:
            time.sleep(0.4)


threading.Thread(target=_pump, daemon=True).start()


def _parts(body, boundary):
    marker = ('--' + boundary).encode()
    chunks = body.split(marker)
    out = {}
    for chunk in chunks:
        if b'Content-Disposition' not in chunk:
            continue
        head, _, data = chunk.partition(b'\r\n\r\n')
        if data.endswith(b'\r\n'):
            data = data[:-2]
        name = None
        m = re.search(br'name="([^"]+)"', head)
        if m:
            name = m.group(1).decode()
        if name:
            out[name] = data
    return out


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def _cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')

    def _json(self, code, obj):
        raw = json.dumps(obj).encode()
        self.send_response(code)
        self._cors()
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header('Content-Length', '0')
        self.end_headers()

    def do_GET(self):
        path = self.path.split('?', 1)[0]
        if path == '/api/walkthrough/health':
            self._json(200, {'ok': True, 'blender': os.path.isfile(BLENDER), 'spp': int(SPP), 'res': int(RES), 'floorRes': int(FLOOR)})
            return
        m = re.match(r'^/api/walkthrough/jobs/([A-Za-z0-9_-]+)$', path)
        if m:
            st = _status(m.group(1))
            if not st:
                self._json(404, {'error': 'not found'})
                return
            self._json(200, {k: st[k] for k in st if k != 'assets'})
            return
        m = re.match(r'^/api/walkthrough/jobs/([A-Za-z0-9_-]+)/assets/([^/]+)$', path)
        if m:
            job, name = m.group(1), m.group(2)
            if not re.match(r'^[A-Za-z0-9_.-]+$', name):
                self._json(400, {'error': 'bad name'})
                return
            fp = os.path.join(JOBS, job, 'output', 'assets', name)
            if not os.path.isfile(fp):
                self.send_error(404)
                return
            data = open(fp, 'rb').read()
            ctype = 'application/octet-stream'
            if name.endswith('.json'):
                ctype = 'application/json'
            elif name.endswith('.jpg'):
                ctype = 'image/jpeg'
            elif name.endswith('.ktx2'):
                ctype = 'image/ktx2'
            self.send_response(200)
            self._cors()
            self.send_header('Content-Type', ctype)
            self.send_header('Content-Length', str(len(data)))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            self.wfile.write(data)
            return
        self.send_error(404)

    def do_POST(self):
        path = self.path.split('?', 1)[0]
        if path != '/api/walkthrough/jobs':
            self.send_error(404)
            return
        if not os.path.isfile(BLENDER):
            self._json(500, {'error': 'Blender not found at ' + BLENDER})
            return
        length = int(self.headers.get('Content-Length') or '0')
        body = self.rfile.read(length)
        ctype = self.headers.get('Content-Type') or ''
        m = re.search(r'boundary=([^;]+)', ctype)
        if not m:
            self._json(400, {'error': 'expected multipart'})
            return
        parts = _parts(body, m.group(1).strip().strip('"'))
        if 'room' not in parts or 'lighting' not in parts:
            self._json(400, {'error': 'room and lighting are required'})
            return
        job = uuid.uuid4().hex[:12]
        folder = os.path.join(JOBS, job, 'input')
        os.makedirs(folder, exist_ok=True)
        open(os.path.join(folder, 'room.glb'), 'wb').write(parts['room'])
        open(os.path.join(folder, 'lighting.json'), 'wb').write(parts['lighting'])
        _write(job, id=job, status='queued', message='בתור', created=time.time())
        with LOCK:
            QUEUE.append(job)
        self._json(202, {'id': job, 'status': 'queued'})

    def log_message(self, fmt, *args):
        print('[bake]', fmt % args)


if __name__ == '__main__':
    print('bake server on %s  blender=%s  spp=%s res=%s floor=%s' % (PORT, BLENDER, SPP, RES, FLOOR), flush=True)
    ThreadingHTTPServer(('0.0.0.0', PORT), Handler).serve_forever()
