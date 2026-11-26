#!/usr/bin/env node
// v2.2.17 (2nd commit): calibration in the display of the page ([CALIB DISPLAY] block of index.html) and Raw Mode.
//   1. calibSigScale(): scale of each kind of signal with no calibration params (old controller: 8192 counts = 1 V),
//      with the calibration of RP2 (Gen1, format 1) and of a Gen2 Pro v2.0 (format 6), the values of test/calib_test.c.
//   2. The same table as the controller (src/sig_scale.h, compiled with gcc: test/sig_scale_dump.c): 800 cases.
//   3. Parsers with units (Level trigger, click on the plot, Amp. p-p / Offset of the Ramp Controller): the integer
//      that the FPGA gets gives back the voltage typed (V = (n + c) k / 8192).
//   4. Labels of the page (real lock_ramp_step_update(), lock_pidA_update(), lock_ctrl_update(), rampFreqText() with a
//      mocked jQuery): mV calibrated with Raw Mode off, the integers ("counts") with Raw Mode on, nominal without the
//      calibration params.
//   5. Static checks of the C: Measure without offset in Raw Mode, scales of the scope from sig_scale.h, the read-only
//      calib_* params.
//
// Usage:  node test/calib_display_sim.js [index.html]   (sources in ../src; exit code 1 on failure)
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path'), cp = require('child_process'), os = require('os');

const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith('--')) || path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(file, 'utf8');
const js = [...html.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');
const srcDir = path.join(__dirname, '..', 'src');
const readSrc = n => { try { return fs.readFileSync(path.join(srcDir, n), 'utf8'); } catch(e) { return ''; } };

function braceFrom(i) {
  let d = 0;
  for(let k = js.indexOf('{', i); k < js.length; k++) {
    if(js[k] == '{') d++;
    else if(js[k] == '}' && --d == 0) return js.slice(i, k + 1);
  }
  return '';
}
function fnSrc(name) { const i = js.indexOf('function ' + name + '('); return i < 0 ? '' : braceFrom(i); }
function blockSrc(tag) {
  const a = js.indexOf('// [' + tag + ' BEGIN]'), b = js.indexOf('// [' + tag + ' END]');
  return (a < 0 || b < 0) ? '' : js.slice(a, b);
}
function varSrc(name) {
  const m = new RegExp('var ' + name + '\\s*=\\s*').exec(js);
  if(!m) return '';
  const j = m.index + m[0].length;
  if(js[j] == '{') return braceFrom(m.index) + ';';
  return js.slice(m.index, js.indexOf(';', j) + 1);
}

let fails = 0, n = 0;
function check(name, cond, extra) {
  n++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (extra !== undefined ? '  [' + extra + ']' : ''));
  if(!cond) fails++;
}
const near = (a, b, tol) => Math.abs(a - b) <= (tol === undefined ? 1e-9 : tol);
const plain = s => String(s).replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ');

// calibration params of the page (read-only params of the controller, src/main.c)
const GEN1 = { calib_in1_lv: 1, calib_in1_hv: 20, calib_in2_lv: 1, calib_in2_hv: 20, calib_in1_offs_lv: 210, calib_in1_offs_hv: 0,
               calib_in2_offs_lv: -20, calib_in2_offs_hv: 0, calib_out1_fs: 1.0489, calib_out2_fs: 1.0489, calib_out1_offs: 0,
               calib_out2_offs: 0 };
const GEN2 = { calib_in1_lv: 1.14665, calib_in1_hv: 28.9156, calib_in2_lv: 1.14637, calib_in2_hv: 28.9116, calib_in1_offs_lv: 0,
               calib_in1_offs_hv: -1, calib_in2_offs_lv: 6, calib_in2_offs_hv: 5, calib_out1_fs: 2.3210, calib_out2_fs: 2.3234,
               calib_out1_offs: 290, calib_out2_offs: 301 };
const BASE = { lock_osc_raw_mode: 0, gain_ch1: 0, gain_ch2: 0, prb_att_ch1: 0, prb_att_ch2: 0, lock_out1_sw: 12, lock_out2_sw: 13,
               lock_pidA_sw: 0, lock_pidB_sw: 0, lock_lock_trig_sw: 0 };
