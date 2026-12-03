
# Devbuild  changes

## v2.2.20 - 2026-12-03 - Icon of the App in the App menu of OS 2.07 (info/icon/128|256|512.png)

- FIXED icon of the App in the App menu of Red Pitaya OS 2.07: the menu loads `<App>/info/icon/128.png` (2.04 read
  `info/icon.png`), so the App was shown without its icon. ADDED `lock_in+pid/info/icon/128.png`, `256.png` and `512.png`,
  rendered from `resources/logo.svg` with Inkscape (`--export-area-page`); `info/icon.png` kept for OS 2.04 and older.
  Only the icon and the version changed. Checked in the App menu of RP2 (OS 2.07).

## v2.2.19 - 2026-11-29 - POST <App>/data: the fd leak of POST /data in nginx fixed (Lua endpoint; port of lock_in+pid_harmonic 2.3.34; C controller + web page + nginx.conf, FPGA unchanged)

Every `POST /data` (the params sent by the page, its probe of the loaded App)
left its connection open in the nginx worker of the board until the worker died (1 fd per POST, also on OS 2.07;
`reportes/nginx_close_wait.md`, `nginx_close_wait_faseB.md`, Apps folder): the `rp_module` of the Ecosystem never
finalizes those requests. Fix: variant **L** of `reportes/portar_fix_nginx_masters.md`, the same as `lock_in+pid_harmonic`
2.3.34 (`rp_lock-in_pid_h` `3a5f7c1` + `02423fe`, board test PASS on OS 2.07 and 2.04-35 for its build 77). GET /data
(polling) does not leak and is unchanged; the App keeps running when the tab is closed, as before.

- ADDED `location = /lock_in+pid/data` in `nginx.conf` -> `lua/data.lua` (LuaJIT FFI, in the nginx worker) -- the first Lua location of this App:
  reads the body with `ngx.req.read_body()` (the request is finalized: no fd left), calls `rp_lua_data()` of the
  `controllerhf.so` only if this App is the one the rp_module runs (`rp_module_ctx`: `app.id` and `app.init_func`; a
  `.so` only still mapped after the App list of the menu is never called) through `dlopen(RTLD_NOW | RTLD_NOLOAD)`
  (never a second copy). Same JSON in and out as POST /data; with another App running it answers status ERROR and that
  App's id ('' if none); a body that is not JSON gets status ERROR; more than `PARAMS_NUM` params, status ERROR "Too many
  parameters", nothing applied; without `rp_module_ctx`, HTTP 404 (the clients then use POST /data).
- ADDED the sources **common to the lock-in Apps** (`lockin-transport-common v1`, canonical copy in `rp_lock-in_pid_h`,
  copied with its `resources/sync_transport.sh --apply`; do not edit them here): `src/lua_data.c` (frozen FFI signature
  `const char *rp_lua_data(const char *body, int len)`), `src/lua_json.c` / `lua_json.h` (symbols hidden), `lua/data.lua`
  (rev 1.1, App id from the URI) and the `[LUA DATA]` block of `index.html`. App id of the C answers:
  `-DLUA_DATA_APP_ID` = the App folder (`src/Makefile`).
- CHANGED page: `probeApp()` and `postParamsChunks()` POST through `appDataPost()` ([LUA DATA]) to `<App>/data`; if it
  answers **404/405** (App installed and nginx not restarted, or an older install) the same body goes to `/data` as
  before, and so do the next POSTs until the next `probeApp()` (page load, Retry, Restart). Timeouts and other errors are
  not a fallback. Timeout of the probe 6 s (`app_data_probe_timeout`). Force X, claim / cautious mode, chunks of 600 B,
  deferred sends: unchanged.
- No Python client to change: this repo has no HTTP client (`resources/remote_control/control_hugo.py` goes over ssh
  and only GETs `bazaar?start=` on the board; `py/` runs on the board through `/dev/mem`).
- Packaging (`Makefile`): `lua/` in `target/`, `make upload` and `upload_app.sh`. The zip / tar.gz take only the entries of
  the App (`lock_in+pid`, `resources`, `upload_app.sh`, `CHANGELOG.md`, `README.md`), not `*`; `pkg_check` stops the build
  if `target/` holds anything else; `make tar` also writes `archive/<package>.md5` (md5 of every file of the package).
  **After installing, restart nginx** (`systemctl restart redpitaya_nginx`) so that it reads the new location; until
  then the page use `/data` (and leak) but work.
- Tests: `test/lua_data_test.py` (39 checks; C1-C7, the checks of control_finn.py, skipped: no HTTP client; host build of `lua_data.c` + `lua_json.c` +
  `test/lua_api_mock.c`, loaded / unloaded by `test/rp_module_mock.c`);
  `test/lua_data_page_sim.js` (26 checks; the page of 2.2.18 fails 22). The harnesses of `lock_capture_ui_sim`,
  `lock_ctrl_ui_sim`, `osc_presets_sim` and `config_load_window_sim` load [LUA DATA]; `auto_set_c_sim` defines the id.
  All the other sims and C tests pass.
- `controllerhf.so` rebuilt; FPGA unchanged. Package `lock_in+pid-2.2.19-38-devbuild` (not tested on a board yet; guide in
  `reportes/`, Apps folder).

## v2.2.18 - 2026-11-26 - Bug 11: no exponential notation in the lock-in displays; switch of the PID inputs in1 / in2 / in1-in2 (web page + display rule of the controller; FPGA unchanged)

- FIXED **bug 11** (found by testAgent in the board test of `lock_in+pid_harmonic` 2.3.33-75): with *Lock-in input*
  in2 and *Channel 2* HV the display F2 = 97 counts read `1.2e+2 uV`. `display_update()` gives `format_oom()` the
  number of digits of the integer of the FPGA (`String(lock_F2).length`) as the precision of `toPrecision()`; with the
  scale of HV ($\times 20$), of a probe ($\times 10$) or after the change of prefix, the value has more digits in its
  integer part than that and `toPrecision()` switched to exponential notation (also at a decade: 99.96 with precision 2
  gave `1.0e+2`). `format_oom()` now uses at least the digits of the integer part (115.7 µV → `116 uV`), also when the
  rounding reaches the next decade (99.96 → `100`) or 1000 (next prefix: 999.96 µV → `1.00 mV`), shows `---` for a value
  that is not finite and keeps the prefixes in p … T. The same function serves every lock-in display of the page
  (X, Y, R, ϕ, F1, F2, F3 and the square lock-in sqX, sqY, sqR, sqϕ) and the times of the lock capture: no label uses exponential notation any more. Web page only.
- ADDED the **one-line switch of the PID inputs fed directly by in1 / in2 / in1-in2** (`lock_pidA_sw` / `lock_pidB_sw` 22 / 23 / 24), as
  `lock_in+pid_harmonic2` 2.4.16, `_hf` 2.3.23 and `_sq` 2.0.12: `RP_SIG_PID_IN_CALIB` in `src/sig_scale.h` (controller:
  scope traces, Measure, trigger) and `calib_pid_in_calib` in the `[CALIB DISPLAY]` block of `index.html` (labels of the
  page), **default 0 / `false`** (nominal, 8192 counts = 1 V, the rule of 2.2.17: no change of behaviour). Pending decision of the user, so that all
  the lock-in Apps match; change both lines together (`test/calib_display_sim.js` checks that they agree and tests
  both positions against the C).
- Tests: `disp_labels_sim` 10/10 (new 11.1-11.3: the real `format_oom()` of the page, the case of the board, a sweep of 331 integers × 2 signs × 12 scales through the real `display_update()`; the page before this fix fails 3 of them), `calib_display_sim` 48/48 (new 1.14c, 1.14e, 2.2, 2.3; `test/sig_scale_dump.c` now draws the PID inputs 0 … 24, so 22 … 24 are in the 800 cases), the other tests unchanged and passing.
- `controllerhf.so` rebuilt; FPGA unchanged. Package `lock_in+pid-2.2.18-37-devbuild`. Not tested on a board.

## v2.2.17 - 2026-11-26 - Calibration of the EEPROM in the universal format (5 / 6, STEMlab 125-14 Gen2), ADC offset subtracted, LV offset, Gen2 DAC full scale (C controller + a warning on the page; FPGA unchanged)

Bug reported by a user of a **STEMlab 125-14 Pro v2.0 (Gen2)** with OS 2.07-48: with IN1 / IN2 in LV and nothing
connected the scope showed IN1 at a constant > 30 V and IN2 at ~0 V, and a known voltage was not measured right (the
official oscilloscope measured it right). Diagnosis in `reportes/gen2_resultados.md` (folder of the Apps): the
calibration of that board is stored in the **universal format 6** (both zones of the EEPROM), and `src/calib.c` read
40 bytes at `0x0008` with the layout of `apps-free/scope` (2013) whatever the format: IN1 LV full scale 29.5 V with an
offset of 262179 counts (saturated), IN2 LV 3.1 mV, OUT1 96.7 V. The raw ADC counts of the board were right
($\pm 25$ counts with the inputs open). Also on Gen1 boards whose user zone was rewritten by the calibration App of
the OS 2.x (reset → format 6, factory reset → format 5, `calib -dn` / `-in6`).

- FIXED **`src/calib.c` reads the format of the EEPROM** (byte 0 = `dataStructureId`), as the official library
  (`rp-api/api-hw-calib`, Release-2025.2), without linking it (pure C, read only):
  - **5 / 6 (universal):** 8-byte header and `count` items `{u16 id; i32 value}`; ids 9 / 11 (ADC gain LV), 10 / 12
    (offset LV), 17 / 19 (gain HV), 18 / 20 (offset HV), 1 / 3 (DAC gain), 2 / 4 (DAC offset). `gainCalc` =
    value / ($2^{28}/100$); full scales in the units of the App: LV = 16 · value, HV = 320 · value (exact). The Gen2 of
    the report: LV 1.1466 / 1.1464 V, HV 28.92 / 28.91 V, LV offsets 0 / −6, HV offsets 1 / −5, OUT 2.321 / 2.323 V
    (2 V / `gainCalc`), DAC offsets 290 / 301.
  - **1 or no header (old 125-14 layout):** as before; with a valid `magic` (`0xAABBCCDD` / `0xDDCCBBAA`, at `0x30`) the
    offset of the **LV** range is `fe_chX_hi_offs` (`0x34` / `0x38`) and the one at `0x18` / `0x1c` is the HV one;
    without it (0.9x) the single offset is used for both ranges.
  - The **user zone** (`0x0000`) is used; if it is not valid, the **factory zone** (`0x1c00`); if neither is,
    **nominal values** (1 V / 20 V, offsets 0, DAC 1 V or 2 V). Valid = known format and plausible values: LV full
    scale 0.5 … 2 V, HV 10 … 40 V, DAC 0.5 … 3 V, offsets within ±1000 counts (an erased or corrupt zone, or the
    universal format read as the old one, gives 100 V or 29 V full scales). One line `Calibration: …` in the log of
    the App (`/var/log/redpitaya_nginx/debug.log`) with the zone, the format, `hw_rev` and the values (offsets as stored
    in the EEPROM), plus the reason when a zone was rejected.
  - Model from `hw_rev=` of the U-Boot environment of the EEPROM (`0x1800`): `…_v2.0` = Gen2, DAC chip full scale 2 V
    (`be_chX_fs` = 2 V / `gainCalc`, and 2× the full scale of the old layout); otherwise 1 V as before.
