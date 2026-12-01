#!/usr/bin/env python3
# Мост Sense Studio -> Intel RealSense (камера 3D Systems Sense 2, SR300/R200).
#
# Протокол: stdin — JSON-команды построчно, stdout — фреймы длиной префиксом:
#   [u32 LE len][u8 kind][payload]
#   kind 0 — JSON (utf8): события и ответы
#   kind 1 — точки: [u32 count][count * 6 * f32 LE]  x, y, z (мм), r, g, b (0..1)
#   kind 3 — меш:   [u32 nv][u32 nf][nv*3*f32][nv*3*f32][nf*3*u32]  (как SMESH)
# Команды: {"cmd":"enumerate"} {"cmd":"start",...} {"cmd":"stop"} {"cmd":"quit"}
#
# Зависимости: pip install pyrealsense2 (тянет numpy).

import json
import os
import queue
import struct
import sys
import threading
import time

PROTO = 1

def log(msg):
    try:
        sys.stderr.write('[capture] ' + msg + '\n')
        sys.stderr.flush()
    except Exception:
        pass

_out_lock = threading.Lock()

def _wframe(kind, payload):
    with _out_lock:
        os.write(1, struct.pack('<IB', len(payload) + 1, kind) + bytes(payload))

def send_json(obj):
    _wframe(0, json.dumps(obj, ensure_ascii=False).encode('utf-8'))

def send_points(buf, count):
    _wframe(1, struct.pack('<I', count) + bytes(buf))

def send_mesh(nv, nf, body):
    _wframe(3, struct.pack('<II', nv, nf) + bytes(body))

cmd_q = queue.Queue()
live_q = queue.Queue()      # (buf, count) — точки живого предпросмотра
result_q = queue.Queue()    # dict — итог снимка или {'error': str}
stop_evt = threading.Event()

def import_rs():
    try:
        import pyrealsense2 as rs  # noqa
        return rs, None
    except Exception as e:
        return None, str(e)

def import_numpy():
    try:
        import numpy as np  # noqa
        return np, None
    except Exception as e:
        return None, str(e)

def enumerate_devices():
    rs, err = import_rs()
    if err:
        return {'event': 'devices', 'devices': [], 'error': 'no-pyrealsense2', 'detail': err}
    try:
        ctx = rs.context()
        devs = []
        for d in ctx.query_devices():
            try:
                devs.append({
                    'name': d.get_info(rs.camera_info.name),
                    'serial': d.get_info(rs.camera_info.serial_number),
                    'firmware': d.get_info(rs.camera_info.firmware_version),
                })
            except Exception:
                devs.append({'name': 'RealSense device'})
        return {'event': 'devices', 'devices': devs}
    except Exception as e:
        return {'event': 'devices', 'devices': [], 'error': 'enumerate-failed', 'detail': str(e)}