const P = (cal, extra) => Object.assign({}, BASE, cal || {}, extra || {});

// ---- pure functions ---------------------------------------------------------------------------------------------
const blk = blockSrc('CALIB DISPLAY');
check('0.1 [CALIB DISPLAY] block in the page', blk.length > 0);
const ctx = { Math, Number, String, isFinite, parseFloat, console };
vm.createContext(ctx);
vm.runInContext(fnSrc('toFixedNz') + '\n' + blk + '\n' + varSrc('lock_trig_level_units') + '\n' +
                ['parseUnitValue', 'parseTrigLevel', 'clickToTrigLevel', 'parseRampCounts'].map(fnSrc).join('\n') +
                '\nthis.__get = function(e) { return eval(e); };', ctx);
const G = e => ctx.__get(e);
const S = (p, sig) => G('calibSigScale')(p, sig);
const osc = sw => G('calibSigOfOsc')(sw);

// ---- 1. scales --------------------------------------------------------------------------------------------------
{
  const nom = P(null);
  const all = ['in1', 'in2', 'int', 'ctrl_A', 'ramp_A', 'pidA_out', 'aux_A', 'ctrl_B', 'ramp_B', 'pidB_out', 'aux_B', 'sin_ref',
               'pidA_in', 'pidB_in', 'zero'];
  check('1.1 no calib params (older controller): every signal 8192 counts = 1 V, offset 0',
        all.every(s => S(nom, s).k === 1 && S(nom, s).c === 0));
  const g1 = P(GEN1);
  check('1.2 Gen1 RP2: in1 LV k 1, c +210; in2 LV k 1, c -20', S(g1, 'in1').k === 1 && S(g1, 'in1').c === 210 &&
        S(g1, 'in2').k === 1 && S(g1, 'in2').c === -20);
  check('1.3 Gen1 RP2: internal k 1 c 0; outputs k 1.0489 c 0', S(g1, 'int').k === 1 && S(g1, 'int').c === 0 &&
        ['ctrl_A', 'ramp_A', 'pidA_out', 'aux_A', 'ctrl_B'].every(s => S(g1, s).k === 1.0489 && S(g1, s).c === 0));
  const g2 = P(GEN2);
  check('1.4 Gen2: internal = mean of LV (1.14651)', near(S(g2, 'int').k, (1.14665 + 1.14637) / 2));
  check('1.5 Gen2: in1 / in2 LV with their own full scale and correction', S(g2, 'in1').k === 1.14665 && S(g2, 'in1').c === 0 &&
        S(g2, 'in2').k === 1.14637 && S(g2, 'in2').c === 6);
  const g2h = P(GEN2, { gain_ch1: 1, gain_ch2: 1 });
  check('1.6 Gen2 HV both: in1 28.9156 c -1, internal mean of HV (28.9136)', S(g2h, 'in1').k === 28.9156 && S(g2h, 'in1').c === -1 &&
        near(S(g2h, 'int').k, (28.9156 + 28.9116) / 2));
  const g2m = P(GEN2, { gain_ch1: 1, gain_ch2: 0 });
  check('1.7 Gen2 IN1 HV / IN2 LV: internal = mean of LV (approximate rule), in1 HV, in2 LV',
        near(S(g2m, 'int').k, (1.14665 + 1.14637) / 2) && S(g2m, 'in1').k === 28.9156 && S(g2m, 'in2').k === 1.14637);
  const g2a = P(GEN2, { prb_att_ch1: 1, prb_att_ch2: 1 });
  const g2am = P(GEN2, { prb_att_ch1: 1, prb_att_ch2: 0 });
  check('1.8 probe x10 on both: internal x10; only on IN1: in1 x10, internal LV x1',
        near(S(g2a, 'int').k, 11.4651, 1e-9) && near(S(g2am, 'in1').k, 11.4665, 1e-9) && near(S(g2am, 'int').k, 1.14651, 1e-9));
  check('1.9 Gen2, ctrl_A on OUT1: ctrl_A and Ramp A k 2.3210 c -290 (offset once), PID A out k 2.3210 c 0',
        S(g2, 'ctrl_A').k === 2.321 && S(g2, 'ctrl_A').c === -290 && S(g2, 'ramp_A').c === -290 &&
        S(g2, 'pidA_out').k === 2.321 && S(g2, 'pidA_out').c === 0);
  const g2o = P(GEN2, { lock_out1_sw: 0, lock_out2_sw: 12 });
  check('1.10 Gen2, ctrl_A on OUT2 (OUT1 off): Ramp A k 2.3234 c -301', S(g2o, 'ramp_A').k === 2.3234 && S(g2o, 'ramp_A').c === -301);
  const g2p = P(GEN2, { lock_out1_sw: 11, lock_out2_sw: 0 });
  check('1.11 Gen2, PID A out on OUT1: PID A out c -290, Ramp A same DAC without offset',
        S(g2p, 'pidA_out').c === -290 && S(g2p, 'ramp_A').k === 2.321 && S(g2p, 'ramp_A').c === 0);
  const g2n = P(GEN2, { lock_out1_sw: 1, lock_out2_sw: 2 });
  check('1.12 Gen2, nothing of the chains routed: chain A -> OUT1, chain B -> OUT2, no offset',
        S(g2n, 'ramp_A').k === 2.321 && S(g2n, 'ramp_A').c === 0 && S(g2n, 'ramp_B').k === 2.3234 && S(g2n, 'ramp_B').c === 0);
  const g2r = P(GEN2, { lock_out1_sw: 4, lock_out2_sw: 13 });
  check('1.13 Gen2, sin_ref on OUT1: DAC 1 with offset; cos_1f not routed: internal',
        S(g2r, 'sin_ref').k === 2.321 && S(g2r, 'sin_ref').c === -290 && near(S(g2r, 'cos_1f').k, 1.14651) && S(g2r, 'cos_1f').c === 0);
  const g2i = P(GEN2, { lock_pidA_sw: 10, lock_pidB_sw: 3 });
  check('1.14 pidA_in = Ramp A (pidA_sw 10): scale of Ramp A; pidB_in = F1o: internal',
        S(g2i, 'pidA_in').k === 2.321 && S(g2i, 'pidA_in').c === -290 && near(S(g2i, 'pidB_in').k, 1.14651) && S(g2i, 'pidB_in').c === 0);
  check('1.15 selectors: scope 1 in1, 4 ctrl_A, 6 ramp_A, 8 pidA_in, 22 (Xo) int; lock trig 12 in1, 10 ramp_A, 0 int',
        osc(1) === 'in1' && osc(4) === 'ctrl_A' && osc(6) === 'ramp_A' && osc(8) === 'pidA_in' && osc(22) === 'int' &&
        G('calibSigOfTrig')(12) === 'in1' && G('calibSigOfTrig')(10) === 'ramp_A' && G('calibSigOfTrig')(0) === 'int');
  check('1.16 raw flag follows lock_osc_raw_mode', S(P(GEN2, { lock_osc_raw_mode: 1 }), 'in1').raw === true && S(g2, 'in1').raw === false);
}

