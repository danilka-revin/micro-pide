#!/usr/bin/env python3
# Тестовый двойник realsense_capture.py: тот же протокол, синтетическая глубина
# (тело вращения по профилю вазы). Служит для проверки моста без железа.
import json, math, os, queue, struct, sys, threading, time

PROTO = 1
_out = threading.Lock()

def _w(kind, payload):
    with _out:
        os.write(1, struct.pack('<IB', len(payload) + 1, kind) + bytes(payload))

def send_json(o): _w(0, json.dumps(o, ensure_ascii=False).encode('utf-8'))
def send_points(buf, n): _w(1, struct.pack('<I', n) + bytes(buf))
def send_mesh(nv, nf, body): _w(3, struct.pack('<II', nv, nf) + bytes(body))

cmd_q = queue.Queue()

def stdin_loop():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            cmd_q.put(json.loads(line))
        except Exception:
            pass

VASE = [[0, 30], [0.04, 36], [0.10, 44], [0.30, 55], [0.44, 57], [0.58, 47],
        [0.68, 33], [0.78, 24], [0.88, 23], [0.96, 27], [1, 29]]

def profile(t):
    t = min(1, max(0, t))
    for i in range(len(VASE) - 1):
        t0, r0 = VASE[i]
        t1, r1 = VASE[i + 1]
        if t <= t1 or i == len(VASE) - 2:
            u = 0 if t1 == t0 else (t - t0) / (t1 - t0)
            s = 0.5 - 0.5 * math.cos(math.pi * u)
            return r0 + (r1 - r0) * s
    return VASE[-1][1]

def synth_points(n, seed=1, jitter=2.0):
    rnd = (seed * 2654435761) & 0xffffffff
    def rand():
        nonlocal rnd
        rnd = (rnd * 1103515245 + 12345) & 0x7fffffff
        return rnd / 0x7fffffff
    pts = []
    for i in range(n):
        t = i / n
        ang = (i * 2.399) % (2 * math.pi)
        r = profile(t) + (rand() - 0.5) * 2 * jitter
        y = t * 182
        pts.extend([math.cos(ang) * r, y + (rand() - 0.5) * 2, math.sin(ang) * r,
                    0.66, 0.38, 0.30])
    return pts

def synth_mesh(radial=48, rings=64):
    verts, cols = [], []
    for j in range(rings + 1):
        t = j / rings
        for i in range(radial + 1):
            ang = (i / radial) * math.pi * 2
            r = profile(t)
            verts.extend([math.cos(ang) * r, t * 182, math.sin(ang) * r])
            cols.extend([0.66, 0.38, 0.30])
    faces = []
    ring = radial + 1
    for j in range(rings):
        for i in range(radial):
            a = j * ring + i
            b = j * ring + i + 1
            c = (j + 1) * ring + i + 1
            d = (j + 1) * ring + i
            faces.extend([a, b, c, a, c, d])
    return verts, cols, faces

def main():
    send_json({'event': 'hello', 'helper': 'fake-realsense', 'proto': PROTO})
    worker = None
    stop = threading.Event()
    results = queue.Queue()

    def run_session(cfg):
        try:
            frames = int(cfg.get('frames', 5))
            preview_pts = int(cfg.get('preview_points', 3000))
            total = frames
            for i in range(total):
                if stop.is_set():
                    break
                buf = synth_points(preview_pts, seed=i + 1)
                send_points(struct.pack('<%df' % len(buf), *buf), len(buf) // 6)
                send_json({'event': 'progress', 'frames': i + 1, 'total': total})
                time.sleep(0.05)
            if stop.is_set():
                results.put({'event': 'cancelled'})
                return
            v, c, f = synth_mesh()
            body = struct.pack('<%df' % len(v), *v) + struct.pack('<%df' % len(c), *c) + struct.pack('<%dI' % len(f), *f)
            pv = synth_points(6000, seed=99)
            send_points(struct.pack('<%df' % len(pv), *pv), len(pv) // 6)
            send_mesh(len(v) // 3, len(f) // 3, body)
            results.put({'event': 'done', 'elapsed': 400, 'frames_used': total})
        except Exception as e:
            results.put({'event': 'error', 'code': 'fake-failed', 'detail': str(e)})

    threading.Thread(target=stdin_loop, daemon=True).start()
    while True:
        if worker is not None and not worker.is_alive():
            worker.join(timeout=1)
            worker = None
            try:
                send_json(results.get_nowait())
            except queue.Empty:
                send_json({'event': 'error', 'code': 'worker-died', 'detail': '-'})
        try:
            cmd = cmd_q.get(timeout=0.05)
        except queue.Empty:
            cmd = None
        if cmd:
            c = cmd.get('cmd')
            if c == 'enumerate':
                send_json({'event': 'devices', 'devices': [
                    {'name': 'Intel RealSense SR300 (fake)', 'serial': 'F4KE0001', 'firmware': '3.26.0'}
                ]})
            elif c == 'start':
                if worker and worker.is_alive():
                    send_json({'event': 'error', 'code': 'busy', 'detail': '-'})
                else:
                    stop.clear()
                    worker = threading.Thread(target=run_session, args=(cmd.get('config', {}),), daemon=True)
                    worker.start()
                    send_json({'event': 'started', 'config': cmd.get('config', {})})
            elif c == 'stop':
                stop.set()
                send_json({'event': 'stopping'})
            elif c == 'quit':
                break
        time.sleep(0.002)
    send_json({'event': 'bye'})

if __name__ == '__main__':
    main()
