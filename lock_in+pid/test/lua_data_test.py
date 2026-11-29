#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
lock_in+pid 2.2.19 (port of lock_in+pid_harmonic 2.3.34): the endpoint POST <App URL>/data (fd leak of POST /data
fixed), without a board. data.lua rev 1.1: the running App is read from rp_module_ctx of the rp_module, section G.
Same test as rp_lock-in_pid_h/lock_in+pid_harmonic/test/lua_data_test.py (02423fe); App-specific: version, the
commit of the old client, section C skipped (this App has no HTTP client), E6.

    python3 -I lock_in+pid/test/lua_data_test.py      (from the root of the repository or anywhere)

The endpoint is the location `= /<App id>/data` of nginx.conf, which runs lua/data.lua (LuaJIT FFI) in the nginx
worker: App id from the URI -> rp_module_ctx.app (id, init_func) says this App runs -> dlopen(apps/<id>/controllerhf.so,
RTLD_NOW | RTLD_NOLOAD) -> its dlsym("rp_app_init") == app.init_func -> dlsym("rp_lua_data") -> call -> dlclose. There is no LuaJIT on the PC: the same steps are made here with ctypes on a host build of
src/lua_data.c + src/lua_json.c + test/lua_api_mock.c (the API of src/main.c), loaded and unloaded by
test/rp_module_mock.c (rp_module_ctx and bazaar?start / stop / the App list, layouts of 2.00-35 and 2025.2), and the
Lua file is checked against the C names and the nginx.conf location. Ported from test/control_finn_data_test.py of lock_in+pid_harmonic 3.0.0
(rp_lock-in_pid_h_JS, devJS), without the websocket parts.

  A. dlopen(RTLD_NOLOAD) semantics: NULL before the "rp_module" loads the .so and after it unloads it; the SAME
     instance while it is loaded, also with another path to the same file (symlink).
  B. rp_lua_data(): same answer as POST /data, probe, numbers / strings, broken bodies (ERROR, nothing applied), the
     list given to rp_set_params() ends with a NULL name, a body bigger than the 600 B of the page (Config load).
  C. control_finn.py (this repo) against a local HTTP server that serves <App URL>/data like lua/data.lua and /data
     like the rp_module (counting the requests that would leave an fd open): 0 POST /data with the new App; 404 / 405
     (old App, or nginx not restarted) -> /data and it stays there; the App not loaded / another App loaded.
     Old client (control_finn.py of 2.2.18, commit 8575bd7, POST /data only) <-> new App: works (through /data, as before).
  E. lua/data.lua and nginx.conf: names, path, location, App id from the URI, blocks balanced, packaging.
  G. Running App (data.lua rev 1.1): a controllerhf.so that is only still mapped (the App list of the menu dlopen()s
     every App; C++ ones stay, OS 2.07: la_pro...) is never called; app.id = the running App (main_menu, not the first
     resident .so); same path but another instance -> refused; no rp_module_ctx -> 404 (clients use POST /data);
     rp_module_ctx head (log, init, exit, desc, id) read right with both layouts; the struct prefix in study_refs.
  F. App-generic sources: the same lua_data.c / lua_json.c built with another App id answer that id; only
     rp_lua_data is exported (rpld_* hidden, also without -fvisibility=hidden); the FFI contract (signature + typedef
     name) is the frozen one, the same as lock_in+pid_harmonic 3.0.0.