// ---- 2. same table as the controller (src/sig_scale.h) -----------------------------------------------------------
{
  let out = null, why = '';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sigscale_'));
  try {
    const exe = path.join(tmp, 'dump');
    cp.execFileSync('gcc', ['-Wall', '-Werror', '-I' + srcDir, '-o', exe, path.join(__dirname, 'sig_scale_dump.c'),
                          path.join(srcDir, 'calib.c'), '-lm'], { stdio: 'pipe' });
    out = cp.execFileSync(exe, { encoding: 'utf8' });
  } catch(e) { why = String(e.message).split('\n')[0]; }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch(e) {}
  if(out === null) check('2.0 gcc + test/sig_scale_dump.c', false, why);
  else {
    let bad = 0, cnt = 0, first = '';
    const kinds = { input: 0, int: 1, out: 2 };
    for(const line of out.trim().split('\n')) {
      const v = line.trim().split(/\s+/).map(Number);
      const p = P(v[0] ? GEN2 : GEN1, { gain_ch1: v[2], gain_ch2: v[3], prb_att_ch1: v[4], prb_att_ch2: v[5], lock_out1_sw: v[6],
                                         lock_out2_sw: v[7], lock_pidA_sw: v[8], lock_pidB_sw: v[9] });
      const s = S(p, osc(v[1]));
      cnt++;
      // full scales: the C stores them as V * 2^32 / 100 (rounded): relative 1e-6
      if(!(Math.abs(s.k - v[10]) <= 1e-6 * v[10] + 1e-7) || s.c !== v[11] || kinds[s.kind] !== v[12]) {
        bad++;
        if(!first) first = line + ' -> page ' + JSON.stringify(s);
      }
    }
    check('2.1 page = controller (sig_scale.h) for ' + cnt + ' cases (Gen1 / Gen2, random settings and scope signals)',
          cnt === 800 && bad === 0, bad ? bad + ' differ, e.g. ' + first : '');
  }
}