def grid_points(depth, di, color, cw, ch, stride, scale_mm, max_z_mm, preview_stride=None):
    """Облако точек (мм, y вверх) из карты глубины; возвращает (buf, count) или None."""
    np, err = import_numpy()
    if err:
        return None
    h, w = depth.shape
    st = preview_stride or stride
    vs, us = np.mgrid[0:h:st, 0:w:st]
    z = depth[::st, ::st].astype(np.float32) * scale_mm
    valid = (z > 1.0) & (z < max_z_mm)
    if not valid.any():
        return (b'', 0)
    x = (us.astype(np.float32) - di.ppx) / di.fx * z
    y = (vs.astype(np.float32) - di.ppy) / di.fy * z
    cu = np.clip(us * max(1, cw // w), 0, cw - 1)
    cv = np.clip(vs * max(1, ch // h), 0, ch - 1)
    b = color[cv, cu, 0].astype(np.float32) / 255.0
    g = color[cv, cu, 1].astype(np.float32) / 255.0
    r = color[cv, cu, 2].astype(np.float32) / 255.0
    n = int(valid.sum())
    out = np.empty((n, 6), np.float32)
    out[:, 0] = x[valid]
    out[:, 1] = (-y)[valid]          # камера: y вниз -> у нас y вверх
    out[:, 2] = z[valid]
    out[:, 3] = r[valid]
    out[:, 4] = g[valid]
    out[:, 5] = b[valid]
    return (out.tobytes(), n)

def grid_mesh(depth, di, color, cw, ch, scale_mm, max_z_mm):
    """2.5D-меш из карты глубины: вершины = пиксели сетки, грани = ячейки
    с валидными углами без разрыва глубины. Возвращает dict-результат."""
    np, err = import_numpy()
    if err:
        return {'error': 'no-numpy', 'detail': err}
    h, w = depth.shape
    z = depth.astype(np.float32) * scale_mm
    valid = (z > 1.0) & (z < max_z_mm)
    vs, us = np.mgrid[0:h, 0:w]
    x = (us.astype(np.float32) - di.ppx) / di.fx * z
    y = (vs.astype(np.float32) - di.ppy) / di.fy * z
    y = -y
    if not valid.any():
        return {'error': 'empty-depth', 'detail': 'все пиксели вне диапазона'}
    # цвет
    b = color[:, :, 0].astype(np.float32) / 255.0
    g = color[:, :, 1].astype(np.float32) / 255.0
    r = color[:, :, 2].astype(np.float32) / 255.0
    # центрирование и посадка на стол
    zc = np.where(valid, z, 0)
    cx = float(np.where(valid, x, 0).sum() / valid.sum())
    cz = float(zc[valid].min())
    x = x - cx
    y = y - float(np.where(valid, y, 0).sum() / valid.sum() * 0)  # y не трогаем
    z = z - cz
    pos = np.empty((h * w, 3), np.float32)
    pos[:, 0] = x.ravel()
    pos[:, 1] = y.ravel()
    pos[:, 2] = z.ravel()
    col = np.empty((h * w, 3), np.float32)
    col[:, 0] = r.ravel()
    col[:, 1] = g.ravel()
    col[:, 2] = b.ravel()
    # грани: ячейки, где все 4 угла валидны и нет разрыва глубины
    v = valid
    zc2 = z
    cell_ok = (v[:h-1, :w-1] & v[:h-1, 1:] & v[1:, :w-1] & v[1:, 1:])
    dz1 = np.abs(zc2[:h-1, :w-1] - zc2[:h-1, 1:])
    dz2 = np.abs(zc2[:h-1, 1:] - zc2[1:, 1:])
    dz3 = np.abs(zc2[1:, :w-1] - zc2[1:, 1:])
    dz4 = np.abs(zc2[:h-1, :w-1] - zc2[1:, :w-1])
    cell_ok &= (dz1 < 60) & (dz2 < 60) & (dz3 < 60) & (dz4 < 60)
    idx = np.arange(h * w, dtype=np.uint32).reshape(h, w)
    a = idx[:h-1, :w-1][cell_ok]
    bb = idx[:h-1, 1:][cell_ok]
    c = idx[1:, 1:][cell_ok]
    d = idx[1:, :w-1][cell_ok]
    faces = np.concatenate([
        np.stack([a, bb, c], axis=1),
        np.stack([a, c, d], axis=1),
    ]).astype(np.uint32)
    # компактные вершины
    used = np.zeros(h * w, dtype=bool)
    used[faces.ravel()] = True
    remap = np.full(h * w, -1, dtype=np.int64)
    remap[used] = np.arange(int(used.sum()), dtype=np.int64)
    pos2 = pos[used]
    col2 = col[used]
    faces2 = remap[faces].astype(np.uint32)
    body = pos2.tobytes() + col2.tobytes() + faces2.tobytes()
    return {
        'event': 'shot',
        'points_buf': None,  # облако отдельно ниже
        'mesh': {'body': body, 'nv': int(pos2.shape[0]), 'nf': int(faces2.shape[0])},
    }

def capture_worker(cfg):
    """Сессия съёмки: живой предпросмотр + медианный снимок + 2.5D-меш."""
    try:
        rs, err = import_rs()
        if err:
            result_q.put({'event': 'error', 'code': 'no-pyrealsense2', 'detail': err})
            return
        np, err = import_numpy()
        if err:
            result_q.put({'event': 'error', 'code': 'no-numpy', 'detail': err})
            return

        pipe = rs.pipeline()
        cfg_rs = rs.config()
        cfg_rs.enable_stream(rs.stream.depth, cfg['width'], cfg['height'], rs.format.z16, cfg['fps'])
        cfg_rs.enable_stream(rs.stream.color, cfg['width'], cfg['height'], rs.format.bgr8, cfg['fps'])
        profile = pipe.start(cfg_rs)
        try:
            scale_mm = float(profile.get_device().first_depth_sensor().get_depth_scale()) * 1000.0
        except Exception:
            scale_mm = 1.0
        align = rs.align(rs.stream.color)
        dec = rs.decimation_filter()
        dec.set_option(rs.option.filter_factor, float(cfg['decimate']))
        temporal = rs.temporal_filter()

        total = int(cfg['frames'])
        frames = []
        color_ref = None
        cf_shape = None
        t0 = time.time()
        max_z_mm = float(cfg.get('max_z_mm', 3000))
        try:
            for i in range(total):
                if stop_evt.is_set():
                    break
                fs = pipe.wait_for_frames(timeout_ms=5000)
                aligned = align.process(fs)
                d = temporal.process(aligned.get_depth_frame())
                dd = dec.process(d)
                di = dd.get_profile().as_video_stream_profile().get_intrinsics()
                depth = np.asanyarray(dd.get_data())
                cf = aligned.get_color_frame()
                color = np.asanyarray(cf.get_data())
                frames.append((depth.copy(), di))
                if color_ref is None or i == total // 2:
                    color_ref = color.copy()
                    cf_shape = (color.shape[1], color.shape[0])  # (w, h)
                # живой предпросмотр: разреженные точки текущего кадра
                res = grid_points(depth, di, color, cf_shape[0], cf_shape[1],
                                  cfg['decimate'], scale_mm, max_z_mm, preview_stride=cfg['preview_stride'])
                if res and res[1]:
                    live_q.put(res)
                send_json({'event': 'progress', 'frames': i + 1, 'total': total})
        finally:
            try:
                pipe.stop()
            except Exception:
                pass

        if stop_evt.is_set():
            result_q.put({'event': 'cancelled'})
            return
        if not frames:
            result_q.put({'event': 'error', 'code': 'no-frames', 'detail': 'кадры не получены'})
            return

        # медиана глубины по валидным кадрам (уводит «летящие пиксели»)
        shape = frames[0][0].shape
        stack = np.stack([f for (f, _) in frames if f.shape == shape]).astype(np.float32)
        zmask = stack > 0
        zsum = zmask.sum(axis=0)
        zs = np.where(zmask, stack, np.nan)
        med = np.nanmedian(zs, axis=0)
        med = np.where(zsum >= max(2, len(frames) // 3), np.nan_to_num(med, nan=0.0), 0).astype(np.uint16)
        di = frames[0][1]

        # итоговое облако (разреженное)
        pres = grid_points(med, di, color_ref, cf_shape[0], cf_shape[1], cfg['decimate'], scale_mm, max_z_mm)
        # меш
        mres = grid_mesh(med, di, color_ref, cf_shape[0], cf_shape[1], scale_mm, max_z_mm)
        elapsed = int((time.time() - t0) * 1000)
        if 'error' in (mres or {}):
            result_q.put({'event': 'error', 'code': mres['error'], 'detail': mres.get('detail'), 'elapsed': elapsed})
            return
        result_q.put({
            'event': 'shot',
            'points': pres,
            'mesh': mres['mesh'],
            'elapsed': elapsed,
            'frames_used': int(len(frames)),
            'intrinsics': {'fx': di.fx, 'fy': di.fy, 'ppx': di.ppx, 'ppy': di.ppy, 'w': di.width, 'h': di.height},
        })
    except Exception as e:
        result_q.put({'event': 'error', 'code': 'capture-failed', 'detail': str(e)})

def stdin_loop():
    """Команды из stdin — построчно, readline не буферизует лишнего."""
    while True:
        try:
            line = sys.stdin.readline()
        except Exception:
            break
        if not line:
            break
        line = line.strip()
        if not line:
            continue
        try:
            cmd_q.put(json.loads(line))
        except Exception as e:
            log('команда не разобрана: ' + str(e))

def main():
    send_json({'event': 'hello', 'helper': 'realsense', 'proto': PROTO})
    threading.Thread(target=stdin_loop, daemon=True).start()
    worker = None
    while True:
        # живой поток точек
        try:
            while True:
                buf, count = live_q.get_nowait()
                if count:
                    send_points(buf, count)
        except queue.Empty:
            pass
        # итог сессии
        if worker is not None and not worker.is_alive():
            worker.join(timeout=1)
            worker = None
            try:
                res = result_q.get_nowait()
            except queue.Empty:
                res = {'event': 'error', 'code': 'worker-died', 'detail': 'поток съёмки завершился без результата'}
            ev = res.get('event')
            if ev == 'shot':
                if res.get('points') and res['points'][1]:
                    send_points(res['points'][0], res['points'][1])
                m = res['mesh']
                send_mesh(m['nv'], m['nf'], m['body'])
                send_json({'event': 'done', 'elapsed': res.get('elapsed'), 'frames_used': res.get('frames_used'),
                           'intrinsics': res.get('intrinsics')})
            else:
                send_json(res)
        # команды
        try:
            cmd = cmd_q.get(timeout=0.05)
        except queue.Empty:
            cmd = None
        if cmd is not None:
            c = cmd.get('cmd')
            if c == 'enumerate':
                send_json(enumerate_devices())
            elif c == 'start':
                if worker is not None and worker.is_alive():
                    send_json({'event': 'error', 'code': 'busy', 'detail': 'съёмка уже идёт'})
                else:
                    stop_evt.clear()
                    worker_stop = stop_evt
                    worker = threading.Thread(target=capture_worker, args=(cmd.get('config', {}),), daemon=True)
                    worker.start()
                    send_json({'event': 'started', 'config': cmd.get('config', {})})
            elif c == 'stop':
                stop_evt.set()
                send_json({'event': 'stopping'})
            elif c == 'quit':
                break
        time.sleep(0.002)
    send_json({'event': 'bye'})

if __name__ == '__main__':
    try:
        main()
    except BrokenPipeError:
        pass
    except Exception as e:
        try:
            send_json({'event': 'error', 'code': 'helper-crash', 'detail': str(e)})
        except Exception:
            pass
        log('crash: ' + str(e))
