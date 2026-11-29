#!/usr/bin/env node
// lock_in+pid 2.2.19 (port of lock_in+pid_harmonic 2.3.34): the POSTs of the page go to POST <App>/data (nginx.conf location + lua/data.lua, no fd left open in nginx)
// and fall back to POST /data (rp_module, 1 fd left open per POST) only if <App>/data answers 404/405.
//
// The real [LUA DATA] block (appDataPost(), appDataReset()), probeApp(), postParamsChunks() and postEnd() of index.html
// run against a model of nginx on a simulated clock:
//   - <App>/data: present (answers as lua/data.lua: our App loaded -> status OK + params; another App / none -> status
//     ERROR + app.id of that App / ''), missing (404, or 405 as the static root of nginx answers a POST), hung (no
//     answer: the page gets 'timeout'), or a Lua error (500);
//   - /data: the rp_module (answers as before, counts the fds it would leave open on the board).
//
//   1. endpoint present: probe, chunked send, 100 sends: everything through <App>/data, 0 POST /data, post_inflight 0.
//   2. endpoint missing (404 and 405): one try of <App>/data, then POST /data (also for the probe) and the next POSTs go
//      straight to /data (no 404 per POST); the answers are used as before.
//   3. Retry / Restart (probeApp() again) after nginx was restarted: back to <App>/data.
//   4. a timed-out chunk is retried on <App>/data (no fallback on a timeout), without xmin/xmax (v2.3.32 rule), and the
//      retries end in reject as before; a 500 of the Lua is a failure (no fallback either).
//   5. the probe: another App loaded -> its id, none -> '', no answer -> null; first Lua request of 3.5 s within the
//      timeout of the probe.
//   6. static checks: the only POSTs of the page are those of appDataPost(); GET /data polling unchanged.
//
// Usage: node test/lua_data_page_sim.js [index.html] [--old]   (exit code 1 if a check fails)
//        --old: a page without [LUA DATA] (e.g. 2.2.18): the checks of "0 POST /data" must fail.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');