// ---- 3. parsers --------------------------------------------------------------------------------------------------
{
  const g2 = P(GEN2), sr = S(g2, 'ramp_A'), si = S(g2, 'int'), s1 = S(P(GEN1), 'in1');
  const ptl = (str, s) => G('parseTrigLevel')(str, s);
  check('3.1 Level trigger, internal Gen2: "0.1 V" -> 715, "100 mV" -> 715, "100" / "100 counts" / "1e2" -> 100',
        ptl('0.1 V', si) === 715 && ptl('100 mV', si) === 715 && ptl('100', si) === 100 && ptl('100 counts', si) === 100 && ptl('1e2', si) === 100,
        [ptl('0.1 V', si), ptl('100 mV', si), ptl('100', si), ptl('100 counts', si), ptl('1e2', si)].join(' '));
  check('3.2 Level trigger, in1 Gen1 (correction +210): "0 V" -> -210, without scale (old sims) "0.1 V" -> 819',
        ptl('0 V', s1) === -210 && ptl('0.1 V') === 819, ptl('0 V', s1) + ' ' + ptl('0.1 V'));
  const n = ptl('1 V', sr), back = G('calibToV')(n, sr);
  check('3.3 Level trigger on Ramp A, Gen2 with ctrl_A on OUT1: "1 V" -> 3820, and back 1 V (within half a count)',
        n === 3820 && Math.abs(back - 1) <= 0.5 * sr.k / 8192, n + ' -> ' + back.toFixed(6) + ' V');
  const ctl = G('clickToTrigLevel');
  check('3.4 click on the plot: 0.1 V internal Gen2 -> 715, raw 1234.4 -> 1234, no scale 0.6207 -> 5085',
        ctl(0.1, 0, si) === 715 && ctl(1234.4, 1, si) === 1234 && ctl(0.6207, 0) === 5085);
  const prc = G('parseRampCounts');
  check('3.5 Ramp Controller Gen2: Offset "1 V" -> 3820 (offset of the DAC), Amp. p-p "1 V" -> 3530 (no offset), "500" -> 500',
        prc('1 V', sr) === 3820 && prc('1 V', sr, true) === 3530 && prc('500', sr) === 500 && prc('500 mV') === 4096,
        [prc('1 V', sr), prc('1 V', sr, true), prc('500', sr), prc('500 mV')].join(' '));
  const g1r = S(P(GEN1), 'ramp_A');
  check('3.6 Ramp Gen1 (DAC 1.0489 V): "0.5 V" -> 3905 (was 4096)', prc('0.5 V', g1r) === 3905, prc('0.5 V', g1r));
  const txt = G('calibMvText');
  check('3.7 calibMvText: Gen1 Ramp 5000 -> "640 mV" (was 610), span; Raw -> "5000 counts", half -> "0.5 counts"',
        plain(txt(5000, g1r, 0)) === '640 mV' && plain(txt(5000, Object.assign({}, g1r, { raw: true }), 0)) === '5000 counts' &&
        plain(txt(0.5, Object.assign({}, g1r, { raw: true }), 1)) === '0.5 counts' && plain(txt(-290, sr, 0)) === '-164 mV' &&
        plain(txt(-290, sr, 0, true)) === '-82 mV', [txt(5000, g1r, 0), txt(-290, sr, 0), txt(-290, sr, 0, true)].map(plain).join(' | '));
}