Needs gcc, requests and numpy (as control_finn.py). Exit code 0 if every check passes.
"""

import ctypes
import http.server
import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import warnings
from urllib.parse import urlsplit, parse_qsl

HERE = os.path.dirname(os.path.abspath(__file__))
APPDIR = os.path.dirname(HERE)
ROOT = os.path.dirname(APPDIR)
HTTP_DIR = os.path.join(ROOT, 'resources', 'remote_control', 'http_version')
APP_ID = os.path.basename(APPDIR)                      # lock_in+pid (the folder, as src/Makefile)
SRC = os.path.join(APPDIR, 'src')

fails = 0
nchecks = 0


def check(name, ok, info=''):
    global fails, nchecks
    nchecks += 1
    if not ok:
        fails += 1
    print(('ok   ' if ok else 'FAIL ') + name + (f'  [{info}]' if info and not ok else ''))


# ---- build the host "controllerhf.so" (flags of src/Makefile: -Wall -Werror, no -fvisibility=hidden) ---------------
tmp = tempfile.mkdtemp(prefix='lua_data_')


def build(out, app_id=APP_ID, extra=()):
    cmd = ['gcc', '-Wall', '-Werror', '-shared', '-fPIC', '-O1', '-o', out, os.path.join(SRC, 'lua_data.c'),
           os.path.join(SRC, 'lua_json.c'), os.path.join(HERE, 'lua_api_mock.c'), '-I', SRC, '-lm',
           '-DVERSION=2.2.19-test'] + list(extra)
    if app_id is not None:
        cmd.append(f'-DLUA_DATA_APP_ID="{app_id}"')
    return subprocess.run(cmd, capture_output=True, text=True)


APPS = os.path.join(tmp, 'apps')                       # an apps/ folder as on the board
os.makedirs(os.path.join(APPS, APP_ID))
os.makedirs(os.path.join(APPS, 'other_app'))
os.makedirs(os.path.join(APPS, 'no_so_here'))
SO = os.path.join(APPS, APP_ID, 'controllerhf.so')
r = build(SO)
if r.returncode:
    print(r.stderr)
    sys.exit(1)
LINK = os.path.join(tmp, 'link_controllerhf.so')
os.symlink(SO, LINK)
OTHER = os.path.join(APPS, 'other_app', 'controllerhf.so')
with open(os.path.join(tmp, 'other.c'), 'w') as f:
    f.write('int rp_app_init(void) { return 0; }\n')
subprocess.check_call(['gcc', '-shared', '-fPIC', '-o', OTHER, os.path.join(tmp, 'other.c')])
for extra in ('main_menu', 'aa_cpp_lib'):            # main_menu, and a foreign App whose .so stays mapped (la_pro of 2.07)
    os.makedirs(os.path.join(APPS, extra))
    subprocess.check_call(['gcc', '-shared', '-fPIC', '-o', os.path.join(APPS, extra, 'controllerhf.so'),
                           os.path.join(tmp, 'other.c')])
MOD_SO = os.path.join(tmp, 'rp_module_mock.so')
MOD_SO200 = os.path.join(tmp, 'rp_module_mock_200.so')
for out, extra in ((MOD_SO, []), (MOD_SO200, ['-DRP_MODULE_LAYOUT_200'])):
    subprocess.check_call(['gcc', '-Wall', '-Werror', '-shared', '-fPIC', '-o', out, os.path.join(HERE, 'rp_module_mock.c'),
                           '-ldl', '-Wl,-Bsymbolic'] + extra)   # -Bsymbolic: each mock writes its own rp_module_ctx (G9)

libc = ctypes.CDLL(None)
dlopen = libc.dlopen
dlopen.restype, dlopen.argtypes = ctypes.c_void_p, [ctypes.c_char_p, ctypes.c_int]
dlsym = libc.dlsym
dlsym.restype, dlsym.argtypes = ctypes.c_void_p, [ctypes.c_void_p, ctypes.c_char_p]
dlclose = libc.dlclose
dlclose.restype, dlclose.argtypes = ctypes.c_int, [ctypes.c_void_p]
RTLD_LAZY, RTLD_NOW, RTLD_NOLOAD, RTLD_GLOBAL, RTLD_NODELETE = 1, 2, 4, 0x100, 0x1000


class CtxHead(ctypes.Structure):
    """lpjs_rp_module_ctx_head_v1 of lua/data.lua: the first fields of rp_module_ctx"""
    _fields_ = [('log', ctypes.c_void_p), ('init_func', ctypes.c_void_p), ('exit_func', ctypes.c_void_p),
                ('desc_func', ctypes.c_void_p), ('id', ctypes.c_char_p)]


def running_app():
    """running_app() of lua/data.lua: (id, init_func) of rp_module_ctx; ('', None) if none; (None, None) if not exported"""
    p = dlsym(None, b'rp_module_ctx')                  # RTLD_DEFAULT
    if not p:
        return None, None
    ctx = CtxHead.from_address(p)
    if not ctx.init_func or not ctx.id:
        return '', None
    i = ctx.id.decode(errors='replace')
    return (i if ID_OK.match(i) else re.sub(r'[^\w.+-]', '?', i)), ctx.init_func
FN = ctypes.CFUNCTYPE(ctypes.c_char_p, ctypes.c_char_p, ctypes.c_int)
ID_OK = re.compile(r'^[\w.+-]+$')


def app_from_uri(uri):
    """APP_ID of lua/data.lua: ^/([^/]+)/data$, App folder characters only, no '..'"""
    m = re.match(r'^/([^/]+)/data$', uri)
    if not m or not ID_OK.match(m.group(1)) or '..' in m.group(1):
        return None
    return m.group(1)


def not_loaded(app_id, other):
    return 200, json.dumps({'app': {'id': other}, 'status': 'ERROR',
                            'reason': f'Application not loaded ({app_id})' + (f'; loaded: {other}' if other else '')})


def lua_data(body, uri=f'/{APP_ID}/data', path=None):
    """What lua/data.lua (rev 1.1) does (ffi -> ctypes). Returns (HTTP status, body text)"""
    app_id = app_from_uri(uri)
    if app_id is None:
        return 404, json.dumps({'status': 'ERROR', 'reason': 'bad App id in the URI'})
    path = path or os.path.join(APPS, app_id, 'controllerhf.so')
    run_id, run_init = running_app()
    if run_id is None:
        return 404, json.dumps({'status': 'ERROR', 'reason': 'running App unknown (rp_module_ctx not found): use POST /data'})
    if run_id != app_id:
        return not_loaded(app_id, run_id)
    h = dlopen(path.encode(), RTLD_NOW + RTLD_NOLOAD)
    if not h or dlsym(h, b'rp_app_init') != run_init:
        if h:
            dlclose(h)
        return 200, json.dumps({'app': {'id': ''}, 'status': 'ERROR', 'reason': f'Application not loaded ({app_id}): its '
                                'controllerhf.so is not the instance loaded by the rp_module, restart the App'})
    try:
        sym = dlsym(h, b'rp_lua_data')
        if not sym:
            return 200, json.dumps({'app': {'id': app_id}, 'status': 'ERROR', 'reason': 'rp_lua_data not found'})
        return 200, FN(sym)(body, len(body)).decode()
    finally:
        dlclose(h)


def jd(body, **kw):
    return json.loads(lua_data(body, **kw)[1])


# ---- A. RTLD_NOLOAD ----------------------------------------------------------------------------------------------------
st, txt = lua_data(b'')
check('A0 no rp_module_ctx in the process (an nginx without the export): HTTP 404, so the clients use POST /data',
      st == 404 and 'rp_module_ctx' in txt, f'{st} {txt}')
MOD = ctypes.CDLL(MOD_SO, mode=RTLD_NOW | RTLD_GLOBAL)       # the rp_module (its rp_module_ctx in the global scope)
MOD.mod_start.argtypes = [ctypes.c_char_p, ctypes.c_char_p]
MOD.mod_list.argtypes = [ctypes.c_char_p]


def start(app_id, path=None):
    return MOD.mod_start((path or os.path.join(APPS, app_id, 'controllerhf.so')).encode(), app_id.encode())


d = jd(b'')
check('A1 not loaded by the rp_module: app.id "", "Application not loaded", and dlopen(RTLD_NOLOAD) gives NULL',
      d['status'] == 'ERROR' and d['app']['id'] == '' and not dlopen(SO.encode(), RTLD_NOW + RTLD_NOLOAD), json.dumps(d))
check('A1b bazaar?start of the App (mock of the rp_module): loaded and rp_app_init() called', start(APP_ID) == 0)
hmod = dlopen(SO.encode(), RTLD_NOW | RTLD_NOLOAD)          # the instance of the rp_module (a reference of the test)
fn_ptr = {n: dlsym(hmod, n.encode()) for n in ('mock_value', 'mock_set_calls', 'mock_last_len')}
mock_value = ctypes.CFUNCTYPE(ctypes.c_float, ctypes.c_char_p)(fn_ptr['mock_value'])
mock_set_calls = ctypes.CFUNCTYPE(ctypes.c_int)(fn_ptr['mock_set_calls'])
mock_last_len = ctypes.CFUNCTYPE(ctypes.c_int)(fn_ptr['mock_last_len'])
d = jd(b'{"datasets":{"params":{"lock_aux_A":"77"}}}')
check('A2 loaded: the call reaches the SAME instance (value applied is seen by the rp_module handle)',
      d['status'] == 'OK' and mock_value(b'lock_aux_A') == 77, json.dumps(d)[:120])
d = jd(b'{"datasets":{"params":{"lock_aux_A":78}}}', path=LINK)
check('A3 another path to the same file (symlink): still the loaded instance, no second copy',
      d['status'] == 'OK' and mock_value(b'lock_aux_A') == 78)

# ---- B. rp_lua_data() --------------------------------------------------------------------------------------------------
d = jd(b'')
check('B1 empty body = probe: app.id, version, all the params, status OK', d['app']['id'] == APP_ID and d['status'] == 'OK' and
      d['app'].get('version', '').startswith('2.2.19') and
      set(d['datasets']['params']) == {'xmin', 'xmax', 'trig_mode', 'lock_pidA_kp', 'lock_aux_A', 'lock_X'}, json.dumps(d)[:160])
raw = lua_data(b'{"datasets":{"params":{}}}')[1]
check('B2 {"datasets":{"params":{}}} = probe; numbers printed as POST /data (cJSON)', '"lock_X":0.100000' in raw and '"xmax":131' in raw, raw[:140])
n0 = mock_set_calls()
d = jd(b'{"app":{"id":"x"},"datasets":{"params":{"trig_mode":2,"lock_pidA_kp":-250.0,"ws_seq":"9","bad":"x"}}}')
check('B3 numbers applied in one rp_set_params() (list ends with a NULL name); ws_* and non-numbers ignored',
      d['datasets']['params']['trig_mode'] == 2 and d['datasets']['params']['lock_pidA_kp'] == -250 and
      mock_set_calls() == n0 + 1 and mock_last_len() == 2, f'len {mock_last_len()}')
n0 = mock_set_calls()
ok = False
for b in (b'{"datasets":', b'not json', b'{"datasets":{"params":{"trig_mode":0,}}}x', b'{"params":{"trig_mode":0}}', b'[1,2]'):
    d = jd(b)
    ok = d['status'] == 'ERROR' and 'reason' in d and d['app']['id'] == APP_ID
    if not ok:
        break
check('B4 broken bodies: status ERROR with reason, nothing applied (the rp_module never answered them)',
      ok and mock_set_calls() == n0 and mock_value(b'trig_mode') == 2, json.dumps(d)[:120])
d = jd(b'{"datasets":{"params":{"trig_mode":"0","xmin":"-0.001"}}}')
check('B5 values as strings', d['datasets']['params']['trig_mode'] == 0 and abs(mock_value(b'xmin') + 0.001) < 1e-9)
big = {f'unknown_param_{i:03d}': i for i in range(200)}       # ~6 kB: a whole Config load in one body
big['lock_pidA_kp'] = 1234
d = jd(json.dumps({'datasets': {'params': big}}).encode())
check('B6 a body of ~6 kB with 201 params (a whole Config load, > the 600 B chunks of the page): applied and answered',
      d['status'] == 'OK' and mock_value(b'lock_pidA_kp') == 1234 and mock_last_len() == 201, f'{d.get("status")} {mock_last_len()}')
big = {f'unknown_param_{i:03d}': i for i in range(300)}
big['lock_pidA_kp'] = 4321
n0 = mock_set_calls()
d = jd(json.dumps({'datasets': {'params': big}}).encode())
check('B7 more than PARAMS_NUM params: status ERROR "Too many parameters", nothing applied (the rp_set_params() of the '
      'App refuses them all too)', d['status'] == 'ERROR' and 'Too many' in d.get('reason', '') and mock_set_calls() == n0 and
      mock_value(b'lock_pidA_kp') == 1234, json.dumps(d)[-120:])

# ---- C. control_finn.py --------------------------------------------------------------------------------------------------
# lock_in+pid: no HTTP client in this repo (the Python client of resources/remote_control goes over ssh), so the
# checks of control_finn.py (C1-C7) run only if resources/remote_control/http_version/control_finn.py appears.
HAS_CLIENT = os.path.exists(os.path.join(HTTP_DIR, 'control_finn.py'))
if not HAS_CLIENT:
    print('skip C1-C7 (no resources/remote_control/http_version/control_finn.py in this repo)')
if HAS_CLIENT:
    STATE = {'root_posts': 0, 'app_posts': 0, 'old_app': False, 'old_code': 404}


    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _send(self, code, body, ctype='application/json'):
            b = body.encode() if isinstance(body, str) else body
            self.send_response(code)
            self.send_header('Content-Type', ctype)
            self.send_header('Content-Length', str(len(b)))
            self.send_header('Connection', 'close')
            self.end_headers()
            self.wfile.write(b)

        def do_POST(self):
            n = int(self.headers.get('Content-Length') or 0)
            body = self.rfile.read(n)
            path = urlsplit(self.path).path
            if path == f'/{APP_ID}/data' and not STATE['old_app']:
                STATE['app_posts'] += 1
                code, txt = lua_data(body, uri=path)
                self._send(code, txt)
            elif path == '/data':                 # rp_module: same answer, but its fd stays open on the board
                STATE['root_posts'] += 1
                code, txt = lua_data(body)
                self._send(200, txt)
            else:                                 # no location: nginx static root (404, or 405 for a POST)
                self._send(STATE['old_code'], f'<html>{STATE["old_code"]}</html>', 'text/html')

        def do_GET(self):
            u = urlsplit(self.path)
            if u.path.endswith('/osc'):           # c/osc: the scope is idle and not moving
                keys = [k for k, _ in parse_qsl(u.query, keep_blank_values=True)]
                self._send(200, ''.join(f'{k}:0\n' for k in keys), 'text/html')
            else:
                self._send(404, '404', 'text/html')


    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    BASE = f'http://127.0.0.1:{srv.server_address[1]}'


    def load_module(name, path):
        spec = importlib.util.spec_from_file_location(name, path)
        m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(m)
        return m


    sys.path.insert(0, HTTP_DIR)
    cf = load_module('control_finn', os.path.join(HTTP_DIR, 'control_finn.py'))
    REG = {'conf': [0x0, False, False, 0, 0xffffffff]}

    osc = cf.Osc(f'{BASE}/{APP_ID}', reg=REG, resolve=False)
    lua_data(b'{"datasets":{"params":{"trig_mode":0}}}')
    m = osc.scope_mode()
    check('C1 scope_mode() through <App URL>/data: Auto, data_endpoint "app", 0 POST /data',
          m == 0 and osc.data_endpoint == 'app' and STATE['root_posts'] == 0 and STATE['app_posts'] == 1, f'{m} {osc.data_endpoint} {STATE}')
    ok = osc.scope_stop(settle=0, timeout=2)
    check('C2 scope_stop(): trig_mode 2 applied in the controller, 0 POST /data', ok and mock_value(b'trig_mode') == 2 and STATE['root_posts'] == 0,
          f'{ok} {osc.scope_stop_error} {STATE}')
    r = osc.scope_auto(0)
    check('C3 scope_auto(0): back to Auto, 0 POST /data', r == 0 and mock_value(b'trig_mode') == 0 and STATE['root_posts'] == 0)
    n_app = STATE['app_posts']
    for i in range(100):
        osc.scope_mode()
    check('C4 100 more scope_mode(): all through <App URL>/data (no fd left open on the board)',
          STATE['app_posts'] == n_app + 100 and STATE['root_posts'] == 0)

    for code in (404, 405):
        STATE['old_app'], STATE['old_code'] = True, code
        r0 = STATE['root_posts']
        old = cf.Osc(f'{BASE}/{APP_ID}', reg=REG, resolve=False)
        m = old.scope_mode()
        m2 = old.scope_mode()
        check(f'C5.{code} new client <-> App without the endpoint ({code}: 2.2.18, or nginx not restarted): /data ("root") and stays there',
              m == 0 and m2 == 0 and old.data_endpoint == 'root' and STATE['root_posts'] == r0 + 2, f'{m} {old.data_endpoint} {STATE}')
    STATE['old_app'] = False

    # old client (control_finn.py of 2.2.18, commit 8575bd7 of this repo) <-> new App: POST /data as before
    old_src = subprocess.run(['git', '-C', ROOT, 'show', '8575bd7:resources/remote_control/http_version/control_finn.py'],
                             capture_output=True, text=True)
    if old_src.returncode == 0 and '_data_endpoint' not in old_src.stdout and 'data_endpoint' not in old_src.stdout:
        p_old = os.path.join(tmp, 'control_finn_old.py')
        with open(p_old, 'w', newline='') as f:
            f.write(old_src.stdout)
        cfo = load_module('control_finn_old', p_old)
        r0 = STATE['root_posts']
        oo = cfo.Osc(f'{BASE}/{APP_ID}', reg=REG, resolve=False)
        m = oo.scope_mode()
        check('C6 old client (2.2.18, POST /data) <-> new App: works as before (through /data of the Ecosystem)',
              m == 0 and STATE['root_posts'] == r0 + 1, f'{m} {STATE}')
    else:
        print('skip C6 (commit 8575bd7 not found)')

dlclose(hmod)                                  # the reference of the test
MOD.mod_stop()                                 # bazaar?stop: the rp_module unloads the App
if HAS_CLIENT:
    with warnings.catch_warnings(record=True) as w:
        warnings.simplefilter('always')
        m = osc.scope_mode()
    check('C7 App not loaded: scope_mode() None with the warning of before (no fallback to /data)',
          m is None and any('loaded App' in str(x.message) for x in w) and osc.data_endpoint == 'app', str([str(x.message) for x in w])[:160])
check('C8 dlopen(RTLD_NOLOAD) after the unload: NULL again', not dlopen(SO.encode(), RTLD_NOW + RTLD_NOLOAD))
start('other_app')
d = jd(b'{"datasets":{"params":{}}}')
check('C9 another App loaded: status ERROR, app.id = that App (its folder), reason names it; nothing loaded',
      d['status'] == 'ERROR' and d['app']['id'] == 'other_app' and 'loaded: other_app' in d['reason'] and
      not dlopen(SO.encode(), RTLD_NOW + RTLD_NOLOAD), json.dumps(d))
MOD.mod_stop()
d = jd(b'')
check('C10 no App loaded: app.id "" (as POST /data with no App)', d['status'] == 'ERROR' and d['app']['id'] == '', json.dumps(d))
if HAS_CLIENT:
    srv.shutdown()

# ---- G. the running App (data.lua rev 1.1) ------------------------------------------------------------------------------
mock_get_calls = ctypes.CFUNCTYPE(ctypes.c_int)(dlsym(dlopen(SO.encode(), RTLD_LAZY), b'mock_get_calls'))   # keeps SO mapped
# (from here the test holds a reference: the .so of the App stays mapped, as a C++ controllerhf.so does after the menu)
start('main_menu')
for a in sorted(os.listdir(APPS)):                     # the App list of the main menu: load + unload of every App
    MOD.mod_list(os.path.join(APPS, a, 'controllerhf.so').encode())
hstick = dlopen(os.path.join(APPS, 'aa_cpp_lib', 'controllerhf.so').encode(), RTLD_LAZY | RTLD_NODELETE)  # never unloaded
g0 = mock_get_calls()
d = jd(b'{"datasets":{"params":{"trig_mode":1}}}')
check('G1 main menu running, foreign .so still mapped (first in alphabetical order): app.id main_menu (2.07: was la_pro)',
      d['status'] == 'ERROR' and d['app']['id'] == 'main_menu' and 'loaded: main_menu' in d['reason'], json.dumps(d))
resident = dlopen(SO.encode(), RTLD_NOW + RTLD_NOLOAD)
check('G2 THIS App\'s controllerhf.so still mapped but not running: rp_lua_data never called, nothing applied',
      bool(resident) and mock_get_calls() == g0 and mock_value(b'trig_mode') != 1, f'{mock_get_calls()} {g0}')
if resident:
    dlclose(resident)
start('other_app')
g0 = mock_get_calls()
d = jd(b'')
check('G3 another App running, this .so mapped: app.id other_app, not called',
      d['app']['id'] == 'other_app' and mock_get_calls() == g0, json.dumps(d))
MOD.mod_stop()
d = jd(b'')
check('G4 no App running (after bazaar?stop), this .so mapped: app.id "", not called', d['app']['id'] == '' and
      mock_get_calls() == g0, json.dumps(d))
# the logic of rev 1.0 (RTLD_NOLOAD only) would have called the mapped, not running copy:
h10 = dlopen(SO.encode(), RTLD_NOW + RTLD_NOLOAD)
check('G5 (why rev 1.1) with rev 1.0 (only RTLD_NOLOAD) that mapped copy would have been called', bool(h10))
if h10:
    dlclose(h10)
APPS2 = os.path.join(tmp, 'apps2', APP_ID)             # the module runs THIS App id from another file (folder replaced)
os.makedirs(APPS2)
SO_B = os.path.join(APPS2, 'controllerhf.so')
build(SO_B)
start(APP_ID, SO_B)
g0 = mock_get_calls()
d = jd(b'{"datasets":{"params":{"trig_mode":1}}}')
check('G6 running id = this App but apps/<id>/controllerhf.so is another instance (rp_app_init differs): refused, '
      'app.id "" (the page restarts the App), not called', d['status'] == 'ERROR' and d['app']['id'] == '' and
      'not the instance' in d['reason'] and mock_get_calls() == g0, json.dumps(d))
MOD.mod_stop()
check('G7 bazaar?start of this App: running again -> OK (the mapped copy is the instance the module loads)',
      start(APP_ID) == 0 and jd(b'')['status'] == 'OK' and mock_get_calls() == g0 + 1)
MOD.mod_stop()
st = MOD.mod_start(os.path.join(tmp, 'missing', 'controllerhf.so').encode(), b'broken_app')
d = jd(b'')
check('G8 failed bazaar?start (dlopen fails, rp_module keeps app.id but no init_func): app.id "" as POST /data',
      st != 0 and d['app']['id'] == '' and d['status'] == 'ERROR', json.dumps(d))
ok = True
for so, n_ws in ((MOD_SO200, 11), (MOD_SO, 12)):
    hm = ctypes.CDLL(so, mode=RTLD_NOW)                # RTLD_LOCAL: its rp_module_ctx read through its handle
    hm.mod_start.argtypes = [ctypes.c_char_p, ctypes.c_char_p]
    hm.mod_start(OTHER.encode(), b'other_app')
    head = CtxHead.from_address(dlsym(hm._handle, b'rp_module_ctx'))
    ok = ok and head.id == b'other_app' and head.init_func == dlsym(dlopen(OTHER.encode(), RTLD_NOW + RTLD_NOLOAD), b'rp_app_init')
    hm.mod_stop()
    if ctypes.sizeof(ctypes.c_void_p) == 4:            # on the board: 92 B (2.00-35, readelf of rp2_bin/nginx) / 96 B
        ok = ok and hm.mod_ctx_size() == (92 if n_ws == 11 else 96)
check('G9 lpjs_rp_module_ctx_head_v1 reads id / init_func right with the layouts of 2.00-35 and 2025.2', ok)
SR = os.path.join(ROOT, '..', 'study_refs')
hdrs = [os.path.join(SR, v, 'Bazaar', 'nginx', 'ngx_ext_modules', 'ngx_http_rp_module', 'include', 'rp_bazaar_app.h')
        for v in ('rp-2.00-35', 'rp-2025.2')]
if all(os.path.exists(x) for x in hdrs):
    ok = True
    for x in hdrs:
        t = re.sub(r'/\*.*?\*/', '', open(x).read(), flags=re.S)
        b = t[t.index('typedef struct rp_bazaar_app_s'):]
        f = re.findall(r'^\s*\w+\s+\*?\s*(\w+)\s*;', b, flags=re.M)[:4]
        ok = ok and f == ['init_func', 'exit_func', 'desc_func', 'id']
        mh = open(x.replace('rp_bazaar_app.h', 'ngx_http_rp_module.h')).read()
        ok = ok and re.search(r'ngx_http_rp_ctx_s \{\s*ngx_log_t\s*\*log;\s*(/\*.*?\*/\s*)?rp_bazaar_app_t app;', mh, re.S) is not None
    check('G10 study_refs (2.00-35, 2025.2): rp_module_ctx = {log, app}, app starts init, exit, desc, id (the head read)', ok)
else:
    print('skip G10 (study_refs not found)')
nginx_bin = os.path.join(SR, 'rp2_bin', 'nginx')
if os.path.exists(nginx_bin):
    ds = subprocess.run(['readelf', '--dyn-syms', '-W', nginx_bin], capture_output=True, text=True).stdout
    check('G11 the nginx of the board (rp2_bin, 2.00-35/2.04) exports rp_module_ctx (OBJECT GLOBAL, 92 B)',
          re.search(r'\s92 OBJECT\s+GLOBAL\s+DEFAULT\s+\d+ rp_module_ctx$', ds, re.M) is not None)
else:
    print('skip G11 (study_refs/rp2_bin/nginx not found)')

# ---- E. lua/data.lua and nginx.conf ---------------------------------------------------------------------------------------
lua = open(os.path.join(APPDIR, 'lua', 'data.lua')).read()
conf = open(os.path.join(APPDIR, 'nginx.conf')).read()
csrc = open(os.path.join(SRC, 'lua_data.c')).read()
check('E1 lua/data.lua: dlopen with RTLD_NOW + RTLD_NOLOAD (2 + 4), dlsym "rp_lua_data", dlclose, path apps/<App id>/controllerhf.so',
      'RTLD_NOW, RTLD_NOLOAD = 2, 4' in lua and 'RTLD_NOW + RTLD_NOLOAD' in lua and '"rp_lua_data"' in lua and
      'ffi.C.dlclose(h)' in lua and 'local SO = APPS_DIR .. APP_ID .. "/controllerhf.so"' in lua and
      'local APPS_DIR = "/opt/redpitaya/www/apps/"' in lua)
check('E2 lua/data.lua is App-generic: APP_ID from ngx.var.uri (^/([^/]+)/data$), checked, no App name in the file',
      'ngx.var.uri:match("^/([^/]+)/data$")' in lua and 'APP_ID:find("..", 1, true)' in lua and 'lock_in' not in lua.replace(
          'rp_lock-in_pid_h/lock_in+pid_harmonic/lua/data.lua', ''))
check('E3 URI -> App id as data.lua: lock_in+pid_harmonic, scope++, dummy_simulator; bad ones refused',
      app_from_uri('/lock_in+pid_harmonic/data') == 'lock_in+pid_harmonic' and app_from_uri('/scope++/data') == 'scope++' and
      app_from_uri('/dummy_simulator/data') == 'dummy_simulator' and app_from_uri('/../data') is None and
      app_from_uri('/a/b/data') is None and app_from_uri('/x y/data') is None and app_from_uri('/data') is None)
check('E4 nginx.conf: exact location of the endpoint with content_by_lua_file of lua/data.lua (no inline Lua)',
      re.search(r'location = /' + re.escape(APP_ID) + r'/data \{[^}]*content_by_lua_file /opt/redpitaya/www/apps/' +
                re.escape(APP_ID) + r'/lua/data\.lua;', conf) is not None)
code = re.sub(r"'(?:[^'\\\n]|\\.)*'", "''", re.sub(r'"(?:[^"\\\n]|\\.)*"', '""', re.sub(r'--[^\n]*', '', lua)))   # comments, then strings
opens = len(re.findall(r'\bfunction\b', code)) + len(re.findall(r'\bthen\b', code)) + len(re.findall(r'\bdo\b', code)) \
    - len(re.findall(r'\belseif\b', code))
ends = len(re.findall(r'\bend\b', code))
check('E5 lua/data.lua: blocks balanced (function/if/for ... end; no LuaJIT on the PC to compile it)', opens == ends, f'{opens} openers, {ends} end')
mk = open(os.path.join(APPDIR, 'Makefile')).read()
up = open(os.path.join(APPDIR, 'upload_app.sh')).read()
smk = open(os.path.join(SRC, 'Makefile')).read()
check('E6 lua/ packaged (Makefile target + upload, upload_app.sh); lua_data.o lua_json.o built with -DLUA_DATA_APP_ID',
      mk.count(' lua nginx.conf ') >= 2 and ' lua nginx.conf ' in up and 'lua_data.o lua_json.o' in smk and '-DLUA_DATA_APP_ID=' in smk)
check('E7 rev 1.1: running App from rp_module_ctx (dlsym RTLD_DEFAULT, head v1), rp_app_init == app.init_func before '
      'the call, 404 if not exported; no listing of apps/ any more',
      'ffi.C.dlsym(nil, "rp_module_ctx")' in lua and 'ffi.cast("lpjs_rp_module_ctx_head_v1 *", p)' in lua and
      'pcall(ffi.cdef, "typedef struct { void *log; void *init_func; void *exit_func; void *desc_func; char *id; } '
      'lpjs_rp_module_ctx_head_v1;")' in lua and 'ffi.C.dlsym(h, "rp_app_init") ~= run_init' in lua and
      'ngx.status = 404' in lua and 'io.popen' not in lua and 'loaded_app_id' not in lua and
      lua.index('if run_id ~= APP_ID then') < lua.index('local h = ffi.C.dlopen(SO') < lua.index('"rp_lua_data"'))

# ---- F. App-generic C, exports, frozen contract -------------------------------------------------------------------------
SO2 = os.path.join(tmp, 'scope_plus.so')
r = build(SO2, app_id='scope++')
h2 = ctypes.CDLL(SO2, mode=RTLD_NOW)
d2 = json.loads(ctypes.cast(h2.rp_lua_data, FN)(b'', 0).decode()) if r.returncode == 0 else {}
check('F1 the same lua_data.c built with LUA_DATA_APP_ID "scope++": answers app.id scope++ (nothing App-specific in the source)',
      r.returncode == 0 and d2.get('app', {}).get('id') == 'scope++', r.stderr[:200])
r = build(os.path.join(tmp, 'noid.so'), app_id=None)
check('F2 without -DLUA_DATA_APP_ID: a #warning, an error with the -Werror of src/Makefile',
      r.returncode != 0 and 'LUA_DATA_APP_ID is not defined' in r.stderr, r.stderr[:200])
nm = subprocess.run(['nm', '-D', '--defined-only', SO], capture_output=True, text=True).stdout
exp = sorted(l.split()[-1] for l in nm.splitlines() if ' T ' in l)
check('F3 exported from lua_data.c / lua_json.c: only rp_lua_data (rpld_* hidden, built without -fvisibility=hidden)',
      'rp_lua_data' in exp and not any(s.startswith('rpld_') for s in exp), ' '.join(exp))
check('F4 frozen FFI contract: const char *rp_lua_data(const char *body, int len) / typedef lpjs_rp_lua_data_fn, documented',
      re.search(r'LUA_DATA_EXPORT const char \*rp_lua_data\(const char \*body, int len\)\n\{', csrc) is not None and
      'FROZEN FFI CONTRACT' in csrc and 'FROZEN FFI CONTRACT' in lua and
      'pcall(ffi.cdef, "typedef const char *(*lpjs_rp_lua_data_fn)(const char *body, int len);")' in lua)
js_lua = os.path.join(ROOT, '..', 'rp_lock-in_pid_h_JS', 'lock_in+pid_harmonic', 'lua', 'data.lua')
if os.path.exists(js_lua):
    jl = open(js_lua).read()

    def cdefs(t):                                     # declared name -> declaration
        out = {}
        for x in re.findall(r'pcall\(ffi\.cdef, "([^"]*)"\)', t):
            m = re.search(r'\(\*(\w+)\)|(\w+)\s*;\s*$|(\w+)\s*\(', x)
            out[next(g for g in m.groups() if g)] = x
        return out
    cl, cj = cdefs(lua), cdefs(jl)
    same = all(cl[k] == cj[k] for k in cl if k in cj) and all(k in cl for k in cj)
    check('F5 the ffi.cdef declarations of lock_in+pid_harmonic 3.0.0 are here, identical (same worker, first one wins); '
          'new ones (rev 1.1) have new names', same and 'lpjs_rp_module_ctx_head_v1' in cl and
          'lpjs_rp_module_ctx_head_v1' not in cj, f'{sorted(cl)} / {sorted(cj)}')
else:
    print('skip F5 (rp_lock-in_pid_h_JS not found)')
common = ['src/lua_data.c', 'src/lua_json.c', 'src/lua_json.h', 'lua/data.lua']
check('F6 the 4 common files carry the header "lockin-transport-common v1 -- canonical copy: rp_lock-in_pid_h/..."',
      all('lockin-transport-common v1' in open(os.path.join(APPDIR, c)).read(4000) and
          'canonical copy: rp_lock-in_pid_h/lock_in+pid_harmonic/' + c in open(os.path.join(APPDIR, c)).read(4000) for c in common))

print(f'=== {nchecks} checks, {fails} failed ===')
sys.exit(1 if fails else 0)