- FIXED **sign of the ADC offset**: the official library subtracts the stored offset (`convert.hpp`:
  $V = (n_\mathrm{raw} - \mathrm{offset})\cdot\mathrm{gainCalc}\cdot 1\,\mathrm{V}/8192\cdot(1\,\vert\,20)$, also
  `rpbase` 0.95); `apps-free/scope` and this App added it. The fields `fe_chX_dc_offs*` of `rp_calib_params_t` now hold
  the correction added by `fpga.c` / `worker.c` (−offset), so the conversion code is unchanged. On RP2 (Gen1, format 1)
  IN2 open reads +22.8 counts in Raw Mode with a stored LV offset of +20: the subtraction centres it at 0.
- FIXED **offset of the LV range**: `worker.c` takes the offset of the input shown (`lock_oscA_sw` / `lock_oscB_sw` = in1
  / in2; none for internal signals) in the range of the channel (`gain_ch1` / `gain_ch2`, the same choice as its full
  scale): `rp_calib_adc_offs()`. Before, the HV offset (`0x18`) was used in both ranges.
- CHANGED nominal values (`rp_default_calib_params()`): 1 V / 20 V, offsets 0, DAC 1 V (they were the 0.6543 V /
  14.56 V / offset 585 of apps-free 0.9x, used when the EEPROM could not be read).