const args = process.argv.slice(2);
const OLD = args.includes('--old');
const file = args.find(a => !a.startsWith('--')) || path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(file, 'utf8');
const js = [...html.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');

function braceFrom(i) {
  let k = js.indexOf('{', i), depth = 0;
  for(; k < js.length; k++) {
    const c = js[k];
    if(c == '{') depth++;
    else if(c == '}' && --depth == 0) return js.slice(i, k + 1);
  }
  throw new Error('unbalanced');
}
function fnSrc(name) { const i = js.indexOf('function ' + name + '('); if(i < 0) throw new Error('no function ' + name); return braceFrom(i); }
function varSrc(name) { const m = js.match(new RegExp('\\n\\s*var ' + name + ' = [\\s\\S]*?;\\s*(//.*)?\\n')); if(!m) throw new Error('no var ' + name); return m[0]; }
function blockSrc(tag) {
  const a = js.indexOf('// [' + tag + ' BEGIN]'), b = js.indexOf('// [' + tag + ' END]');
  return (a < 0 || b < 0) ? '' : js.slice(a, b);
}

let fails = 0, nchecks = 0;
function check(name, ok, info) {
  nchecks++;
  if(!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (info !== undefined && (!ok || process.env.VERBOSE) ? '  [' + info + ']' : ''));
}

const APP = 'lock_in+pid';

// ---- environment: clock, jQuery Deferred, $.ajax against the nginx model ---------------------------------------------
function env(o) {
  o = o || {};
  const clock = { t: 0, q: [], seq: 0,
    at(t, f) { const id = ++this.seq; this.q.push({ t, f, id }); this.q.sort((a, b) => a.t - b.t || a.id - b.id); return id; },
    after(d, f) { return this.at(this.t + d, f); },
    run(until) { while(this.q.length && this.q[0].t <= until) { const e = this.q.shift(); this.t = e.t; e.f(); } this.t = Math.max(this.t, until); } };
  const $ = {};
  $.extend = function () { let a = Array.from(arguments); if(a[0] === true) a = a.slice(1);
    const t = a[0]; for(let i = 1; i < a.length; i++) Object.assign(t, a[i] || {}); return t; };
  $.isEmptyObject = x => Object.keys(x).length == 0;
  $.Deferred = function () {
    let st = null, a, dn = [], fl = [], al = [];
    const run = () => { (st == 'r' ? dn : fl).forEach(f => f.apply(null, a)); al.forEach(f => f.apply(null, a)); dn = []; fl = []; al = []; };
    const p = { done(f) { dn.push(f); if(st) run(); return p; }, fail(f) { fl.push(f); if(st) run(); return p; },
                always(f) { al.push(f); if(st) run(); return p; }, promise() { return p; } };
    p.resolve = (...x) => { if(!st) { st = 'r'; a = x; run(); } return p; };
    p.reject = (...x) => { if(!st) { st = 'j'; a = x; run(); } return p; };
    return p;
  };
  // nginx model. srv.lua: 'ok' | 404 | 405 | 'hang' | 500 ; srv.loaded: our App id, another one or ''
  const srv = { lua: o.lua === undefined ? 'ok' : o.lua, loaded: o.loaded === undefined ? APP : o.loaded, lat: 2,
                lua_first_ms: o.lua_first_ms || 0, lua_served: 0, p: { xmin: 0, xmax: 10, kp: 0, trig_mode: 0 },
                reqs: [], root_fds: 0, hang_n: 0 };
  function answer() {
    if(srv.loaded !== APP) return { app: { id: srv.loaded }, status: 'ERROR',
      reason: 'Application not loaded (' + APP + ')' + (srv.loaded ? '; loaded: ' + srv.loaded : '') };
    return { app: { id: APP }, datasets: { params: Object.assign({}, srv.p) }, status: 'OK' };
  }
  $.ajax = req => {
    const d = $.Deferred();
    const r = { t: clock.t, url: req.url, type: req.type || 'GET', body: req.data ? JSON.parse(req.data) : null };
    srv.reqs.push(r);
    let settled = false;
    if(req.timeout) clock.after(req.timeout, () => { if(!settled) { settled = true; r.res = 'timeout'; d.reject({ status: 0 }, 'timeout'); } });
    const reply = (ms, f) => clock.after(ms, () => { if(!settled) { settled = true; f(); } });
    const apply = () => { if(srv.loaded === APP && r.body) Object.assign(srv.p, r.body.datasets.params); };
    if(r.type == 'POST' && r.url == '/' + APP + '/data') {
      if(srv.lua === 404 || srv.lua === 405) { reply(srv.lat, () => { r.res = srv.lua; d.reject({ status: srv.lua }, 'error'); }); }
      else if(srv.lua === 500) { reply(srv.lat, () => { r.res = 500; d.reject({ status: 500 }, 'error'); }); }
      else if(srv.lua === 'hang' && srv.hang_n > 0) { srv.hang_n--; apply(); /* served, answer lost */ }
      else {
        const ms = srv.lat + (srv.lua_served++ == 0 ? srv.lua_first_ms : 0);
        reply(ms, () => { apply(); r.res = 200; d.resolve(answer(), 'success', { status: 200 }); });
      }
    }
    else if(r.type == 'POST' && r.url == '/data') {
      srv.root_fds++;                     // rp_module: this connection stays open in the nginx worker
      reply(srv.lat, () => { apply(); r.res = 200; d.resolve(answer().app.id === '' ? { app: { id: '' }, status: 'ERROR' } : answer(), 'success', { status: 200 }); });
    }
    else reply(srv.lat, () => { r.res = 404; d.reject({ status: 404 }, 'error'); });
    return d.promise();
  };
  const warns = [];
  const ctx = { $, JSON, Object, Math, Date: { now: () => clock.t }, setTimeout: (f, ms) => clock.after(ms, f),
                console: { log() {}, info() {}, warn(m) { warns.push(String(m)); } } };
  vm.createContext(ctx);
  let code = ['app_id', 'root_url', 'post_url', 'post_chunk_timeout', 'post_chunk_retries'].map(varSrc).join('\n');
  code += '\nvar post_inflight = 0, last_post_end = 0;\n';
  code += blockSrc('LUA DATA') + '\n';
  code += ['postEnd', 'probeApp', 'postParamsChunks'].map(fnSrc).join('\n');
  code += '\nthis.__get = function(e){return eval(e)};';
  vm.runInContext(code, ctx);
  const get = e => ctx.__get(e);
  const E = { clock, srv, get, warns,
    run(ms) { clock.run(clock.t + (ms === undefined ? 20000 : ms)); },
    probe() { let res = 'pending'; get('probeApp')().done(v => { res = v; }); E.run(); return res; },
    send(chunks, info) { let res = 'pending'; get('postParamsChunks')(chunks, get('post_chunk_timeout'), get('post_chunk_retries'), info)
                         .done(d => { res = d; }).fail(() => { res = 'rejected'; }); E.run(); return res; },
    mode() { return get("typeof app_data_mode === 'undefined' ? undefined : app_data_mode"); },
    to(url) { return srv.reqs.filter(r => r.type == 'POST' && r.url == url); },
    app() { return E.to('/' + APP + '/data'); },
    root() { return E.to('/data'); },
  };
  return E;
}

console.log('=== POST <App>/data with fallback to /data (' + file + ')' + (OLD ? ' --old' : '') + ' ===');
const hasBlock = blockSrc('LUA DATA') !== '';
check('0 [LUA DATA] block in the page', hasBlock === !OLD);

// ---- 1. endpoint present ---------------------------------------------------------------------------------------------
{
  const E = env();
  const id = E.probe();
  check('1.1 probe: our App id through <App>/data, 0 POST /data', id === APP && E.app().length == 1 && E.root().length == 0,
        `${id} app ${E.app().length} root ${E.root().length}`);
  const d = E.send([{ kp: 5 }, { xmin: 1, xmax: 2 }, { trig_mode: 2 }]);
  check('1.2 chunked send (3 chunks): 3 POST <App>/data in order, resolves with the last answer (all params)',
        d && d.datasets && d.datasets.params.trig_mode == 2 && d.datasets.params.kp == 5 && E.app().length == 4 &&
        E.root().length == 0 && E.app()[3].body.datasets.params.trig_mode == 2, JSON.stringify(d).slice(0, 120));
  for(let i = 0; i < 100; i++) E.send([{ kp: i }]);
  check('1.3 100 more sends: 100 POST <App>/data, 0 POST /data (0 fds left open on the board)',
        E.app().length == 104 && E.srv.root_fds == 0 && E.srv.p.kp == 99, `app ${E.app().length} fds ${E.srv.root_fds}`);
  check('1.4 post_inflight back to 0, mode "app"', E.get('post_inflight') === 0 && E.mode() === 'app');
}

// ---- 2. endpoint missing (404 / 405) -----------------------------------------------------------------------------------
for(const code of [404, 405]) {
  const E = env({ lua: code });
  const id = E.probe();
  check(`2.${code}.1 probe with <App>/data ${code}: falls back to POST /data and gets our id`,
        id === APP && E.app().length == 1 && E.root().length == 1, `${id} app ${E.app().length} root ${E.root().length}`);
  const d = E.send([{ kp: 7 }, { trig_mode: 1 }]);
  for(let i = 0; i < 9; i++) E.send([{ kp: i }]);
  check(`2.${code}.2 the next sends go straight to /data (no ${code} per POST): 11 POST /data, still 1 try of <App>/data`,
        d && d.datasets.params.kp == 7 && E.root().length == 12 && E.app().length == 1 && E.mode() === 'root',
        `root ${E.root().length} app ${E.app().length}`);
  check(`2.${code}.3 a console warning names the endpoint and the fd; post_inflight 0`,
        E.warns.length == 1 && /answered \d+ .*POST \/data instead/.test(E.warns[0]) && E.get('post_inflight') === 0, E.warns.join(' | '));
  // first POST of a page in 'unknown' mode is a send (no probe before): falls back in the same call
  const F = env({ lua: code });
  const d2 = F.send([{ kp: 3 }]);
  check(`2.${code}.4 a send before any probe: the same body to /data at once, resolved with its answer`,
        d2 && d2.datasets && d2.datasets.params.kp == 3 && F.app().length == 1 && F.root().length == 1 &&
        JSON.stringify(F.root()[0].body) === JSON.stringify(F.app()[0].body));
}

// ---- 3. Retry / Restart after nginx restart ---------------------------------------------------------------------------
{
  const E = env({ lua: 404 });
  E.probe();
  E.send([{ kp: 1 }]);
  E.srv.lua = 'ok';                       // systemctl restart redpitaya_nginx: the location of the App is there now
  E.send([{ kp: 2 }]);
  const rootBefore = E.root().length;
  check('3.1 mode "root" kept until the next probe (a send after the restart still goes to /data)', rootBefore == 3);
  const id = E.probe();
  E.send([{ kp: 3 }]);
  check('3.2 Retry / Restart (probeApp()): <App>/data again, and the sends after it too',
        id === APP && E.root().length == rootBefore && E.mode() === 'app' && E.srv.p.kp == 3,
        `root ${E.root().length} mode ${E.mode()}`);
}

// ---- 4. timeouts and errors -------------------------------------------------------------------------------------------
{
  const E = env({ lua: 'hang' });
  E.probe();                             // hang_n 0: the probe is answered
  E.srv.hang_n = 1;                      // the next POST is served but its answer is lost
  const info = { window_unsure: false };
  const d = E.send([{ xmin: 0, xmax: 5, kp: 9 }], info);
  const posts = E.app().slice(1);
  check('4.1 timed-out chunk: retried on <App>/data (no fallback on a timeout), the retry without xmin/xmax (v2.3.32)',
        d && d.datasets && posts.length == 2 && !('xmin' in posts[1].body.datasets.params) && posts[1].body.datasets.params.kp == 9 &&
        info.window_unsure === true && E.root().length == 0, posts.map(p => JSON.stringify(p.body.datasets.params)).join(' '));
  E.srv.hang_n = 100;
  const r = E.send([{ kp: 4 }]);
  check('4.2 never answered: 1 + post_chunk_retries tries, then rejected (E3 of sendParams(), as before), 0 POST /data',
        r === 'rejected' && E.app().length == 1 + 2 + 1 + E.get('post_chunk_retries') && E.root().length == 0 &&
        E.get('post_inflight') === 0, `${r} app ${E.app().length}`);
  const F = env({ lua: 500 });
  const r2 = F.send([{ kp: 4 }]);
  check('4.3 Lua error (500): rejected, no fallback to /data', r2 === 'rejected' && F.root().length == 0 && F.app().length == 1);
}

// ---- 5. probe answers ---------------------------------------------------------------------------------------------------
{
  const E = env({ loaded: 'main_menu' });
  check('5.1 another App loaded: probe -> its id (status ERROR of data.lua), nothing applied', E.probe() === 'main_menu' && E.root().length == 0);
  const F = env({ loaded: '' });
  check('5.2 no App loaded: probe -> ""', F.probe() === '' && F.root().length == 0);
  const G = env({ lua: 'hang' });
  G.srv.hang_n = 100;
  check('5.3 no answer: probe -> null (after its timeout)', G.probe() === null && G.get('post_inflight') === 0);
  const H = env({ lua_first_ms: 3500 });
  check('5.4 first Lua request after an nginx restart (3.5 s): within the timeout of the probe', H.probe() === APP && H.root().length == 0);
}

// ---- 6. static checks of the page -------------------------------------------------------------------------------------
{
  const block = blockSrc('LUA DATA');
  const rest = js.replace(block, '');
  // the other POST of the page is /set_client_id (Lua location of the Ecosystem: no leak)
  const calls = [...rest.matchAll(/\$\.ajax\(\{[^}]*type\s*:\s*'POST'[^}]*\}/g)].map(m => m[0]);
  const bad = calls.filter(c => !/url:\s*root_url \+ '\/set_client_id'/.test(c));
  check('6.1 no other POST in the page (besides /set_client_id): every POST of params goes through appDataPost(), post_url only there',
        bad.length == 0 && !/url:\s*post_url/.test(rest) && calls.length == 1, `${bad.length} outside: ${bad.join(' | ').slice(0, 160)}`);
  check('6.2 GET /data polling unchanged (get_url = /data in doGetData())',
        /var get_url = root_url \+ '\/data';/.test(js) && /url:\s*get_url/.test(fnSrc('doGetData')));
  check('6.3 app_data_url = root_url + "/" + app_id + "/data" (the location of nginx.conf)',
        /var app_data_url = root_url \+ '\/' \+ app_id \+ '\/data';/.test(block));
  const cf = path.join(path.dirname(file), 'nginx.conf'), conf = fs.existsSync(cf) ? fs.readFileSync(cf, 'utf8') : '';
  check('6.4 nginx.conf: location = /' + APP + '/data with content_by_lua_file of lua/data.lua',
        new RegExp('location = /' + APP.replace(/\+/g, '\\+') + '/data \\{[^}]*content_by_lua_file /opt/redpitaya/www/apps/' +
                   APP.replace(/\+/g, '\\+') + '/lua/data\\.lua;').test(conf) || !fs.existsSync(path.join(path.dirname(file), 'lua')));
}

console.log('=== ' + nchecks + ' checks, ' + fails + ' failed ===');
process.exit(fails ? 1 : 0);