// ---- 4. labels of the page ---------------------------------------------------------------------------------------
const elems = {};
function E(id) {
  if(!elems[id]) elems[id] = { id, value: '', html: '', prop: {}, data: {}, cls: {} };
  return elems[id];
}
function jq(sel) {
  const id = String(sel).replace(/^#/, '');
  const e = E(id);
  const o = {
    0: e, length: 1,
    val(v) { if(v === undefined) return e.value; e.value = String(v); return o; },
    html(v) { if(v === undefined) return e.html; e.html = String(v); return o; },
    text(v) { if(v === undefined) return e.html; e.html = String(v); return o; },
    prop(k, v) { if(v === undefined) return e.prop[k]; e.prop[k] = v; return o; },
    data(k) { return e.data[k]; },
    addClass() { return o; }, removeClass() { return o; }, toggle() { return o; }, show() { return o; }, hide() { return o; },
    is() { return false; }, blur() { return o; }, css() { return o; }, attr() { return o; }, hasClass() { return false; },
  };
  return o;
}
jq.isNumeric = v => !isNaN(parseFloat(v)) && isFinite(v);
jq.inArray = (v, a) => a.indexOf(v);
function uiCtx(local, withCalib) {
  const c = { $: jq, console, Math, Number, parseFloat, parseInt, isNaN, isFinite, String, Object,
              params: { local: local, original: local },
              parseLocalFloat: v => parseFloat(String(v).replace(',', '.')) };
  vm.createContext(c);
  let src = varSrc('units') + '\n' + varSrc('magni') + '\n' + varSrc('lock_trig_time_units') + '\n' + varSrc('ramp_fclk') + '\n' + varSrc('ramp_step_max') + '\n' + varSrc('lock_trig_level_units') + '\n';
  src += 'var ramp_step, lock_ramp_low_lim, lock_ramp_hig_lim, lock_ramp_B_factor, lock_ramp_sawtooth, period, oom, val, txt, mult, sgn_tag, tau;\n';
  src += 'var pidA_sp, pidA_kp, pidA_ki, pidA_kd, pidB_sp, pidB_kp, pidB_ki, pidB_kd, setpoint, timeval, lock_ctrl_aux_trig_type;\n';
  src += 'var lock_ramp_step_arr, lock_ramp_low_lim_arr, lock_ramp_hig_lim_arr, lock_ramp_B_factor_arr, ramp_step_arr;\n';
  src += 'var lock_pidA_sp_arr, lock_pidA_kp_arr, lock_pidA_ki_arr, lock_pidA_kd_arr;\n';
  src += 'var trig_time, trig_val, aux_trig_type;\n';
  for(const f of ['toFixedNz', 'rampPeriodCycles', 'rampStepsPerPeriod', 'rampStepForPeriod', 'rampParseStep', 'lock_ramp_step_update',
                  'lock_pidA_update', 'parseUnitValue', 'parseTrigTime', 'parseTrigLevel', 'lockTrigScale', 'lock_ctrl_update'])
    src += fnSrc(f) + '\n';
  if(withCalib) src += blockSrc('CALIB DISPLAY') + '\n';
  src += 'function trigFromGraphMsg() {}\nfunction lockQuickBtns() {}\n';
  src += 'this.__get = function(e) { return eval(e); };';
  vm.runInContext(src, c);
  return c;
}
function setFields(v) { for(const k in v) E(k).value = String(v[k]); }
{
  const fields = { lock_ramp_step: 400, lock_ramp_low_lim: -5000, lock_ramp_hig_lim: 5000, lock_ramp_B_factor: 4096,
                   lock_pidA_sp: 1000, lock_pidA_kp: 100, lock_pidA_ki: 0, lock_pidA_kd: 0, lock_pidA_PSR: 3, lock_pidA_ISR: 8,
                   lock_pidA_DSR: 0, lock_pidA_SAT: 13, lock_lock_trig_val: 0, lock_lock_trig_time_val: 0, lock_ctrl_aux_trig_type: 2 };
  const run = (local, withCalib) => {
    setFields(fields);
    for(const id of ['lock_ramp_low_lim_text', 'lock_ramp_hig_lim_text', 'lock_ramp_text', 'lock_pidA_sp_text', 'lock_lock_trig_val_text'])
      E(id).html = '';
    const c = uiCtx(local, withCalib);
    let err = '';
    try { c.__get('lock_ramp_step_update')(); } catch(e) { err += 'ramp: ' + e.message + ' '; }
    try { c.__get('lock_pidA_update')(); } catch(e) { err += 'pidA: ' + e.message + ' '; }
    try { c.__get('lock_ctrl_update')(); } catch(e) { err += 'ctrl: ' + e.message + ' '; }
    return { lo: plain(E('lock_ramp_low_lim_text').html), hi: plain(E('lock_ramp_hig_lim_text').html),
             ramp: plain(E('lock_ramp_text').html), sp: plain(E('lock_pidA_sp_text').html), trg: plain(E('lock_lock_trig_val_text').html), err };
  };
  const PL = (cal, extra) => Object.assign({ lock_ramp_sawtooth: 0, lock_pidA_PSR: 3, lock_pidA_ISR: 8, lock_pidA_DSR: 0, lock_pidA_SAT: 13 },
                                           P(cal, extra));
  const r0 = run(PL(null), false);
  check('4.1 without [CALIB DISPLAY] (as the other node sims): labels as 2.2.16 (-610 / 610 mV, 1221 mVpp, 122.09 mV, 0 mV)',
        !r0.err && r0.lo === '-610 mV' && r0.hi === '610 mV' && /1221 mVpp/.test(r0.ramp) && r0.sp === '122.09 mV' && r0.trg === 'Vtrg = 0 mV',
        JSON.stringify(r0));
  const rn = run(PL(null), true);
  check('4.2 with the block, no calib params (older controller): the same mV (setpoint / 8192: 122.07 mV, it was / 8191: 122.09)',
        !rn.err && rn.lo === '-610 mV' && rn.hi === '610 mV' && /1221 mVpp/.test(rn.ramp) && rn.sp === '122.07 mV', JSON.stringify(rn));
  const r1 = run(PL(GEN1), true);
  check('4.3 Gen1 RP2: Ramp -640 / 640 mV, 1280 mVpp (DAC 1.0489 V, +4.9 %); setpoint 122.07 mV; Vtrg 0 mV (error)',
        !r1.err && r1.lo === '-640 mV' && r1.hi === '640 mV' && /1280 mVpp/.test(r1.ramp) && r1.sp === '122.07 mV' && r1.trg === 'Vtrg = 0 mV',
        JSON.stringify(r1));
  const r1t = run(PL(GEN1, { lock_lock_trig_sw: 12 }), true);
  check('4.4 Gen1 RP2, level trigger on in1 (LV correction +210): 0 counts = 26 mV', !r1t.err && r1t.trg === 'Vtrg = 26 mV', JSON.stringify(r1t));
  const r2 = run(PL(GEN2), true);
  check('4.5 Gen2, ctrl_A on OUT1: Ramp -1499 / 1334 mV ((n - 290) x 2.321 / 8192), 2833 mVpp, -82.2 mVdc; setpoint 139.95 mV',
        !r2.err && r2.lo === '-1499 mV' && r2.hi === '1334 mV' && /2833 mVpp/.test(r2.ramp) && /-82\.2 mVdc/.test(r2.ramp) && r2.sp === '139.95 mV',
        JSON.stringify(r2));
  const rr = run(PL(GEN2, { lock_osc_raw_mode: 1, lock_lock_trig_sw: 12 }), true);
  check('4.6 Raw Mode (Gen2): the integers, no scale, no offset: -5000 / 5000 counts, 10000 counts pp, 0 counts dc, 1000, 0',
        !rr.err && rr.lo === '-5000 counts' && rr.hi === '5000 counts' && /10000 countspp/.test(rr.ramp) && /0 countsdc/.test(rr.ramp) &&
        rr.sp === '1000 counts' && rr.trg === 'Vtrg = 0 counts', JSON.stringify(rr));
  // a voltage typed in the ramp limit is converted with the calibration (Gen2, ctrl_A on OUT1)
  fields.lock_ramp_hig_lim = '1 V';
  const rv = run(PL(GEN2), true);
  check('4.7 Gen2: "1 V" typed in Ramp hig lim -> 3820 counts, label 1000 mV', E('lock_ramp_hig_lim').value === '3820' && rv.hi === '1000 mV',
        E('lock_ramp_hig_lim').value + ' ' + rv.hi);
  fields.lock_ramp_hig_lim = 5000;
  fields.lock_pidA_sp = '0.5 V';
  const rs = run(PL(GEN1), true);
  check('4.8 "0.5 V" typed in PID A setpoint (Gen1, error): 4096 counts, label 500.00 mV (parseInt gave 0 before)',
        E('lock_pidA_sp').value === '4096' && rs.sp === '500.00 mV', E('lock_pidA_sp').value + ' ' + rs.sp);
  fields.lock_pidA_sp = 1000;
}

// ---- 4b. lock-in display and Y range ----------------------------------------------------------------------------
{
  const d = fnSrc('display_update');
  check('4.9 display_update(): X .. F3 in V with the internal factor / 2047 / 8192; Raw Mode: the integers (scl = 1)',
        /calibSigScale\(params\.local, 'int'\)\.k \/ 2047 \/ 8192/.test(d) && /if\(set_raw\) scl = 1;/.test(d));
  const u = fnSrc('updateRanges');
  check('4.10 updateRanges(): Raw Mode in counts (no mV / V)', /yunit = 'counts'/.test(u) && /yrange < 1 && !yraw/.test(u));
  check('4.11 calib_* are read-only keys (not sent, not saved in a config)', /'calib_in1_lv,calib_in1_hv/.test(js) &&
        /calib_out1_offs,calib_out2_offs'\)\.split/.test(js));
  check('4.12 loadParams(): labels written again when calibDisplayKey() changes', /cdk !== calib_display_key/.test(fnSrc('loadParams')));
}

// ---- 5. C --------------------------------------------------------------------------------------------------------
{
  const w = readSrc('worker.c'), m = readSrc('main.c'), h = readSrc('main.h');
  const mc = w.slice(w.indexOf('int rp_osc_meas_convert('));
  check('5.1 worker.c rp_osc_meas_convert(): no calibration offset in Raw Mode',
        /LOCK_OSC_RAW_MODE\]\.value > 0\)\s*\n\s*cal_dc_offs = 0;/.test(mc.slice(0, 800)));
  check('5.2 worker.c: channel full scales and offsets from sig_scale.h', /rp_sig_osc_scale\(rp_calib_params, curr_params, 0, &ch1_max_adc_v/.test(w) &&
        /rp_sig_osc_scale\(rp_calib_params, rp_osc_params, 0, NULL, cha_offs\)/.test(w) && !/fe_fsg1/.test(w));
  check('5.3 main.c get_scales() from sig_scale.h; routing / PID inputs update the worker', /rp_sig_osc_scale\(&rp_main_calib_params, p, 0/.test(m) &&
        /p_idx == LOCK_OUT1_SW\) \|\| \(p_idx == LOCK_OUT2_SW\)/.test(m));
  const names = ['calib_in1_lv', 'calib_in1_hv', 'calib_in2_lv', 'calib_in2_hv', 'calib_in1_offs_lv', 'calib_in1_offs_hv', 'calib_in2_offs_lv',
                 'calib_in2_offs_hv', 'calib_out1_fs', 'calib_out2_fs', 'calib_out1_offs', 'calib_out2_offs'];
  check('5.4 main.c: 12 read-only calib_* params after calib_status, PARAMS_NUM 238',
        names.every(k => new RegExp('"' + k + '"\\s*,[^}]*, 0, 1,').test(m)) && /#define PARAMS_NUM\s+238/.test(h));
}

console.log('=== ' + n + ' checks, ' + fails + ' failed ===');
process.exit(fails ? 1 : 0);