- ADDED read-only parameter **`calib_status`** (0 user zone, 1 factory zone, 2 nominal) and a small warning next to the
  title of the page when it is not 0 ("Calibration not recognised: using nominal values (1 V / 20 V)" / "User
  calibration not valid: using the factory calibration").
- **What changes on a Gen1 board with format 1 (RP2):** full scales and DAC identical; LV offset of IN1 +210 counts
  (+25.6 mV: stored −210, subtracted; before 0), IN2 −20 counts (−2.4 mV); HV unchanged (stored 0). On a board with a
  single 0.9x offset (no magic) the offset changes sign in both ranges.
- Not changed in the 1st commit (build 33; changed by the 2nd commit, below): the levels of the page in mV (ramp, set
  points, lock in/out, trigger in counts) still use 8192 counts = 1 V (no calibration), as the Python scripts of `py/` (`lock_from_registers.py`). On a Gen2 the DAC gives
  about 2 V / `gainCalc` for 8192 counts in Hi-Z (2.32 V on the board of the report), so the output labels are low by
  that factor, and the inputs read in counts are 1.15× (LV). The AWG of `generate.c` (which uses `be_chX_*`) is not
  used by this App. `resources/remote_control/` (`control_hugo.py`, `example.py`, `example_calibration.py`) parses
  `calib -r -v` with the names of format 1 and adds `FE_CHX_DC_offs`: format 1 only; `example_calibration.py` writes
  the EEPROM (`calib -w`) and must not be used on a board with format 5 / 6 (doc/Remote.md).
- Tests: new `test/calib_test.c` (host, linked with `src/calib.c` and `src/fpga.c`): EEPROM images built from the `od`
  dumps of the Gen2 board (both zones) and of RP2 (user format 1 with magic, factory without), garbage / zeros / erased /
  short images, corrupt universal zones (count 65535, a gain missing, offset 5000), Gen2 read as format 1, missing file:
  values, sources and flags as above, and the scope volts of `osc_fpga_cnv_cnt_to_v()` equal to the official formula
  (Gen2 $1.1\times10^{-7}$ V, RP2 exact): PASS 38/38. `test/auto_set_c_sim/` now feeds `calib.c` an EEPROM image with
  the old defaults (0.6543 V, correction +585) through `fake_fopen()`: 64 OK. `trig_level_test.c` and the 15 node sims
  pass.
- `controllerhf.so` rebuilt; FPGA unchanged (`fpga.bit.bin` `3ba3b00a…`, `red_pitaya.bit` `963dc38d…`).
  Package `lock_in+pid-2.2.17-33-devbuild`.

### v2.2.17, 4th commit (build 36) - Fixes of the board test of 2.2.17-34: lock-in titles after Raw Mode, rounded scope Level, "counts pp"

Found by the board test of 2.2.17-34 (RP2, `reportes/lock-in_pid.md`), also present in build 35. Web page only (C
controller and FPGA unchanged; `controllerhf.so` rebuilt only for the build number).

- FIXED (bug 10) **titles of the lock-in displays after Raw Mode on → off:** they stayed "X [int]", "Y [int]", "R [int]",
  "ϕ [deg]", "F1 [int]" … with the values already in V. `display_update()` remembered the previous mode with
  `$('#btn_disp_units').data('checked')`, a button that does not exist in this page (always `undefined`), so the branch
  that writes "X", "Y" … back never ran. Now `last_disp_units` is the Raw Mode of the last update.
- FIXED **scope trigger *Level* field with unrounded volts** (`0,249999689324`: `trig_level` is the page value / scale,
  shown × scale). The field (`trigLevelText()` and `updateTriggerSlider()`) rounds the volts to one decimal more than
  one ADC count needs (`trigLevelDecimals()`: 5 decimals at $\pm 1.08$ V, 4 with a probe ×10 / HV); Raw Mode whole
  counts as before. Display only: the parameter keeps its value, and leaving the field with the same (rounded) value
  does not replace the level by the rounded one. The units behaviour of the scope fields is unchanged (pending user).
- FIXED **missing space in Raw Mode:** "3124 countspp" / "2343 countsdc" (Ramp limits text and *Amp. p-p* / *Offset*
  of the Ramp Controller *freq* tab) → "3124 counts pp" / "2343 counts dc" (`calibSfx()`); volts as before
  ("1221 mVpp", "0.0 mVdc").
- Tests: new `test/disp_labels_sim.js` (real `display_update()` with a mocked jQuery, Raw Mode off / on / on / off / on
  / off: 7 checks; build 35 fails 3); `test/raw_trigger_sim.js` 1.7 rewritten (rounding), new 1.8, 1.9, 4.7, 4.8, 7.2b
  (58/58); `test/calib_display_sim.js` 4.6 expects "counts pp" / "counts dc" (44/44). Other node sims, `node --check`,
  `calib_test.c` 38/38, `trig_level_test` ALL PASS, `auto_set_c_sim` 70 OK.
- Package `lock_in+pid-2.2.17-36-devbuild` (FPGA unchanged).
- **Board test PASS** (RP2, Gen1 EEPROM format 1, 2026-11-26): titles after Raw Mode on → off, labels and typed
  units of the build 35 rule, traces/Measure with HV, lock-in displays following the *Lock-in input*, scope Level
  rounding, "counts pp", Raw Mode Measure, Config save/load. This build is released as **v2.2.17**. Note: with mixed
  input ranges (one LV, one HV) in1-in2 uses the mean of the two LV calibrations.

### v2.2.17, 3rd commit (build 35) - Final calibration rule of the display: inputs calibrated, ctrl_A / ctrl_B with the DAC, everything else nominal

Decision of the user after 2.2.17-34 (Raw Mode off; **Raw Mode on: plain integers everywhere, unchanged**). FPGA and
registers unchanged: only the volts shown (and the integer that a voltage typed with units gives).

| Signal | volts of 8192 counts ($k$) | correction $c$ |
|---|---|---|
| in1, in2 (scope traces, Measure, trigger, labels) | that input, its range × probe (as build 34) | its ADC offset (as build 34) |
| in1-in2 (level trigger 14) | mean of IN1 / IN2 (as build 34) | 0 |
| lock-in displays X, Y, R, F1 … F3, sqX … sqF (labels only) | **NEW:** input calibration of the *Lock-in input* (`lock_signal_sw`): in1 → IN1, in2 → IN2, in1-in2 → mean; others nominal (build 34: mean of IN1 / IN2) | 0 |
| ctrl_A, ctrl_B | DAC of the output they go to (as build 34) | −DAC offset if routed directly (as build 34) |
| everything else: error, Xo … sqFo / signal_i traces, PID inputs and set points, Ramp A / B, PID A / B out, aux_A / B, references routed or not, square refs | **CHANGED: nominal 1 V** (build 34: DAC scale for the output chain and routed references, mean input factor for the internal signals and the references not routed; the ramp of a routed ctrl also had the DAC offset) | 0 |

- CHANGED `src/sig_scale.h` (`rp_sig_scale()`; kinds `INPUT`, `MEAN`, `OUT`, `NOM`; new signals `RP_SIG_IN1_IN2`,
  `RP_SIG_LOCKIN`, `rp_sig_sel_t.signal_sw`, `rp_sig_of_signal_sw()`; `rp_sig_carries()` / `rp_sig_is_ref()` removed)
  and the `[CALIB DISPLAY]` block of `index.html` (`calibSigScale()`, kinds `'input'`, `'mean'`, `'out'`, `'nom'`,
  signals `'in1_in2'`, `'lockin'`; `calibDisplayKey()` also follows `lock_signal_sw`), identical rules.
  `display_update()` takes `calibSigScale(…, 'lockin')`.
- Effect on the page with Raw Mode off: Ramp hig / low lim, mVpp / mVdc, the *freq* tab (Amp. p-p, Offset, low, high and
  their `V` / `mV` input), PID A / B set points and $V_\mathrm{trg}$ for any trigger signal other than in1 / in2 /
  in1-in2 are 8192 counts = 1 V again on every board (RP2: Ramp lim 5000 counts = 610 mV; build 34: 640 mV; set point
  1000 counts = 122.07 mV on a Gen2, build 34: 139.95 mV). Scope traces / Measure / trigger of those signals: 1 V full
  scale.
- **ctrl = ramp + PID out holds in counts, not exactly in volts:** ctrl_A is shown with the DAC full scale and offset,
  Ramp A and PID A out with 1 V / 8192. Gen2 with ctrl_A on Out1, ramp 5000 counts, PID out 0: Ramp A 610 mV, ctrl_A
  $(5000-290)\cdot 2.321/8192$ = 1334 mV; RP2 (DAC 1.0489 V, offset 0): 610 / 640 mV.
- Units rule (checked, no code change needed): a lock-in field value with `V` / `mV` is converted with the scale of its
  signal above, a value without units is the integer as it is, with Raw Mode on and off (*Level trigger*, *Amp. p-p*,
  *Offset*; Ramp lim / PID set point are number fields: integers only). The scope *Level* does not follow it yet
  (plain number = V with Raw Mode off, counts with Raw Mode on; units ignored): pending decision of the user.
- Tests: `test/calib_display_sim.js` 44 checks (section 1 rewritten for the final rule, incl. lock-in displays by
  `lock_signal_sw` and in1-in2; 2.1 page = controller for 800 cases, now also `RP_SIG_LOCKIN` / `RP_SIG_IN1_IN2`
  through `test/sig_scale_dump.c`; parsers with the ctrl_A scale and the nominal ramp; labels; new 4.8b units rule in
  Raw Mode on / off); `auto_set_c_sim` new 11.22 (sin_ref not routed and Ramp A at 1 V): 70 OK; `calib_test.c` 38/38,
  `trig_level_test`, the other 15 node sims and `node --check` pass.

### v2.2.17, 2nd commit (build 34) - Calibration in the display of the page (Raw Mode off only), Raw Mode = plain integers

Decisions of the user after the board test of 2.2.17-33 (RP2): the mV of the page must use the calibration, **only in
the display and only with Raw Mode off**; **Raw Mode shows the integers of the FPGA without offset or scale**, for
inputs, outputs and internal signals. The FPGA gets the same integers as before for the same settings (FPGA and its
registers unchanged).

- ADDED **`src/sig_scale.h`** (header only, used by `main.c` and `worker.c`) and the block **`[CALIB DISPLAY]`** of
  `index.html`, with the same rules: a value $n$ is shown as $V = (n + c)\,k/8192$;
  - in1 / in2: $k$ = full scale of that input in its range (*Gain settings* Channel 1 = IN1, Channel 2 = IN2) × probe,
    $c$ = its ADC offset correction;
  - internal signals (error, in1-in2, signal_i, Xo … sqFo, PID inputs taken from them, references not routed, the
    lock-in displays): $k$ = mean of the IN1 / IN2 full scales of the range in use (× probe); IN1 and IN2 in different
    range or probe: mean of the LV full scales (approximate); $c$ = 0;
  - outputs (ctrl_A / B, Ramp A / B, PID A / B out, aux_A / B; references routed to Out1 / Out2): $k$ = full scale of
    the DAC of their output (`be_chX_fs` = $FS_\mathrm{DAC}/\mathrm{gainCalc}$; by `lock_out1_sw` / `lock_out2_sw`, else
    OUT1 for chain A, OUT2 for chain B); $c$ = −DAC offset only for the signal that is the integer of the DAC and, for
    a routed ctrl_A / ctrl_B, its ramp (ctrl = ramp + PID out: the offset counted once, so the integer of the ramp that
    gives the voltage typed is the one written to the DAC when the PID output is 0); 0 otherwise. Differences and
    amplitudes (mVpp, Amp. p-p) use $k$ only.
- CHANGED **scope traces, Measure table and scope trigger** (controller): each scope channel takes the scale of the
  signal it shows (`rp_sig_osc_scale()`, also `scale_ch1` / `scale_ch2` of `get_scales()`); before, channel A used the
  IN1 full scale (range of *Channel 1*) for any signal, also in2, Ramp A or ctrl_A (and B the IN2 one). A change of
  `lock_out1_sw` / `lock_out2_sw` / `lock_pidA_sw` / `lock_pidB_sw` now updates the scope worker (and is part of the
  settings of an acquisition).
- CHANGED **labels of the page** (Raw Mode off): Ramp hig / low lim, mVpp / mVdc, the *freq* tab (Amp. p-p, Offset, low,
  high), PID A / B set point (scale of the PID input; it divided by 8191), $V_\mathrm{trg}$ of the level trigger (scale
  of its *Signal for trigger*), the lock-in displays X … sqF (internal factor; it was 1 V = 8191). Voltages typed with
  units (*Level trigger*, *Amp. p-p*, *Offset*; the code of Ramp lim / PID sp, not reachable from their number fields)
  and the click on the plot for the level trigger give $n = \mathrm{round}(V \cdot 8192/k - c)$. The labels are written
  again when Raw Mode, the calibration, a range or a routing switch changes.
- ADDED 12 read-only params (not saved in configs): `calib_in1_lv`, `calib_in1_hv`, `calib_in2_lv`, `calib_in2_hv` (V of
  8192 counts), `calib_in1_offs_lv` … `calib_in2_offs_hv` (correction added, counts), `calib_out1_fs`, `calib_out2_fs` (V),
  `calib_out1_offs`, `calib_out2_offs` (DAC offset as stored, official sign). `PARAMS_NUM` 238.
- FIXED **Raw Mode: Measure table** (Min / Max / Avg) without the calibration offset (`rp_osc_meas_convert()`; on RP2 LV
  it showed Avg +146 with the trace at −63). Raw Mode also: the labels show `counts` (they showed mV of 8192 = 1 V), the
  lock-in displays the 28-bit registers as they are (they were divided by 2048; R rounded), the Y range of the plot in
  `counts` (it said "16384 V" and Y+ was always disabled). Traces and trigger level were already raw.
- FIXED the bars of the lock-in displays (they got the volts: always empty; now the integers, full bar $2^{27}$).
- FIXED "0.5 V" in PID set point (code path): `parseInt` gave 0 V.
- **Visible on a Gen1 board with format 1 (RP2):** inputs unchanged (1.0000 V / 20 V; internal labels $8192/8191$,
  e.g. set point 1000 counts 122.07 mV, was 122.09); **outputs +4.9 %**: the DAC full scale of the EEPROM is 1.0489 V
  (Ramp lim 5000 counts: 640 mV, was 610; 10000 counts p-p: 1280 mVpp, was 1221; "0.5 V" typed in *Offset* → 3905 counts,
  was 4096); traces of ctrl_A / Ramp A / PID out on the scope also ×1.0489 (and in HV no longer ×20); level trigger on
  in1 in LV shows the correction (0 counts = 26 mV). Without calibration (nominal): as before.
- **Gen2 (format 6 of the report):** internal 1.1465 V (LV) / 28.914 V (HV), DAC 2.321 / 2.323 V with offsets 290 / 301
  (with ctrl_A on Out1, Ramp lim 5000 counts = 1334 mV, "1 V" → 3820 counts).
- Configs: lock-in / ramp / PID / level trigger parameters are integers, so a config loads the same integers on any
  board (the volts shown follow each board); the scope *Level* (volts mode) and Y zoom are saved in volts, as before.
  `py/` not changed (8192 counts = 1 V).
- Tests: new `test/calib_display_sim.js` (41 checks: scales nominal / Gen1 / Gen2 / HV / mixed / probe / routing,
  800 random cases equal to the controller through `test/sig_scale_dump.c` compiled with gcc, parsers, the real
  label functions with Raw Mode on / off, static checks of the C); `auto_set_c_sim` 11.17-11.21 (Raw Measure, ctrl_A
  with the DAC full scale, in2 with the range of IN2, `calib_*`): 69 OK; `calib_test.c` 38/38, `trig_level_test` and
  the other 15 node sims pass unchanged (without `[CALIB DISPLAY]` they see 8192 counts = 1 V).
- `controllerhf.so` rebuilt; FPGA unchanged. Package `lock_in+pid-2.2.17-34-devbuild`.

## v2.2.16 - 2026-11-13 - Ramp Controller of lock_in+pid_plus 2.2.0 (as lock_in+pid_harmonic 2.3.31): tabs period / freq, Ramp period in s / ms, Lock osc. screen, Reset zoom whole / half, no stale Force X (web page only, no FPGA / C change)

Port of the Ramp Controller of `rp_lock-in_pid_plus` v2.2.0, taken from its port to `rp_lock-in_pid_h` v2.3.31
(`git diff v2.3.30 v2.3.31` of `index.html` and `test/`). Only `index.html` (and its tests): the FPGA
(`fpga.bit.bin` `3ba3b00a…`, `red_pitaya.bit` `963dc38d…`) and the sources of the C controller are those of 2.2.15
(`controllerhf.so` only rebuilt).

**This App has the triangle ramp only:** its `gen_ramp.v` is another version of the file (no `ramp_sawtooth` input,
no `lock_ramp_sawtooth` parameter in `src/main.c`), but its triangle is the same logic as the one of lock_in+pid_harmonic
/ pid_plus (`floor ? +1 : ceil ? -1 : slope ? +1 : -1`, one count every `step + 1` cycles of 8 ns), so: one period
N = 2·(hig − low) steps, T = N·(step+1)·8 ns, f = 125 MHz / (N·(step+1)), and the ramp always rises after the scan floor
(whatever *Scan direction*). Checked on the RTL by `test/ramp_mod_period_sim.sh` (PASS, 14 checks: triangle in both
directions, 400 / 1600 / 1140 cycles). `lock_ramp_step` is a float32 parameter of the controller written with `(int)`
(as in the other Apps): steps 0 … 2147483520 ($2^{31}-128$). The JavaScript formulas are the same as in the other
Apps: without `lock_ramp_sawtooth` (undefined) they give the triangle.

- ADDED **tabs *period* / *freq*** in the Ramp Controller (only the active one visible; changing the tab ends the edit
  in progress and reloads the fields from the board; last tab in `localStorage`, key `lockin_ramp_tab_lock_in+pid`;
  *Ramp B factor* outside the tabs). *freq*: **Frequency** (Hz, `2.5 kHz`, `500 mHz`) set to the nearest reachable
  frequency (float32 steps of `lock_ramp_step`), wheel ±1 / 10 / 100 / 1000 Hz (SHIFT / CTRL / both) with at least one
  step of the register; **Amp. p-p** / **Offset** in counts (also `mV` / `V`), text in mVpp / mVdc; changing the
  amplitude keeps the frequency set by the user. The content of the active tab is boxed by the line of the tabs.
- ADDED **Lock osc. screen** (checkbox under *Ramp B factor*, with a separator; off by default, not saved): Ext Trig =
  Scan floor, Source External, Mode Normal, window 0 … T/2 (the rise of the triangle); the time zoom (box,
  SHIFT + wheel, X±) becomes new ramp limits at the same frequency; the window follows any change of the ramp
  (tolerance $10^{-4}$); off: trigger and window kept, full time zoom back; Single, another Source / Ext Trig / Mode,
  AUTO turn it off; suspended during a Capture Lock.
- ADDED **Reset zoom alternates whole period / rising half** with Source External and Ext Trig = Scan floor (without
  Lock osc. screen) while the zoom is not touched; with Lock osc. screen, its window. Scan ceil, harmonic mod.,
  Square mod. and the other Ext Trig: one period / one memory as before.
- CHANGED **Ramp period** (tab *period*) is a text field: a number is steps, `s` / `seg` / `ms` / `us` give the whole
  period T = 2·(hig − low)·(step+1)·8 ns (nearest step; before, `s` / `ms` gave the step of (hig − low) steps, half the
  period); while typing nothing is sent, Enter / blur rewrite it in steps; a text that is not valid (or hig lim = low
  lim) restores the last value. Steps limited to 0 … 2147483520.
- CHANGED the three ramp checkboxes in two columns (Scan reset / Scan enable | Scan direction); no tooltips on
  *Ramp period* / *Frequency* (the help on a click on the *Ramp period* label stays). No Sawtooth checkbox is added.
- FIXED "-0 mV" labels (Ramp low / hig lim, mVpp / mVdc, Vtrg of the lock trigger): `toFixedNz()`.
- FIXED implicit global loop variables (`window.i`, `window.ii`): `var` in the loops.
- FIXED stale **Force X** of `GET /data` (`[FORCEX]` block, `getForceXApply()`): a GET that started before the last
  Reset zoom answer, or before a window set by the page / a POST, does not move the X axis back; the flag the server
  repeats is applied once. The forceX of the POST answer and of another client are applied as before.
- Tests: new `test/ramp_ui_sim.js` (65 checks; its sawtooth cases 1, 2.2, 4.6, 5.6, 6.2, 6.3 and 7.3 run only if the
  page has the `lock_ramp_sawtooth` checkbox: skipped here; 73/73 on the page of lock_in+pid_harmonic 2.3.31) and
  `test/forcex_race_sim.js` (7/7; with `--old` on 2.2.15: 4/6); `test/reset_zoom_sim.js` C1–C15 without the sawtooth
  case C9 (61 checks; the params have no `lock_ramp_sawtooth`, as the server); `test/trig_input_units_sim.js` case 10
  without the sawtooth sub-case (42); `minor_ui_sim.js` takes the new ramp functions; `config_load_window_sim`,
  `lock_capture_ui_sim`, `lock_ctrl_ui_sim`, `osc_presets_sim` take the `[FORCEX]` block. All 15 node sims pass.
- Pending (as in pid_plus 2.2.0): *Ramp hig / low lim* do not take mV / V; the wheel over *Ramp period* does not move
  the step above $2^{24}$ (float32).
- Board test of this first commit (testAgent, RP2, package 2.2.16-31, 2026-11-13;
  `reportes/lock-in_pid/2026-11-13_1806_v2216.md` in the Apps folder): **PASS except Force X**. Tabs (the last one
  survives a reload; 3 checkboxes in 2 columns, no Sawtooth), *freq* tab (100 Hz → step 77, 100.1603 Hz; wheel
  1/10/100/1000 Hz; `2.5 kHz` → 2, `500 mHz` → 15624, `500 mV` → 152 ±2048, `0.1 V` → −1229/2867), *Ramp period*
  `10 ms` → 77 (τ 9.98 ms), clamp 2147483520, `10 kg` restored, no "-0 mV", no tooltips; Lock osc. screen 0 … 4.992 ms
  with Scan direction 0 and 1 (zoom → limits as the model, 0.2 Hz: 0 … 2.5 s with continuous update, Single turns it
  off); Reset zoom 9.984 / 4.992 ms alternating, Scan ceil 9.984 ms, harmonic mod. hp 0 and Square mod. sqp 0 → 0 …
  20.16 µs, sqp 49 → 0 … 0.8 µs, never alternating; regression (Config load, Capture Lock, AUTO, harmonic and square
  lock-ins) PASS. **Force X 19/21**: the 2nd click of Reset zoom was lost twice, when the POST of the 1st click fell in
  a ~2 s hang of nginx and was retried: fixed below.

### Force X of a retried POST (same tag v2.2.16, moved to the commit with this fix; from lock_in+pid_plus 2.2.1)

Port of the fix of `rp_lock-in_pid_plus` v2.2.1 (`a8d4b0b`; see its CHANGELOG). Only `index.html` and
`test/forcex_race_sim.js`; FPGA and C sources unchanged (`controllerhf.so` only rebuilt). In `index.html` the new code
is marked `v2.2.16 (plus 2.2.1)`. Bug found by testAgent in lock_in+pid 2.2.16 (Force X 19 of 21) and lock_in+pid_harmonic2
2.4.14 (27 of 28): `reportes/lock-in_pid/2026-11-13_1806_v2216.md`.
- **Fixed — the 2nd click of Reset Zoom lost when the POST of the 1st one is retried.** nginx hangs ~2 s every
  ~3 min; if the POST of the 1st click (0 … T) falls in a hang it gets no answer in `post_chunk_timeout` (2 s) and is
  sent again with the same body, while the 2nd click (0 … T/2) waits. The answer of the retry (`forcex_flag` 1 with
  0 … T) put the axis back to 0 … T and the waiting POST sent 0 … T again. Now (`[FORCEX]` block) the answer of a POST
  during which the page set the X window itself (`xwin_gen` moved) does not set the window: `forceXStaleKeep()` keeps
  the window of the page in the units of the answer and `xwin_resend` makes the next POST send it; no forceX of a GET
  /data is applied while a window of the page is not sent yet (`xwin_pending`), and a forceX of a GET that is not
  applied does not change the time units of the page (`forceXUnitsKeep()`). (First round; superseded by the second round below:) the retry kept the same body on purpose
  (the timed-out POST may have been served in other units).
- **Fixed — a parameter changed back to its previous value during a POST in flight was lost** (a GET answered meanwhile
  carried the old server value). `post_sent`: for the keys of the POST in flight a GET answer does not replace
  `params.local` and `unsent_base` keeps the sent value.
- Tests: `test/forcex_race_sim.js` case 5 (timeout + retry + 2nd click during the wait, 12 runs, kp changed during the
  wait): 12/12; with the previous `index.html` (`--old`) 5c and 5e fail.

#### Second round (same tag, moved): the timed-out POST that the server did serve

Board test of testAgent with the first round (`reportes/lock-in_pid/2026-11-13_1848_forcex_retry.md`): it worked when the
timed-out POST never reached the server (32/32), but failed always when it did (hook `__serve = true`, the realistic case:
nginx hangs ~2 s and then serves it; pid 0/6, h2 0/2, also _h and sq). `src/main.c` reads `xmin`/`xmax` in its current
units (`time_units` is read-only) and protects a forced window only for `FORCEX_STALE_MS` (1.5 s): the retry with the same
body (0 … 9984 in µs) was read in ms and sent the server to s, and the window the page sent next was ignored (while
`forcex_state` is 1 a window more than 33× away from the forced one is not taken). No C change; in `index.html`
(marked `v2.2.16 (plus 2.2.1)`):
- `postParamsChunks(.., post_info)`: the retry of a timed-out chunk goes **without `xmin`/`xmax`** (all the other values
  are absolute; a chunk left empty carries `auto_flag` 0, a no-op), and `post_info.window_unsure` makes `sendParams()`
  treat the answer as stale: the window of the page is sent again in the units of that answer (the units of the server).
- Every POST that sends a window checks that the answer has it (`xWindowTaken()`: same window in seconds, tolerance
  $10^{-4}$ of its width). An answer with `forcex_flag` 1 and another window (the server kept its forced one) is also
  stale: the page keeps its window and sends it again after `forcex_hold_ms` = 1.7 s (> `FORCEX_STALE_MS`), up to 3
  times in a row (then it takes the window of the server). While that resend waits, POSTs for other changes go without
  `xmin`/`xmax` and their answers do not set the window either. AUTO cancels a pending resend.
- GET /data: a GET whose forceX is not applied never changes the time units of the page (also with `forcex_flag` 0:
  the server may have ended the forceX while the page still had its window in the old units); the forceX of a GET is
  put on the axis before `loadParams()`.
- Tests: `test/forcex_race_sim.js` with a server model that follows `src/main.c` (forcex_state, ratio 0.03,
  FORCEX_STALE_MS, `GUI_XMIN`/`GUI_XMAX` in float32), new cases 6 (POST served at once with its answer lost, retry; from s
  and from µs; 2nd click before and during the retry, 1 or 2 lost answers; also not served: 16 runs) and 7 (a zoom the
  server ignores in forcex_state, sent again later): 19/19. With the first round (`--old`) 6b, 6c and 7b fail.
- Board test of the first round (testAgent, RP2, package 2.2.16-32, `reportes/lock-in_pid/2026-11-13_1848_forcex_retry.md`):
  with the timed-out POST not served (`__serve = false`) 2nd click at 0.3 / 1 / 1.9 s 11/11, `__hold = 2` 3/3, kp
  A→B→A / A→B→C kept, no hook regression and the original point 7 (20/20) PASS; with the POST served (`__serve =
  true`) **0/6** (the case fixed by the second round).
- Board test of the second round (testAgent, RP2, `c6b4006`, `reportes/lock-in_pid/2026-11-13_2312_forcex_retry2.md`):
  **PASS**. `__serve = true`: 15/15 from an axis in µs and 6/6 from s (2nd click at 0.3 / 1 / 1.9 s; the retry goes
  without `xmin`/`xmax` and the page sends 0 … 4.992 ms again; page and server at 0 … 4.992 ms, units 1, after 5 s),
  `__hold = 2` 3/3 valid (one more run met a real nginx hang and ended, as designed, in the E3 dialog after the
  retries), `__serve = false` 3/3, zoom right after a change of units (sent again ~1.7 s later) 3/3, kp A→B→A kept,
  the original point 7 (20 quick clicks without hook) 20/20, no console errors.
- LOCK MODE (`test_files/lock_test.md`) was not run: there is no `lock_mode` config of this App and RP1 runs
  `dummy_simulator` without its LPF; not verifiable on the current bench.
- Documentation (`doc/*.md`, README) updated for v2.2.16 in the commit that carries the tag `v2.2.16`.

## v2.2.15 - 2026-10-24 - AUTO trigger level at the middle of the signal with a calibration offset or a full scale other than 1 V; Raw Mode half counts (C controller; page: version and comments only; no FPGA change; as lock_in+pid_harmonic 2.3.30)

Port of lock_in+pid_harmonic 2.3.30 (same code in this App). Issues of the AUTO found in the review of v2.2.14 (the half
count was seen on RP2 by testAgent, 2026-10-24 21:44; the other two do not show on RP1 / RP2).

- FIXED (C controller): **AUTO in volts with a calibration offset** (`fe_chX_dc_offs` of the input, from the EEPROM;
  RP2's are 0): the AUTO measures the signal with samples corrected by the offset, but the threshold registers compare
  raw samples. The threshold of its period search added the offset a second time (one offset **above** the middle),
  and the level it left had no offset at all (threshold and page line one offset **below** the middle of the trace).
  Now both are the middle of the signal in raw counts, and the level is the normalized voltage that the acquisition
  path turns into that threshold (`osc_fpga_cnv_cnt_to_trig_v()` with the calibration and user offsets): the *Level*
  shown by the page is the middle of the trace. Its period search compares raw samples with raw limits (a signal
  smaller than the offset gave no period) and its Y range no longer mixes raw and corrected counts.
- FIXED (C controller): **AUTO in volts with a normalized full scale other than 1 V** (`fe_ch1_fs_g_hi` of the EEPROM;
  RP1 / RP2 have exactly 1 V, a typical factory calibration ~1.07 V): the level and the Y range were stored as
  counts / 8192, but a normalized value is counts × full scale / 8192 (the acquisition converts the level with that
  full scale, the page multiplies by chX full scale / that full scale): both were scaled by 1 / full scale (~7 %).
- With offsets 0 and a full scale of 1 V (RP1 / RP2) the volts AUTO gives the same result as before.
- FIXED (C controller): **Raw Mode, half counts**: the AUTO left a level of half a count (e.g. −2.5) that the page
  showed as −2 (`Math.round`) while the controller wrote −3 (`roundf`). Now the AUTO gives a whole count rounded as the
  page, and `osc_fpga_cnv_cnt_to_trig_v()` rounds a level with a fraction (e.g. from a remote client) the same way
  (`floor(x + 0.5)`): the Level field and the threshold register always agree.
- Tests: `test/auto_set_c_sim` section 11, new checks 11.10-11.16 (calibration offset 585 and normalized full scale
  0.6543 V of the harness: volts AUTO threshold of the search and of the acquisitions that follow at the middle, level
  shown by the page = middle of the trace, Y range in V, Raw AUTO with a middle of −2.5 → −2 in level and register,
  half counts from a remote client; with the sources of v2.2.14, 6 fail: 11.13 already passed);
  `test/trig_level_test.c`: levels with a fraction (±0.25, ±0.5, ±0.75) give the count the page shows (with the
  `src/fpga.c` of v2.2.14, 64004 fail); `test/raw_trigger_sim.js`: section 9 (page and controller round half counts
  the same way) and code checks 8.4, 8.6-8.9 (53 checks; with the sources of v2.2.14, 5 fail).

## v2.2.14 - 2026-10-24 - Raw Mode: scope trigger level in ADC counts (C controller + web page, no FPGA change; as lock_in+pid_harmonic 2.3.29)

Port of lock_in+pid_harmonic 2.3.29 (same code in this App). Bug found in `rp_dummy2` (which inherited this code),
present in all earlier versions: with **Raw Mode** on, the *Level* of the scope trigger did not work.
- FIXED (C controller): in Raw Mode the page sends the level in ADC counts, but the controller passed it to
  `osc_fpga_update_params()`, which converts **volts** to counts: 100 counts were taken as 100 V and the threshold
  saturated (8191 minus the calibration offset; −3000 even wrapped to a positive threshold), so Normal / Single never
  triggered for a level other than 0. Now `rp_osc_trig_level_v()` (`src/worker.c`) turns the counts into the voltage
  that `osc_fpga_cnv_v_to_cnt()` maps back to exactly those counts (`osc_fpga_cnv_cnt_to_trig_v()`, `src/fpga.c`, with
  the calibration offset of the input selected by OscA / OscB and the user offset). A level beyond 8191 − calibration
  offset saturates there, as in volts mode.
- FIXED (C controller): AUTO in Raw Mode: the level of its search left the calibration offset out, its result (counts)
  was then applied as volts, and its Y range (counts) was scaled and clipped to ±1000 (`min_y` / `max_y` (`_norm`)
  limits, now ±20000; not scaled in Raw Mode). Volts mode unchanged.
- FIXED (web page): *Level* field, slider (and its drag) and trigger line in counts in Raw Mode (whole counts,
  −8192 … 8191; they used the volts scale and ±1), in V otherwise (± full scale); out-of-range values limited before
  sending; unit `counts` / `V` next to the field. The **Raw Mode** button converts the level (counts = V × 8192 / full
  scale at gain 1). *Config → load* of a config with the other Raw Mode sets Y to the Reset zoom range of its mode
  once (its level is not converted). The page opened in Raw Mode starts with Y ±8192 (it was ±1 count).
- Tests: new `test/raw_trigger_sim.js` (45 checks; the page of 2.2.13 fails 31) and `test/trig_level_test.c` (real
  `src/fpga.c`); `test/auto_set_c_sim` section 11 (thresholds written by the real controller in Raw Mode, AUTO in Raw
  Mode; the sources of 2.2.13 fail 6 of its 10 checks); `lock_capture_ui_sim.js`, `lock_ctrl_ui_sim.js`,
  `osc_presets_sim.js` load the new `[RAW TRIGGER]` block.

## v2.2.13 - 2026-10-20 - Quick trigger buttons time / level / time+level in Lock Control; fixed lost time/level and re-lock with a POST in flight (as lock_in+pid_harmonic 2.3.28)

Port of lock_in+pid_harmonic 2.3.28 (web page only, no FPGA / C change; same code, the lock trigger options and
the Choose from graph / Fire on click code of this App are the same as there). Requested by the user (2026-10-20).
- ADDED: **Lock Control**: three small buttons stacked between **Trigger Lock** and **Lock Now**: **time** (orange),
  **level** (blue), **time+level** (purple). A click on one of them sets the lock trigger type (Time trigger / Level
  Trigger / Level+time Trigger) and waits for a click on the graph, as *Choose from graph* (the *config* section is not
  opened): the button stays filled, the cursor over the scope is a crosshair and a short message
  (`#lock_quick_trig_msg`) is drawn over the rows below (state label, checkboxes) without moving the panel. The click
  on the graph sets the type and the time (from the scan floor) and / or the level and fires **Trigger Lock** at once
  (whatever *Fire on click* says), with **Capture Lock** if it is checked. Nothing is sent while waiting (an ARMED /
  LOCKED lock is kept until the click, then released and armed again). A 2nd click on the same button, Esc or
  *Choose from graph* cancel; another of the three buttons changes the type.
- CHANGED: layout of that row: *Trigger Lock*, the column of the three buttons and *Lock Now* are one centered flex row
  (column as tall as the big buttons, which are a bit larger: 16 px font, 60 px high); a container query makes all of
  them a bit smaller in a narrow left column (row < 235 px, e.g. 1366 px wide windows).
- FIXED: a click with *Choose from graph* + *Fire on click* while another POST was in flight lost the new time / level
  (`loadParams()`, `trigger_just_set`, wrote them as already sent; Trigger Lock fired with the old values). Now only
  the values already sent are protected; pending ones are sent after that POST.
- FIXED: with the lock LOCKED and a POST in flight at the click on the graph, neither the release nor the new request
  was sent (the send queued during a POST runs 100 ms after its answer and `lockWhenIdle()` did not wait for it). Now
  it is kept in `send_que_timer` and `lockWhenIdle()` waits for it: the release goes first, then the request.
- Tests: new `test/lock_quick_trig_sim.js` (57 checks, harness of `lock_capture_ui_sim.js`; the page of 2.2.12 fails 51).
  The other node tests unchanged and passing.

## 2.2.12 - "Load last config on init", Load last config / Reset to defaults; Lock Control below Outputs (as lock_in+pid_harmonic 2.3.27)

Port of lock_in+pid_harmonic 2.3.27 (web page only, no FPGA / C change). Requested by the user (2026-10-20): the App
opened with the parameters of a previous session; the user wants to choose.
- CHANGED: **Lock Control** panel moved right below **Outputs** in the left column (Oscilloscope, Outputs, Lock Control, Lock-in modules, Ramp Controller, PIDs modules).
- CHANGED: the state that the page saves automatically (`saveState()`, every ~2 s and after each POST) is now also kept in
  **localStorage** (`lockin_last_state_lock_in+pid`, shared by the tabs, survives closing the browser): the **last config**.
  The tab state (`sessionStorage`, used by *Restart*) is kept as before.
- ADDED (Config dialog) checkbox **Load last config on init** (`#load_last_on_init`), **checked by default**, saved in
  localStorage (`lockin_load_last_on_init_lock_in+pid`). When the page starts the App (main menu, new tab, F5): checked, the
  last config is restored; unchecked, only `def_params` are sent (defaults of `src/main.c`). Ramp / PIDs of a restored
  config follow *Don't turn on PIDs and Ramp on config loading*; lock requests are never restored.
- ADDED (Config dialog) buttons **Load last config** and **Reset to defaults**: they close the dialog and restart the App
  (reload; stopped and started as when it is opened, FPGA reloaded) with the last config / with the defaults, whatever
  the checkbox says. Reset to defaults = a fresh App (no table of defaults in the page), lock open, no lock request.
- ADDED hold (`lockin_last_hold_lock_in+pid`): opened with the defaults, the last config is kept until the user changes a
  parameter (time window / Y axis alone do not count), so *Load last config* brings it back.
- *Restart* (took control, error dialogs) and the automatic restarts still restore the tab state; an App already running
  when the page opens keeps its state (stopped and started for Load last config / Reset to defaults).
- Tests: new `test/last_config_sim.js` (35 checks; the page of 2.2.11 fails). The other node tests unchanged and passing.

## 2.2.11 - Auto waits for the trigger; "Don't turn on PIDs and Ramp on config loading" unchecked by default (as lock_in+pid_harmonic 2.3.26)

Requested by the user (2026-10-19): loading a config switched the scan off; it should start scanning if it was
scanning when the config was saved. This change is in the web page only.

### Changed (web page)
- The option **Don't turn on PIDs and Ramp on config loading** (Config dialog, `#load_config_block_start`) is kept
  but is now **unchecked by default** (it was checked). Unchecked, *Config → load* (and *Load file*, which goes through
  the same load) and the restore of the tab state after a start / *Restart* (`restoreState()`) set
  `lock_ctrl_aux_ramp_enable_ctrl`, `lock_ctrl_aux_pidA_enable_ctrl`, `lock_ctrl_aux_pidB_enable_ctrl` and
  `lock_ramp_enable` (*Scan enable*) as saved. Checked, they are set to 0 as before. The lock requests
  (`lock_ctrl_aux_lock_now`, `lock_ctrl_aux_launch_lock_trig`) and the other transient commands
  (`state_transient_zero`) are never loaded, with or without the option.
- The option is not saved (configs, tab state, localStorage): every page load starts unchecked. The checkbox has
  `autocomplete="off"` (a browser that restores form fields on reload, e.g. Firefox on F5, could otherwise show a
  state different from the variable)
  and the variable is synced from the checkbox when the handlers are set.
- The `<title>` and page title of the source `index.html` said v2.2.9; now v2.2.11.

### Tests
- New `test/config_load_block_sim.js` (10 checks: default unchecked, Config load and Restart restore ramp / Scan enable
  / PIDs as saved, checked keeps them off, lock requests always 0). With the page of 2.2.10 6 of them fail.
  The other node tests unchanged (they set the option explicitly).

### Changed (controller, `src/worker.c`; web page): Auto waits for the trigger
Reported by testAgent (2026-10-19, lock_in+pid_square 2.0.3/2.0.4 on RP2; `reportes/lock-in_pid_sq.md`): with Ext Trig =
Scan floor the trace sometimes started at the ceiling of the scan. Cause: in **Auto** the scope triggered at once
(`osc_fpga_cnv_trig_source(trig_imm = 1)` = manual trigger source in `src/fpga.c`), so t = 0 fell on any phase of the
scan; the Ext Trig (and the level of a channel) only worked in Normal / Single. The config of the user had Auto.
- Auto now arms the real trigger source (as Normal) and the worker forces the acquisition (manual trigger source)
  only if no trigger came within a time limit counted from the moment the trigger is enabled
  (`rp_osc_auto_timeout_us()`): max(0.25 s, 1.1 x window + 50 ms, 1.1 x period of the Ext Trig + 50 ms), at most 80 s.
  The period is known for Scan floor / Scan ceil when the scan runs (Scan enable on, not in reset, effective ramp
  enable of `lock_ctrl.v` = `lock_status` bit 4; same formula as `rampPeriodCycles()` of the page) and for harmonic mod. (2520 x (hp+1)) and Square mod. (2 x (sqp+1), or the harmonic period with sqp = 0); the ramp is always a triangle in this App (no sawtooth).
  Choice of the values: 0.25 s keeps the free view (no trigger) at ~4 traces per second and is longer than the default
  64 ms scan; 1.1 x window lets a signal whose period fits in the window always trigger in time; 1.1 x period makes a
  slow scan behave as Normal (30 s scan, window 0..29.4 s: limit 33.05 s; the next floor comes ~0.6 s after the
  re-arm, so every scan is acquired from its floor); a stopped scan (or LOCKED with the ramp off) gives no period term,
  so Auto does not wait a whole period for a floor that will not come. 80 s > the longest window (68.7 s).
- Unchanged: Normal and Single (never forced), the Auto window (from the trigger, t = 0 .. xmax, no pre-trigger, as
  `src/main.c` sets it for Auto), the resume of an acquisition across POSTs that do not change it (the limit is
  recomputed and keeps counting from the same moment), the long acquisitions of 2.3.23 (forced or not, the reader
  starts at the trigger), Capture Lock (Single + Ext Trig 128) and AUTO (its own immediate acquisitions).
  `scope_acq_state` is 2 (armed) while Auto waits and 3 after the (real or forced) trigger.
- Page: the trigger *Level* field, its line and slider are enabled in Auto too (they were only for Normal); the
  "Choose from graph" warning no longer asks for Normal/Single (Auto + External + Scan floor gives t = 0 at the floor).

### Tests (Auto)
- `test/auto_set_c_sim/harness.c` section 10 (`SIM_AUTO=1 test/auto_set_c_sim/run.sh` runs only it): 10.1 Auto + Scan floor
  every 3 s, window 0..2.94 s: every trace from a floor, none forced; 10.2 scan stopped, window 0..0.1 s: forced every
  ~0.40 s (0.25 s + the acquisition); 10.3 3 s scan seen in 0..0.1 s: only floors (period term); 10.4 Normal without
  trigger: nothing. With the `src/` of 2.2.10: 10.1-10.3 fail (immediate triggers). 6.1 runs 9 s (Auto without trigger
  waits 2.25 s now) and section 8 waits 0.6 s for an Auto trace in ms. `worker.c` includes `fpga_lock.h` (g_lock_reg).

## 2.2.10 - Scope presets (OscA|OscB) and Ext Trig sets the Trigger panel (port of lock_in+pid_harmonic 2.3.24)
Port of lock_in+pid_harmonic v2.3.24 (web page only: no FPGA, no controller change; comments "v2.2.10" in
`index.html` mark the port). X|Y uses Xo/Yo of the harmonic lock-in (the select labels them "Xo"/"Yo"); sqXo/sqYo of the square lock-in are not in the fixed presets (they can be chosen in `usr`).

- Added (page): **presets of the scope signals**: six small buttons in the *Oscilloscope* panel, below *Ext Trig*
  (row *Presets*, two rows of three, 42x20 px, label in one line, 10 px bold). Blue: `in1|in2`, `in1|ctrl` (in1,
  ctrl_A), `X|Y` (Xo, Yo of the harmonic lock-in, mux 22, 23); green: `in1|err` (in1, error), `ctrl|err` (ctrl_A, error) and `usr`. A click sets OscA/OscB
  (mux values 1, 2, 3, 4, 22, 23, read from the options of the selects) through the same path as the two selects: one POST
  with only `lock_oscA_sw` / `lock_oscB_sw` (plus the usual `single_btn`/`xmin`/`xmax` with their current values);
  the zoom, the trigger (Mode, Source, Edge, Level, Ext Trig) and a Capture Lock are not touched. The title of each
  button names its two signals.
- Added (page): **`usr` preset**, a pair chosen by the user. Double click (or a click while it is not configured,
  dashed border) opens a dialog with two selects (all the options of OscA/OscB; the first time OscA = PID A out (10),
  OscB = error (3)); *Accept* saves the pair in the browser (`localStorage`, key `oscUsrPreset_lock_in+pid`) and shows
  it. It is saved in the configs (*Config* save and download json, in `ui.ui_osc_usr_a` / `ui.ui_osc_usr_b`, never
  sent to the server); a *Config load* of a config that has it takes it, configs without it keep the current pair.
- Changed (page): **Ext Trig sets the Trigger panel**: when the user picks in *Ext Trig* a value different from the
  current one and not *None*, the *Trigger* panel goes to *Source* = External and *Mode* = Normal in the same POST
  (from *Single* the page polls again). *None* changes nothing else. *Config load*, the restore at the end of a
  Capture Lock, *Reset zoom* and *AUTO* do not apply it. During a Capture Lock the change ends it and the restore and
  the new values go in one POST.
- Tests: new `test/osc_presets_sim.js` (37 checks; the page of 2.2.9 fails 32); `test/config_load_window_sim.js`:
  stub of `oscUsrConfigLoad()`.

## 2.2.9 - Reset zoom, mouse wheel on the scope and slow scans (port of lock_in+pid_harmonic 2.3.21-2.3.23)
Port of lock_in+pid_harmonic v2.3.21 (Reset zoom), v2.3.22 (mouse wheel) and v2.3.23 (slow scans, FPGA `lock_ctrl.v`);
see its CHANGELOG for the details and the board tests. New FPGA image. Comments that quote v2.3.2x refer to
lock_in+pid_harmonic. What is specific to this App:
  - FEATURE: **Reset zoom** sets X from t = 0 to one period of the ramp (Ext Trig = Scan floor / Scan ceil, always a
             triangle here: 2·(high−low)·(step+1) clocks), of the **harmonic modulation** (harmonic mod., 2520·(hp+1)
             clocks), of the **square modulation** (Square mod., 2·(sqp+1) clocks; with sqp = 0 the square
             references follow the harmonic oscillator and the trigger comes once per harmonic period) or one whole
             memory at the current Dec (other Ext Trig); periods ≥ 1.5 s: 0.98 × the period (at least 50 ms before
             the next trigger). Y to −1 … 1 V (raw mode −8192 … 8192). During a lock capture it first ends it (as
             AUTO); the Raw Mode button rescales Y. Periods measured on the RTL (`test/ramp_mod_period_sim.sh`).
  - FEATURE: **mouse wheel on the scope**: no key zooms both axes, SHIFT only time (cursor ↔), ALT only Y (cursor ↕,
             no POST); this App has one Y axis. X window 20 ns … 68.7 s; local zoom during a lock capture; xmin/xmax
             sent without rounding to 2 decimals (a fast zoom from s to ms sent 0/0).
  - BUGFIX: **slow scans** (windows ≥ 1.5 s): new long-acquisition reader in `src/worker.c` (`rp_osc_long_rd_*`, never
            a sample of an older lap of the scope memory or from before the history, `adc_we_cnt` register 0x2C of
            the scope, OK only when complete, ends at the window of the user); Capture Lock holds the lock request
            until the scope has enabled its trigger (`lock_request_hold/commit/armed/poll` in `src/lock.c`, the POST
            answers at once, a resumed acquisition publishes its arm); read-only params `scope_gen`,
            `scope_acq_state`, `scope_acq_gen`, `sig_gen` (`PARAMS_NUM` 221 -> 225); page: capture recognised by
            `sig_gen`, partial traces drawn, banners (loading history / acquiring), real "LOCKED but not captured";
            Reset zoom clears stale traces (`plot_epoch`); a change of time units replaces the old trace at once.
  - BUGFIX (FPGA, `lock_ctrl.v`): the time trigger counter is valid (`cnt_ok`) only from a floor of a ramp that has
            been running since then (cleared with the effective ramp enable off or the generator stopped / in reset,
            new input `ramp_run` = `ramp_enable & ~ramp_reset`), and it saturates instead of wrapping every 34.4 s: a
            time (or level+time) request armed after a stop (e.g. right after a release) fires at the next floor +
            time, never mid-scan. Adapted to the registered trigger inputs of this App (v2.2.6): `cnt_ok` is set
            with `ramp_trigger_r` (the clock where the counter is loaded with 1) and delayed once for level+time;
            with the ramp running the lock fires in the same clock as before. `time_eq` is built from `lock_trig_time`−1
            and two flags in registers (cnt == thr−1, or thr == 1 at a floor, or thr == 2^32−1 when saturated): with the
            saturation inside `cnt_next` the comparison was −0.26 ns (first build); same value every clock (checked
            by `lock_ctrl_tb.v` against `cnt_next == lock_trig_time`).
  - TESTS: new `test/reset_zoom_sim.js` (36, incl. Square mod.), `test/plot_wheel_sim.js` (59, one Y axis),
           `test/ramp_mod_period_sim.sh` + `_tb.v` (14: triangle, harmonic and square periods); `lock_capture_ui_sim.js`
           section 8 (79), `auto_set_c_sim` sections 6-9 (44), `lock_ctrl_tb.v` cases 16-19 and the time_eq monitor (46; the old `lock_ctrl.v`
           fails 7).

## 2.2.8 - FPGA timing: pipeline registers (port of lock_in+pid_harmonic 2.3.19)
The FPGA did not meet timing at 125 MHz (WNS -11.721 ns, TNS -12069 ns, 5431 failing endpoints). With the approval of
the user to add latency, the long combinational chains of the loop get registers, as in lock_in+pid_harmonic v2.3.19:
**WNS -1.794 ns, TNS -469 ns, 1234 endpoints** (adc_clk -> dac_clk_1x +3.858 ns). Same behaviour except for the
latencies, checked bit by bit in simulation against 2.2.7. Details: `lock_in+pid/doc/lock_latency.md`.
  - CHANGED (FPGA, added latency, 8 ns per clock): generator outputs +1 (`gen_mod2` wrapper with registered outputs);
  harmonic lock-in outputs `Xo..F3o` +2 (register after the first LPF stage and after the gain / saturation / rounding);
  square lock-in `sqXo..sqFo` +2 (the sign change of `sq_mult` registered, output register); bus `X_28..sqF_28` +1;
  PID outputs +1; `out1`/`out2` +1. LOCK MODE loop (in1 -> Xo -> PID A -> out1) +32 ns.
  - CHANGED (FPGA): the references reach the lock-in 1 clock later than the outputs, so the phase measured through
  DAC -> system -> ADC does not change (lock_in+pid_harmonic 2.3.19 does not have this compensation: -0.14 deg at
  49.6 kHz there; here it matters for the square modulation, up to 31.25 MHz).
  - CHANGED (FPGA, same values): `sat14` without barrel shifter, PID integrator with the ISR shift in parallel,
  `sum_div` of the second LPF stage in a register (LP_filter2/3 `.OREG` / `.DREG`).
  - CHANGED: page title (`h2.page-title`) and `<title>` get the version of `info/info.json` at build time (Makefile).
  - ADDED `test/lock_latency_sim.sh` + `test/lock_latency_tb.sv` (xsim, 418 checks against 2.2.7).

## 2.2.7 - Minor fixes of lock_in+pid_harmonic 2.3.18 (no FPGA change)
Port of the fixes of lock_in+pid_harmonic v2.3.18 that apply to this App (it has no streaming, no `control_finn.py`
/ `example_usage.py`). The FPGA image is the one of 2.2.6 (only comments of `lock.v` changed). Comments that quote
v2.3.18 refer to lock_in+pid_harmonic.
  - BUGFIX: **lock trigger registers written from Python** (`py/lock_from_registers.py --time/--level/--sw`):
            `lock_trig_val` (0x30), `lock_trig_time` (0x34) and `lock_trig_sw` (0x38) follow the rule of `lock_control`:
            the C writes each one only when its parameter changes and copies a value written from outside to the
            parameter, so the page shows it and keeps it (before, it was not shown and the page value was written
            back at the next change of any lock parameter: on the board the lock fired at 18 ms instead of 100 ms).
  - BUGFIX: Config -> load sent read-only parameters of the server (`meas_*`, `lock_X/Y/...`, `lock_lock_status`,
            `lock_lock_control`, `trig_delay`, ...): skipped (`server_ro_keys`).
  - BUGFIX: Single mode made no request at all after its acquisition (a `bazaar?stop` or another client was not
            noticed, the lock label was not refreshed): 1 s polling in Single; an `AGAIN` answer starts the fast
            polling only while a Single click waits for its acquisition.
  - BUGFIX: console "Capture Lock: ended by , scope settings restored" (the reason is given); the mouse wheel on
            Ramp period / limits, PID, modulation and lock trigger fields updates the text below them; X+ of the plot
            range up to 68.72 s (it stopped at 10 s).
  - BUGFIX: `py/lock_from_registers.py`: `--time` clamped to 0..2^32-1 ticks with a message (`40s` gave
            `OverflowError`), `ns`/`us` accepted, `--sw` 0..15, docstring (`--sw` is "Signal for trigger"; here
            6-8 are the real signals sqXo/sqYo/sqFo).
  - BUGFIX: `upload_app.sh`: rw script of the OS as the Makefile, `-w` removed `{index.html,js.css}` (`js,css`),
            `fpga.sh` exec bit.
  - CHANGED: AUTO minimum window 1 us (was 100 ns: with noise only it gave 0...139 ns).
  - CHANGED: texts: `ctrl_B` = pidB_out + ramp_B (`lock.v`, `fpga_lock.h`, `main.c`, `config_tool.py`); `src/fpga.h`
            20-bit decimation; `doc/lock_control.md`, `doc/Remote.md` (trigger registers written from outside).
  - TESTS: `test/minor_ui_sim.js` (new), `lock_capture_ui_sim.js` part 7 (Single polling), `config_load_window_sim.js`
            (no read-only key sent), `auto_set_c_sim` parts 4 and 5.

## Documentation (after 2.2.6, not a new version)
  - FEATURE: `doc/` written for v2.2.6: `App.md` (instruments and technical data), `Usage.md` (web interface and
             procedures, screenshots in `doc/.Usage/`), `Structure.md` (layers and FPGA block diagrams, Mermaid),
             `FPGA.md` (register map checked against the RTL), `Remote.md` (Python scripts on the board and the SSH
             client; there is no HTTP API), `Devel.md` (build, tests, installation). `doc/README.md` is now the
             index of `doc/`. README rewritten (features, documentation, installation, building).

## 2.2.6 - Lock control in the FPGA, Capture Lock, web UI fixes of lock_in+pid_harmonic 2.3.10-2.3.17
Port of the lock / web UI / controller changes of lock_in+pid_harmonic v2.3.10 to v2.3.17 (see its CHANGELOG
for the details of each one). New FPGA image. One step: those changes build on each other (Capture Lock, Fire on
click, the trigger fields and Config -> load all use the lock_status of the FPGA), so they were ported in the order
in which they were made and tested in lock_in+pid_harmonic.
  - CHANGED: **The lock sequence runs entirely in the FPGA** (`lock_ctrl.v`, state machine OFF / ARMED / LOCKED,
             from lock_in+pid_harmonic v2.3.13). `lock_control` (0x28) is command + configuration and is never
             modified by the FPGA nor rewritten from its state: `[0]` lock now and `[1]` launch lock are requests
             (0->1 edge locks / arms, `[1:0] = 00` releases). **0x2C is now `lock_status` (read only)**, replacing
             `lock_feedback`: `[0]` armed, `[1]` locked, `[4:2]` effective ramp / PID A / PID B enables, `[15:8]`
             lock counter. No other register moved. Fixes: after Trigger Lock `lock_control` kept launch_lock = 1
             while the page showed 0 and a second click did not release the lock (testAgent 2026-10-10 01:00); the
             lock was only "committed" after the page copied `lock_feedback` back. See `lock_in+pid/doc/lock_control.md`.
  - CHANGED: C controller: `lock_lock_status` replaces `lock_lock_feedback`, `lock_lock_control` is a read-only
             mirror; `lock_control` is written only when the user changes it, and the status (also of a lock
             started from outside, e.g. Python) is read on every request. Web UI: Scan / PID A / PID B show the
             effective enables, plus an OFF / ARMED / LOCKED label with the lock count; Trigger Lock / Lock Now stay
             pressed while requested and a second click releases the lock. No POST while locked.
  - CHANGED: `lock_ctrl.v` of this App registers its trigger inputs for timing: the ramp floor trigger (the counter
             is loaded with 1 one clock later, so the Time trigger fires in the same clock as before) and the level
             / time comparisons (the Level trigger fires 1 clock = 8 ns later; level+time keeps the time condition
             aligned). Failing endpoints of `i_lock_ctrl` 49 -> 15: the 14 of its input register remain, because
             the long path is upstream, in the lock-in chain (demodulation + LPF bypass), as for the PID and scope.
  - CHANGED: **Lock time trigger: 32 bits end to end** (`lock_ctrl.v` counter/comparator; the controller converts
             the parameter as unsigned, it saturated at 2^31 - 1 = 17.2 s). Up to 2^32 - 1 ticks (34.36 s).
  - FEATURE: **Capture Lock** (each lock request from the page captures the closing of the loop in the scope,
             triggered by Ext Trig = "Lock control trig", and freezes it until Auto / Single) and **Fire on click**
             (a click with Choose from graph sets the value and fires Trigger Lock). See `lock_in+pid/doc/lock_capture.md`.
  - BUGFIX: "Choose from graph" gave a wrong time with some zooms / offsets / time units; a click set both the time
            and the level (now only those of the trigger type). The "Auto-zoom" option was removed (a warning appears
            when the scope trigger is not Normal/Single + External + Scan floor).
  - FEATURE: Time trigger / Level trigger fields accept units (`16.58 ms`, `20 s`, `0.1 V`, `120 mV`...); an emptied
             number field is no longer sent as 0; the Time trigger is bounded to 4294967295 (float32 echo).
  - BUGFIX: Config -> load applied the time window in the units of the server (a config saved in ms loaded with the
            scope in us gave the same numbers in us; testAgent 2026-10-10 01:00): the window is converted from the
            units of the config and applied after the load; `forcex_flag`, `time_units`, `time_range`, `gui_xmin`,
            `gui_xmax` and the read-only params (`meas_*`, `lock_X`..., `lock_lock_status`) are not sent any more.
  - BUGFIX: A Single click made while another POST was in flight was lost. The time scale is restored after a
            Restart (saved in seconds). Transient lock requests (lock now / launch lock) are never saved nor loaded.
  - BUGFIX: Every POST reset the scope (a Single waiting for its trigger was disarmed); AUTO after a lock capture left
            Ext Trig on "Lock control trig" and dropped the other values of the AUTO POST; an aborted auto-set no
            longer restarts itself; a zoom-out of more than 33x right after a change of time units was ignored.
  - FEATURE: Scope time range 6: decimation 524288 (~68.7 s; 20-bit decimation of the FPGA of 2.2.5).
  - CHANGED: PID integrator divider label "6 us" -> "65 us"; descriptions of X / Y (X from cos_ref, in phase;
             Y from sin_ref, quadrature).
  - FEATURE: `py/lock_from_registers.py` (arm / lock now / release / status writing only FPGA registers); `py/hugo.py`
             `lock_status` and `osc.acq_done()`; `py/osc_trig.py` waits for the end of the acquisition with conf bit 4
             (in the 2.0 FPGA `TrgSrc` keeps bit 5 after a trigger and never read 0); `control_hugo.py`:
             `launch_lock()` / `lock_now()` always failed, new `release_lock()` and `lock_status()`.
  - Tests (`lock_in+pid/test/`): xsim `lock_ctrl_sim.sh` (35 checks) and `lock_bus_read_sim.sh` (+ lock_status),
    node `trig_from_graph_sim.js`, `lock_ctrl_ui_sim.js`, `lock_capture_ui_sim.js`, `trig_input_units_sim.js`,
    `config_load_window_sim.js`, and `auto_set_c_sim/run.sh` (the real C controller on the PC).
  - `resources/config_tool.py`: `lock_status`, read-only `lock_lock_control`, block of `lock_control` written only on
    changes, `lock_float_to_u32()` for `lock_trig_time`, "65 us"; its output matches the sources.

## 2.2.5 - FPGA rebuilt with Vivado 2020.1 (Ecosystem 2.0), branch devel2.0
First version of the 2.2.x series (branch `devel2.0`): v0.2.4 with the FPGA design ported to Vivado 2020.1,
as done in lock_in+pid_harmonic v2.3.10-v2.3.17. The 0.2.x series (branch `master`, Vivado 2015.2) stays as
the version for the 0.9x / 1.0 ecosystems.
  - CHANGED: `lock_in+pid/fpga` is now the RedPitaya-FPGA v0.94 project (model Z10) with the lock module of
             this App (`prj/v0.94/rtl/lock.v` + `lock/`, same registers). `make` builds `red_pitaya.bit` and
             `fpga.bit.bin` (bootgen), `make project` opens the Vivado project, `make clean` cleans; Vivado
             2020.1 is loaded inside the Makefile, isolated from the Linaro setup of the C controller. The
             2015.2 design is kept untracked in `fpga_old_2015.2/` (remains in history at v0.2.4).
  - CHANGED: The scope is the Red Pitaya 2.0 one (from lock_in+pid_harmonic): the controller unlocks its
             trigger (0x94) before each acquisition and detects the end of acquisition with conf bit 4;
             decimation register widened to 20 bits (up to 524288); scope read data held for the PS side of
             the bus (CDC fix of `rp_scope_cfg`). Kept from the 2015.2 design: lock at 0x40600000, scope at
             0x40100000 with the lock signals and lock trigger, slow outputs (PWM) driven by the lock, digital
             modulation on `exp_n_io[7]`, ASG / PID regions answer without error.
  - BUGFIX: Bus reads of fast changing signals (in1, oscA, out1, PID in/out...) could return a mix of bits of
            two values: `lock.v` now loads `sys_rdata` only during a read and holds it, and the read-only wires
            are read from registered copies (`*_rd`) frozen during the read, with a multicycle constraint
            (fix of lock_in+pid_harmonic v2.3.17; generator `resources/config_tool.py` updated, now pointing to
            `fpga/prj/v0.94/rtl/lock.v`). Test: `lock_in+pid/test/lock_bus_read_sim.sh` (xsim 2020.1).
  - BUGFIX: Negative scope samples would be shown as -1 V (the 2.0 scope returns 16-bit sign-extended samples):
            the controller and `py/hugo.py` keep the 14 ADC bits; `hugo.py` unlocks the trigger and accepts
            decimation 524288.
  - CHANGED: Only the App is built and packaged: the `_DEBUG` and `_RELOAD` flavours (controllerhf_dbg.so,
             controllerhf_rld.so, target_dbg/, target_rld/, their zip/tar and icons, the RELOAD dock of
             `src/main.c`) were removed. `make upload*` kept, as in lock_in+pid_harmonic v2.3.15 (rw script of
             the OS, `RPIP` required, fpga.sh 755).
  - CHANGED: `settings.sh` loads Vivado 2015.2 only if it is installed (not needed any more).
  - NOTE: FPGA timing does not close (as in the 2015.2 design and in lock_in+pid_harmonic 2.3.x).

## 0.2.4
  - BUGFIX: The second of two quick changes was lost (e.g. two controls changed while a POST
            was in flight): server responses keep the unsent user changes and the queued POST
            sends them. Config -> load during a POST also arrives.
  - BUGFIX: Indicators (X, Y, R, phi...) frozen after editing a number field (the 100 ms timer
            of the field left the edit mode on). Escape restores the field; leaving a select or
            checkbox without changes also ends the edit mode.
  - BUGFIX: Out of range value + Enter sent 2 POSTs (implicit submit + HTML5 validation of the
            form re-focused the field): Enter does preventDefault() and the forms are novalidate.
  - BUGFIX: The mouse wheel over a number field stopped the oscilloscope (it sent single_btn).
            SHIFT + wheel up now increments (Chrome sends it as a horizontal scroll).
  - BUGFIX: Wheel over a focused field sent each step twice.
  - BUGFIX: Restart after "another client took control" restores your settings also when the
            intruder is another tab of this same App (the App stays loaded).
  - FEATURE: Cautious polling on Ecosystem 2.0: a slow or failed /get_client_id (App change in
             progress) stops GET /data until the board answers fast again, and after
             "Application not loaded" no GET /data is done until the probe confirms this App
             (avoids the nginx worker crash).
  - BUGFIX: Cautious mode entered without reason during active use: a single slow/failed
            /get_client_id is retried at once (cautious only if the retry is slow/fails too), a
            slow answer overlapping our own POST /data is not measured, and the checks to leave it
            are 1 s apart (was 3 s).
  - BUGFIX: Endless POST loop (~15 POST/s, it crashed the nginx worker) after Config -> load of a
            config without some keys (e.g. one of lock_in+pid_harmonic): missing keys keep their
            current value, a select without selection never gives NaN, NaN is never a pending
            change, and sendParams() has an anti-loop guard (no POST without changes < 200 ms after
            the previous one, at most 10 POST/s). The display tolerates missing X/Y/F values.
  - BUGFIX: Saved configs use an own localStorage key (lockConfig_lock_in+pid); only the configs
            of this App are copied from the old shared key 'lockConfig'.

## 0.2.3
  - FEATURE: Ecosystem 2.0 support. FPGA is loaded with fpga.sh + fpga.bit.bin (fpgautil).
  - BUGFIX: "Error while sending data (E3)" on Ecosystem 2.0. The web UI now sends only the
            changed parameters, in sequential POSTs of at most 600 B, with retries.
  - BUGFIX: nginx worker segfault on Ecosystem 2.0 (GET /data while another App is loaded).
            The loaded App is probed with an empty POST before polling /data.
  - FEATURE: Detects when another client (e.g. the main menu) takes control of the board,
             stops polling and shows a modal with Restart. User state is restored after restart.
  - BUGFIX: Robust App start on Ecosystem 2.0 (stop previous App, wait, start, verify, retry).
  - BUGFIX: "Don't turn on PIDs and Ramp" now also disables Scan enable and lock triggers.
  - BUGFIX: Only finite numeric values are sent to the controller.
  - BUGFIX: Month value in pretty_now() (string concatenation).
  - BUGFIX: GUI xmin/xmax read by index in main.c; partial parameter updates broke them.

## 0.2.0-0-devbuild
  - FEATURE: better mousewheel behaviour for input number web interface.
             change step size with SHIFT and/or CTRL keys.
  - BUGFIX: Smoother real-time parame change on number inputs for web


## 0.1.1-2-devbuild
  - BUGFIX: Corrected Month value for now() and pretty_now() JS functions
            in index.html

## 0.1.1-1-devbuild
  - BUGFIX: Patch for the Lock control time trigger "Choose from graph" option,
            to set a time between 0 and max Ramp period.
  - FEATURE: Auto-zoom option for Lock control time trigger "Choose from graph" button.
             When enabled, if you click "Choose from graph" button the external trigger
             ans oscilloscope plot is configured for recommended conditions for position choose

## 0.1.0-48-devbuild
  - Started with DEBUG and RELOAG flavour
