# Development: building and modifying the App

How to build, modify, test and install `lock_in+pid` v2.2.16 (branch `master`). The internal structure is
explained in [Structure.md](Structure.md) and the registers in [FPGA.md](FPGA.md).

- [Source tree](#source-tree)
- [Software requirements](#software-requirements)
- [Building everything](#building-everything)
- [Makefiles and targets](#makefiles-and-targets)
- [C controller (`controllerhf.so`)](#c-controller-controllerhfso)
- [FPGA (Vivado 2020.1)](#fpga-vivado-20201)
- [Web interface (`index.html`)](#web-interface-indexhtml)
- [Python scripts (`py/`)](#python-scripts-py)
- [Registers and `config_tool.py`](#registers-and-config_toolpy)
- [Simulations and tests (`test/`)](#simulations-and-tests-test)
- [Installing on the board](#installing-on-the-board)
- [Versioning and packages](#versioning-and-packages)

## Source tree

```
rp_lock-in_pid/
├── Makefile                 # all = App build + zip + tar into archive/
├── settings.sh              # environment for the C build (Linaro; Vivado 2015.2 only if installed)
├── _build_number            # BUILD_NUMBER=N (incremented by make clean_*), not versioned
├── _settings.env            # optional, not versioned: RPIP, RPOPTS, RPSCP for make upload*
├── README.md  CHANGELOG.md  CITATION.cff  LICENSE (GPL-3.0)  TODO.md
├── doc/                     # this documentation
├── archive/                 # built packages (*.zip, *.tar.gz), not versioned
├── resources/
│   ├── config_tool.py       # register table -> code generator (see below)
│   ├── doc_tool.py
│   ├── remote_control/      # control_hugo.py (SSH client, deprecated), examples, read_dump.py
│   ├── code_helpers/        # muxer_generator.py, gen_sin_cos.py (tables of gen_mod2)
│   └── rp_cmds/nginx.sh
└── lock_in+pid/             # the App (this folder is what is installed on the board)
    ├── Makefile             # controller, FPGA, target/, zip, tar, upload*
    ├── index.html           # web interface (HTML + JS in one file)
    ├── css/  js/            # styles, jquery.mousewheel, js.cookie
    ├── info/info.json       # name and version shown by the Ecosystem; icon.png
    ├── nginx.conf           # index.html served with Cache-Control no-cache; /lock_in+pid/data (v2.2.19)
    ├── lua/data.lua         # v2.2.19: POST /lock_in+pid/data (common to the lock-in Apps)
    ├── fpga.sh              # Ecosystem 2.0: loads fpga.bit.bin with fpgautil when the App starts
    ├── fpga.conf            # path of red_pitaya.bit (Ecosystem 0.9x)
    ├── fpga.bit.bin, red_pitaya.bit   # FPGA images (built, versioned)
    ├── controllerhf.so      # C controller (built, versioned)
    ├── src/                 # C controller sources
    │   ├── main.c / main.h  # parameter table, rp_set_params / rp_get_params / rp_get_signals
    │   ├── worker.c / .h    # scope worker thread, auto-set, measurements
    │   ├── fpga.c / fpga.h  # scope registers (0x40100000)
    │   ├── lock.c / .h, fpga_lock.c / .h   # lock registers (0x40600000)
    │   ├── calib.c, generate.c, fpga_awg.c, pid.c, fpga_pid.c, version.h   # from the original scope App
    │   ├── lua_data.c, lua_json.c / .h   # v2.2.19: rp_lua_data() of lua/data.lua (common to the lock-in Apps)
    │   └── Makefile
    ├── py/                  # Python scripts run on the board (hugo.py, lock_from_registers.py, ...)
    ├── fpga/                # FPGA project (Vivado 2020.1, RedPitaya-FPGA structure)
    │   ├── Makefile  README.md  red_pitaya_vivado_Z10.tcl  synCheck.sh  LICENSE
    │   ├── rtl/rtl/         # common Red Pitaya RTL (classic/rp_scope_*.v, rp_decim.v modified)
    │   ├── prj/v0.94/rtl/   # red_pitaya_top.sv, red_pitaya_ps.sv, sys_bus_stub_ok.sv, lock.v, lock/*.v
    │   ├── prj/v0.94/{ip,sdc}, prj/barebones/ip, sdc/, brd/
    │   └── prj/v0.94/out/   # build products (not versioned)
    ├── doc/                 # design notes: lock_control.md, lock_capture.md (+ Doxygen setup)
    ├── test/                # simulations (xsim, node, native C)
    ├── upload_app.sh        # upload a package to a board through SSH
    └── target/              # staging folder for the packages (built, not versioned)
```

Compared with lock_in+pid_harmonic 2.3.x there is no `c/` folder (no `lock`, `osc`, streaming tools), no
`resources/streaming/` nor `resources/remote_control/http_version/`, and no Lua endpoints in `nginx.conf`.

## Software requirements

| Tool | Version | Used for | Path on the development PC |
|---|---|---|---|
| Xilinx Vivado | **2020.1** | FPGA (synthesis, implementation, `bootgen`, xsim) | `/tools/Xilinx/Vivado/2020.1` (`VIVADO_SETTINGS`) |
| Linaro ARM toolchain | gcc-linaro-4.9-2015.02-3 (or 2014.11) `arm-linux-gnueabihf` | cross compiling the controller | `/opt/linaro/` |
| Xilinx Vivado 2015.2 | optional | sourced by `settings.sh` only if `/opt/Xilinx/Vivado/2015.2/settings64.sh` exists (not needed since v2.2.5) | `/opt/Xilinx/Vivado/2015.2` |
| GNU make, zip, tar, sed | — | build and packaging | — |
| node.js | any recent | UI simulations in `test/` | — |
| gcc (PC) | — | `test/auto_set_c_sim` | — |
| Python 3 + numpy | — | `resources/config_tool.py`; `control_hugo.py` also needs paramiko, requests, bs4 | — |

Installation notes for the toolchain (from the README of the 0.2.x series, tested on Ubuntu 16.04 at the time):

```bash
sudo apt-get install make u-boot-tools curl xz-utils nano zip
TOOLCHAIN="http://releases.linaro.org/14.11/components/toolchain/binaries/arm-linux-gnueabihf/gcc-linaro-4.9-2014.11-x86_64_arm-linux-gnueabihf.tar.xz"
#TOOLCHAIN="http://releases.linaro.org/15.02/components/toolchain/binaries/arm-linux-gnueabihf/gcc-linaro-4.9-2015.02-3-x86_64_arm-linux-gnueabihf.tar.xz"
curl -O $TOOLCHAIN
sudo mkdir -p /opt/linaro && sudo chown $USER:$USER /opt/linaro
tar -xpf *linaro*.tar.xz -C /opt/linaro
sudo ln -s /usr/bin/make /usr/bin/gmake          # Vivado needs gmake
sudo apt-get install libc6-dev-i386              # 32-bit libraries for old toolchains
```

Load the C environment:

```bash
cd rp_lock-in_pid
source settings.sh     # Vivado 2015.2 if installed, Linaro in PATH, TOOLCHAIN_PATH, CROSS_COMPILE=arm-linux-gnueabihf-
```

The FPGA Makefile loads Vivado 2020.1 by itself in a clean environment (`env -i`), so it does not matter whether
`settings.sh` was sourced: both environments never mix.

## Building everything

```bash
cd rp_lock-in_pid
source settings.sh
LANG=C make
```

This builds the controller and, if any FPGA source changed, the FPGA (about 30 min: 29-30 min in the builds of
v2.2.5 and v2.2.6, `devAgent.md`), then `target/` and the packages
`archive/lock_in+pid-<version>-<build>-devbuild.{zip,tar.gz}`. A full rebuild (as devAgent does for a release):
`make clean && LANG=C make` from the root. After changing only C or the web page:

```bash
source settings.sh
make -C lock_in+pid clean_app && LANG=C make
```

`clean_app` and `clean_fpga` increment the build number in `_build_number`.

## Makefiles and targets

Root `Makefile`:

| Target | Action |
|---|---|
| `make` / `make all` | `make -C lock_in+pid all zip tar` (packages in `archive/`) |
| `make clean` | `make -C lock_in+pid clean` |
| `make upload` | `make -C lock_in+pid upload` |

`lock_in+pid/Makefile`:

| Target | Action |
|---|---|
| `all` | `controllerhf.so` + `fpga` |
| `app` | `controllerhf.so` (`make -C src clean all`) |
| `fpga` | `red_pitaya.bit` (from `fpga/`) and `fpga.bit.bin` (bootgen) |
| `target/lock_in+pid` | staging of the installable folder (also copies `upload_app.sh`, `resources/`, README, CHANGELOG; sets the version in `info.json` and in `index.html`; removes `__pycache__`/`*.pyc`; `fpga.sh` 755) |
| `zip`, `tar` | packages in `../archive/` (only the App entries of `target/`; `pkg_check` stops on anything else; `tar` also writes `<package>.md5`, the md5 of every file in it, v2.2.19) |
| `clean`, `clean_app`, `clean_fpga`, `clean_target` | clean all / C (`src`, `*.so`, target) / FPGA / target |
| `upload`, `upload_bit`, `upload_html`, `upload_py` | copy to the board by SSH (need `RPIP`, on the command line or in `../_settings.env`; `check_rpip` stops if it is empty). They make the file system writable with the `rw` script of the OS (`/opt/redpitaya/sbin/rw` with `PATH_REDPITAYA` exported on 2.0, `/boot/sbin/rw` on 0.9x); `upload` keeps `fpga.sh` at 755; `upload_html` sends the `index.html` of `target/` (with the version). Never run by the build |

Since v2.2.5 only the App is built: the `_DEBUG` and `_RELOAD` flavours of the 0.2.x series were removed.

`_settings.env` (root, not versioned), read by both Makefiles:

```make
RPIP=rp-XXXXXX.local
RPOPTS=-l root -p 22
RPSCP=-P 22
```

## C controller (`controllerhf.so`)

- Sources in `lock_in+pid/src/`; `src/Makefile`: `$(CROSS_COMPILE)gcc`, `-Wall -Werror -g -fPIC`, linked with
  `-shared -lm -lpthread`; `VERSION` and `REVISION` come from `info/info.json` and the build number through `CFLAGS`.
- Build: `make -C lock_in+pid app` (with `settings.sh` loaded). The builds of v2.2.5/2.2.6 give 0 gcc warnings.
- Debug output (`TRACE`) is enabled by uncommenting `#define DEBUG 1` in `src/main.h`; it goes to the nginx error log.
- To install a new `.so` on a running board: copy it and **stop + start the App** (`/bazaar?stop=lock_in+pid` then
  `/bazaar?start=lock_in+pid`), so that nginx loads the new library.

## FPGA (Vivado 2020.1)

`lock_in+pid/fpga/` follows the structure of [RedPitaya-FPGA](https://github.com/RedPitaya/RedPitaya-FPGA)
(project `v0.94`, model `Z10`) with the `lock` module of the App; it was taken from lock_in+pid_harmonic v2.3.17
(`79e19eb`) in v2.2.5, with `prj/v0.94/rtl/lock.v` + `lock/` of this App. Details: `fpga/README.md`.

```bash
cd rp_lock-in_pid/lock_in+pid/fpga
make            # prj/v0.94/out/red_pitaya.bit + prj/v0.94/out/fpga.bit.bin (bootgen)
make bit        # only the bitstream
make bin        # only fpga.bit.bin from an existing red_pitaya.bit
make project    # create prj/v0.94/build/redpitaya.xpr and open it in the Vivado GUI (no synthesis)
make clean      # remove the build products of PRJ
make help
```

Variables: `VIVADO_SETTINGS` (default `/tools/Xilinx/Vivado/2020.1/settings64.sh`), `PRJ` (`v0.94`), `MODEL`
(`Z10`), `DEFINES`. Any change in `rtl/`, `prj/v0.94/{rtl,ip,sdc}`, `sdc/`, `brd/` or the tcl rebuilds the bitstream.
After a build `synCheck.sh` writes a report (timing, critical warnings) to `prj/v0.94/out/`; the log is
`prj/v0.94/out/vivado.log` (v2.2.6: 0 ERROR, 54 CRITICAL WARNING, the same as lock_in+pid_harmonic). From the App folder,
`make fpga` builds through this Makefile and copies `red_pitaya.bit` and `fpga.bit.bin` to the App. On Ecosystem
2.0 only `fpga.bit.bin` is used (by `fpga.sh`).

Where to change things:

| What | File |
|---|---|
| Lock module (registers, muxers, lock-ins, outputs) | `prj/v0.94/rtl/lock.v` (bus decoder and declarations generated by `config_tool.py`) |
| Submodules (PID, filters, generators, ramp, lock control) | `prj/v0.94/rtl/lock/*.v`; ROM tables of `gen_mod2` in `lock/data_*_ss.dat` (`resources/code_helpers/gen_sin_cos.py`) |
| Connections to ADC/DAC/scope/PWM/DIO | `prj/v0.94/rtl/red_pitaya_top.sv` |
| Scope (decimation, `osc_ctrl_i`, bus read) | `rtl/rtl/classic/rp_scope_com.v`, `rp_scope_cfg.v`, `rp_decim.v` |
| Constraints | `sdc/red_pitaya.xdc` (pins), `prj/v0.94/sdc/red_pitaya.xdc` (timing, multicycle of `i_lock/sys_rdata`) |

Timing since v2.2.8: almost closes (WNS −1.794 ns, TNS −469 ns, 1234 endpoints; v2.2.9 −1.689 ns, `devAgent.md`):
pipeline registers in the long chains of the loop ([`lock_latency.md`](../lock_in+pid/doc/lock_latency.md)). The rest
of this paragraph is the state of v2.2.6.

Timing did not close, as in the 2015.2 design (WNS −14.749 ns): v2.2.6 build 14 WNS −11.721 ns, TNS −12069 ns,
5431 failing endpoints; the worst paths are the long combinational paths of the loop (reference ROM / lock-in →
PID, scope muxes −11.5 ns, DAC −9.5 ns); the bus read meets timing (`sys_rdata` +0.264 ns) with the 2-cycle multicycle
constraint. In `i_lock_ctrl` 15 endpoints still fail (14 `signal_now_reg` −9.833 ns, 1 `ramp_trigger_r` −2.057 ns):
the path is in the lock-in chain before them; registering the output of `LP_filter2/3` would fix it but adds 1-2
clocks of latency to X/Y/F (proposed, not applied; `devAgent.md` problem 58). **A confirmar** whether this affects the
Level trigger on the board. If you add a register to the read mux of `lock.v`, keep it a register of `adc_clk` held
during `sys_ren` (as the `*_rd` copies), or the multicycle constraint is no longer valid.

## Web interface (`index.html`)

- Everything (HTML, CSS overrides, JavaScript) is in `index.html`; it uses jQuery, Bootstrap and Flot from the
  Ecosystem (`../assets/`) and `js/jquery.mousewheel.js`, `js/js.cookie.min.js` of the App.
- The version shown is set when packaging (`var app_version = 'VERSION'` is replaced in `target/`): test with the
  file from `target/`.
- To try a change on the board without rebuilding the rest: `make -C lock_in+pid upload_html RPIP=…` (or
  `upload_app.sh -w <host>` from a package) and reload the page; `nginx.conf` serves `index.html` with
  `Cache-Control: no-cache`.
- Syntax check: extract the scripts and run `node --check`, and run the node simulations of `test/`, which load the
  functions of `index.html`. Blocks marked with comments like `[LOCK CAPTURE BEGIN]` / `[TRIG FROM GRAPH BEGIN]` are
  used by the simulations: keep the markers. Those of v2.2.16: `[RAMP CALC]` (l. 3415-3641) and `[RAMP UI]`
  (l. 3643-3953), the Ramp Controller; `[RESET ZOOM]` (l. 3289-3413, with the whole / half cycle); `[FORCEX]`
  (l. 316-449; see [Structure.md](Structure.md#time-window-of-the-plot-and-force-x)).
- The comments of the code ported from `lock_in+pid_plus` are marked `v2.2.16 (plus 2.2.0-rcN)` (Ramp Controller,
  Force X of `GET /data`) and `v2.2.16 (plus 2.2.1)` (Force X of a retried POST); the same port went to
  `lock_in+pid_harmonic` 2.3.31 / 2.3.32, `lock_in+pid_harmonic_hf`, `lock_in+pid_harmonic2` and `lock_in+pid_square`
  (`devAgent.md`, 2026-11-13). The localStorage key of the tab is `'lockin_ramp_tab_' + app_id`, so the same code
  serves every App. This App has no `lock_ramp_sawtooth` parameter: the generic expressions of the ported code give the
  triangle, and the tests skip their sawtooth cases when the page has no Sawtooth checkbox.
- The comments "v2.3.x" in the JavaScript refer to the versions of lock_in+pid_harmonic from which the code was
  ported (the `index.html` of v2.2.6 was merged with `git merge-file` from lock_in+pid_harmonic v2.3.11 → v2.3.17;
  `devAgent.md` 2026-10-10 08:30).

## Python scripts (`py/`)

`hugo.py` (register tables + mmap), `lock.py`, `osc.py`, `osc_get_ch.py`, `osc_trig.py`, `data_dump.py`,
`lock_from_registers.py`. They run on the board with Python 3 (see [Remote.md](Remote.md)). Upload only them with
`make -C lock_in+pid upload_py RPIP=…`. The register table of `hugo.py` (`# [REGSET DOCK]`) is generated by
`config_tool.py`.

## Registers and `config_tool.py`

`resources/config_tool.py` keeps the list of the lock registers (name, width, sign, reset value, range,
description, UI widget) and regenerates the code between "dock" markers:

| Output | Docks |
|---|---|
| `fpga/prj/v0.94/rtl/lock.v` | `[WIREREG DOCK]`, `[FPGA MEMORY DOCK]` (with the `*_rd` copies in the read mux since v2.2.5) |
| `src/lock.c`, `src/fpga_lock.c`, `src/fpga_lock.h`, `src/main.c`, `src/main.h` | `[FPGAUPDATE DOCK]`, `[PARAMSUPDATE DOCK]`, register struct, parameter table, `[MAINDEFH DOCK]` |
| `index.html` | fields and selectors |
| `py/hugo.py` | `# [REGSET DOCK]` |

Usage: from inside `rp_lock-in_pid/` (it finds the root from `$PWD`), `python3 resources/config_tool.py`. It has no
command line options: the outputs are chosen with `do_verilog`, `do_main`, `do_html`, `do_py` at the top of the file
(all `True`). Each run renames the modified files to `name_YYYYMMDD_HHmmss.ext` backups. Hand-written blocks inside a
dock (e.g. the block of `lock_control` in `[FPGAUPDATE DOCK]`) are kept in the table of the tool. In v2.2.6 devAgent
checked with a harness that the docks of `lock.c`, `fpga_lock.c/.h`, `main.c` and `lock.v` generated by the tool are
identical to the sources (one blank line differs in `main.h`); the **`html` output was not checked** (a confirmar):
review the diff of `index.html` before keeping it. After adding or changing a register: run the tool, rebuild FPGA +
controller, and update [FPGA.md](FPGA.md).

## Simulations and tests (`test/`)

| Test | Command | What it checks |
|---|---|---|
| `lock_ctrl_tb.v` | `test/lock_ctrl_sim.sh [work_dir]` (Vivado 2020.1 xsim) | the lock state machine `lock_ctrl.v` (time trigger in the same clock, level trigger +1 clock); prints `TB RESULT: PASS` |
| `lock_bus_read_tb.sv` | `test/lock_bus_read_sim.sh [work_dir [lock.v]]` (xsim) | bus reads of `lock.v` through `sys_bus_cdc` with asynchronous clocks (in1 0xF8, in2 0xFC, oscA 0x118, pidA_kp 0x164, lock_trig_time 0x34, lock_control 0x28 = 1148, lock_status 0x2C = 28 after reset) |
| `lock_ctrl_ui_sim.js` | `node test/lock_ctrl_ui_sim.js` | UI ↔ controller ↔ FPGA model of the lock control |
| `lock_capture_ui_sim.js` | `node test/lock_capture_ui_sim.js` | Capture Lock, Fire on click, restore, AUTO |
| `trig_from_graph_sim.js` | `node test/trig_from_graph_sim.js` | click → time conversion of *Choose from graph* |
| `trig_input_units_sim.js` | `node test/trig_input_units_sim.js [--old]` | Time / Level trigger fields with units, empty fields not sent; case 10 (v2.2.16): *Ramp period* typed as `10 ms` key by key + Enter, clamp, not valid, wheel (without the sawtooth sub-case of the other Apps; 42 checks) |
| `config_load_window_sim.js` | `node test/config_load_window_sim.js [--old]` | Config → load of the time window |
| `last_config_sim.js` | `node test/last_config_sim.js [index.html]` | "Load last config on init" (default checked, localStorage), restore of the last config / defaults on init, hold of the last config, Load last config / Reset to defaults, Restart and recoveries restore the tab state, Lock Control below Outputs (v2.2.12, 35 checks) |
| `config_load_block_sim.js` | `node test/config_load_block_sim.js [index.html]` | the option "Don't turn on PIDs and Ramp on config loading": unchecked by default, Config → load and Restart restore ramp / Scan enable / PIDs as saved, checked keeps them off, lock requests always 0 (v2.2.11, 10 checks) |
| `calib_test.c` | `gcc -Wall -Werror -Isrc -o /tmp/calib_test test/calib_test.c src/calib.c src/fpga.c -lm && /tmp/calib_test [dir]` | the calibration reader of `src/calib.c` (v2.2.17) on EEPROM images built from real dumps (Gen2 Pro v2.0 format 6, RP2 format 1) and on garbage / corrupt images: full scales, offsets (LV / HV, sign), DAC full scale from `hw_rev`, factory zone and nominal fall-backs, and the scope volts equal to the official formula (38 checks) |
| `calib_display_sim.js` | `node test/calib_display_sim.js [index.html]` (needs `gcc`) | the `[CALIB DISPLAY]` block of the page (v2.2.17, 2nd commit): scales of inputs / internal signals / outputs with no calibration, Gen1 (RP2) and Gen2 values, HV, mixed ranges, probe, routing of Out1 / Out2 and PID inputs; 800 random cases compared with `src/sig_scale.h` (`test/sig_scale_dump.c` compiled with gcc); unit parsers; the real label functions (ramp, PID set point, level trigger) with Raw Mode on / off; static checks of the C (Raw Measure without offset, `calib_*` params); v2.2.18: the one-line switch of the PID inputs in1 / in2 / in1-in2 (22 … 24), page = C in both positions (48 checks) |
| `auto_set_c_sim/` | `test/auto_set_c_sim/run.sh [src dir]` | the real C controller compiled for the PC with fake `/dev/mem`: AUTO after a capture, forceX; since v2.2.9 also a model of the circular scope buffer and of the lock pulse (slow windows, Capture Lock with history, time trigger after a stopped ramp); since v2.2.11 section 10: Auto waits for the trigger, forced after its time limit (`SIM_AUTO=1` runs only it); since v2.2.14 section 11: Raw Mode trigger level (threshold registers, AUTO in Raw Mode; since v2.2.15 also the AUTO level at the middle with a calibration offset and a normalized full scale other than 1 V, volts and Raw, and half counts; since v2.2.17 (2nd commit) 11.17-11.21: Measure in Raw Mode without the calibration offset, scale of the signal of each scope channel (`src/sig_scale.h`), the `calib_*` params) |
| `lock_latency_tb.sv` | `test/lock_latency_sim.sh [work_dir [old_ref]]` (xsim) | `lock.v` of the working tree side by side with the one of v2.2.7: every signal is the old one delayed by the latency of [`lock_latency.md`](../lock_in+pid/doc/lock_latency.md) (v2.2.8); prints `TB RESULT: PASS` |
| `minor_ui_sim.js` | `node test/minor_ui_sim.js [index.html]` | wheel → τ/f text, X+ up to 68.72 s, labels (v2.2.7) |
| `ramp_mod_period_tb.v` | `test/ramp_mod_period_sim.sh [work_dir]` (xsim) | periods of the ramp floor/ceil triggers and of the harmonic and square modulation triggers on the RTL, the formulas used by Reset zoom (v2.2.9); prints `TB RESULT: PASS` |
| `reset_zoom_sim.js` | `node test/reset_zoom_sim.js [index.html] [--old]` | the real `resetZoom()` against a model of the time range code of `src/main.c`, incl. Square mod. (v2.2.9); since v2.2.16 cases C1-C15: whole period / rising half alternation with Scan floor, Dec, break of the cycle by hand / window / ramp / trigger, Scan ceil, Source, slow scans, Lock osc. screen (the sawtooth case C9 is skipped; 61 checks) |
| `ramp_ui_sim.js` | `node test/ramp_ui_sim.js [index.html]` | the `[RAMP CALC]` / `[RAMP UI]` blocks of the page (v2.2.16): cycle model of `gen_ramp.v` (period and value after the scan floor, both directions; the triangle rises after the floor in both), f → step (nearest frequency, float32 steps, limits), amplitude / offset round trip and clamps, parsers, tabs, wheel of the freq tab, Lock osc. screen (window, zoom → limits, Single / AUTO turn it off). Its sawtooth cases (1, 2.2, 4.6, 5.6, 6.2, 6.3, 7.3) run only if the page has the `lock_ramp_sawtooth` checkbox: 65 checks here, 73 on the page of lock_in+pid_harmonic 2.3.31 |
| `lua_data_test.py` | `python3 -I test/lua_data_test.py` (needs `gcc`) | v2.2.19 (port of lock_in+pid_harmonic 2.3.34), POST `<App>/data`: host build of `src/lua_data.c` + `lua_json.c` + `test/lua_api_mock.c` reached with ctypes as `lua/data.lua` does (no LuaJIT on the PC), the App loaded / unloaded by `test/rp_module_mock.c` (`rp_module_ctx` with the layouts of 2.00-35 and 2025.2): `dlopen(RTLD_NOLOAD)`, answers of `rp_lua_data()` (probe, cJSON numbers, strings, broken bodies, a 6 kB Config load in one body, more than `PARAMS_NUM` params), section C (`control_finn.py`) skipped: no HTTP client in this repo, static checks of `data.lua` / `nginx.conf` / Makefiles, App id from the URI, the same sources built for another App, only `rp_lua_data` exported, frozen FFI contract, running App only (section G) (39 checks) |
| `lua_data_page_sim.js` | `node test/lua_data_page_sim.js [index.html] [--old]` | v2.2.19: the real `[LUA DATA]` block, `probeApp()` and `postParamsChunks()` against an nginx model: everything through `<App>/data` (100 sends, 0 `POST /data`), 404 / 405 → `/data` and kept until the next `probeApp()`, retry of a timed-out chunk on `<App>/data` without `xmin` / `xmax`, 500 = failure, probe answers, static checks. 26 checks; the page of 2.2.18 (`--old`) fails 22 |
| `forcex_race_sim.js` | `node test/forcex_race_sim.js [index.html] [--old]` | the `[FORCEX]` block (v2.2.16): harness of `lock_capture_ui_sim.js` with the real `sendParams()` / `doGetData()` / `loadParams()` / `resetZoom()` / `postParamsChunks()` and a server model that follows `src/main.c` (`forcex_state`, ratio 0.03, `FORCEX_STALE_MS`, float32 windows, POST without window): stale forceX of a GET (cases 1-4), POST timed out and retried with the 2nd click during the wait and kp changed back (case 5), timed-out POST served with its answer lost, from s and from µs (case 6, 16 runs), a zoom the server ignores in `forcex_state` (case 7). 19/19; `--old` with the `index.html` of the first round fails 6b, 6c, 7b |
| `plot_wheel_sim.js` | `node test/plot_wheel_sim.js [index.html]` | mouse wheel on the plot: no key / SHIFT / ALT (one Y axis), limits, debounce, Capture Lock (v2.2.9) |
| `osc_presets_sim.js` | `node test/osc_presets_sim.js [index.html]` | the OscA\|OscB presets, the `usr` dialog and the Ext Trig → Trigger panel rule (v2.2.10) |
| `lock_quick_trig_sim.js` | `node test/lock_quick_trig_sim.js [index.html]` | the quick trigger buttons time / level / time+level of Lock Control: type set, pending click without POST, one click on the graph → values + one Trigger Lock (Capture Lock), cancel, ARMED / LOCKED, POST in flight (also LOCKED + POST in flight: release then request), message without layout shift, buttons in one centered flex row; uses the harness of `lock_capture_ui_sim.js` (v2.2.13, port of lock_in+pid_harmonic 2.3.28, 57 checks) |
| `raw_trigger_sim.js` | `node test/raw_trigger_sim.js [index.html]` | the scope trigger level in Raw Mode (ADC counts): `[RAW TRIGGER]` block, Level field, Raw Mode button, Config → load, code checks of the page and of `src/` (v2.2.14, port of lock_in+pid_harmonic 2.3.29, 45 checks; v2.2.15: half counts rounded as the controller and AUTO code checks, 53 checks) |
| `disp_labels_sim.js` | `node test/disp_labels_sim.js [index.html]` | titles of the lock-in displays (X, Y, R, ϕ, F1 … F3) with Raw Mode on / off / on / off through the real `display_update()` (bug 10, 2.2.17-36: they stayed `X [int]` after Raw Mode off); bug 11 (v2.2.18, checks 11.1-11.3): the real `format_oom()` through the real `display_update()`, the case of the board (in2 HV, 97 counts) and a sweep of 331 integers × 2 signs × 12 scales: no exponential notation (10 checks; the page before fails 3) |
| `trig_level_test.c` | `gcc -Wall -Werror -Isrc -o /tmp/trig_level_test test/trig_level_test.c src/fpga.c -lm && /tmp/trig_level_test` | `osc_fpga_cnv_cnt_to_trig_v()` is the inverse of `osc_fpga_cnv_v_to_cnt()` for every 14-bit level (real `src/fpga.c`, v2.2.14); levels with a fraction rounded as the page, Math.round (v2.2.15) |

Run them from `lock_in+pid/`. All exit with code 1 on failure. Results of v2.2.6 (`devAgent.md` 2026-10-10 08:30 and
09:14, `build_logs/rp_lock-in_pid_20261010_0914_v226b_sim.txt`): `lock_ctrl_sim` 35/35, `lock_bus_read_sim` PASS,
`lock_ctrl_ui_sim` 28/28, `lock_capture_ui_sim` 63/63, `trig_input_units_sim` 38/38, `config_load_window_sim` 21/21,
`trig_from_graph_sim` 0 failures, `auto_set_c_sim` 14/14. Counts reported in the CHANGELOG for later versions:
`lock_latency_sim` 418 checks (v2.2.8); `reset_zoom_sim` 36, `plot_wheel_sim` 59, `ramp_mod_period_sim` 14,
`lock_capture_ui_sim` 79, `auto_set_c_sim` 44, `lock_ctrl_sim` 46 (v2.2.9); `osc_presets_sim` 37 (v2.2.10). Node tests
run by devAgent on 2.2.10 (`build_logs/rp_lock-in_pid_20261016_1635_v2210_sim.txt`): `osc_presets` 37/37,
`config_load_window` 21/21, `lock_capture_ui` 79/79, `lock_ctrl_ui` 28/28, `minor_ui` 7/7, `plot_wheel` 59/59,
`reset_zoom` 36/36, `trig_input_units` 38/38, `trig_from_graph` 0 failures (2.2.10 only changed the web page).
v2.2.16 (CHANGELOG, `devAgent.md` 2026-11-13 14:50, 18:45 and 23:05): all **15** node sims pass, against the source
and the target (`ramp_ui_sim` 65/65, `reset_zoom_sim` 61/61, `trig_input_units_sim` 42/42, `forcex_race_sim` 19/19;
`config_load_window_sim`, `lock_capture_ui_sim`, `lock_ctrl_ui_sim` and `osc_presets_sim` take the `[FORCEX]` block,
they use the real `sendParams()`); `ramp_mod_period_sim.sh` PASS 14/14 (xsim 2015.2, `VIVADO_SETTINGS` of 2015.2);
`node --check` OK. C and FPGA unchanged, so `auto_set_c_sim`, `trig_level_test` and the RTL sims of the controller /
lock were not run again.

On the board the tests of each version are in `reportes/lock-in_pid.md` and `reportes/lock-in_pid/` (Apps root);
v2.2.16: `2026-11-13_1806_v2216.md` (PASS except Force X 19/21), `2026-11-13_1848_forcex_retry.md` (first round of the
fix) and `2026-11-13_2312_forcex_retry2.md` (PASS: with a timed-out POST served by the server 21/21, 20/20 quick clicks
without hook). They use a hook pasted in the console of the page that holds the answer of the next POST (`__hold`,
`__serve`, `__log`; `devAgent.md` 2026-11-13 18:45) to reproduce a hang of nginx. The LOCK MODE procedure of
`test_files/lock_test.md` (used for lock_in+pid_harmonic) does not apply to this App, which adds no modulation to OUT1:
there is no `lock_mode` config of this App and RP1 runs `dummy_simulator` without its LPF, so a real lock is **not
verifiable on the current bench** (to be defined by the user).

## Installing on the board

From a package (`archive/*.tar.gz` or `.zip`, or a GitHub release):

```bash
tar -xzf lock_in+pid-2.2.19-<build>-devbuild.tar.gz
./upload_app.sh rp-XXXXXX.local          # -p <ssh port>; -w uploads only index.html, js, css
ssh root@rp-XXXXXX.local systemctl restart redpitaya_nginx   # v2.2.19: nginx reads the new location <App>/data
```

**v2.2.19: restart nginx after installing** (or after changing `nginx.conf` / `lua/data.lua`): nginx reads the
`nginx.conf` of the Apps only when it starts. Until then `/lock_in+pid/data` answers 404 and the page use
`POST /data` (they work, but every POST leaves a connection open, as before). The console of the page says so
(`appDataPost: ... answered 404 ...`). Restarting nginx unloads the App: open the page again.

`upload_app.sh` creates and installs an SSH key if needed, makes the file system writable, replaces
`/opt/redpitaya/www/apps/lock_in+pid/` and copies the App. By hand: copy the folder `lock_in+pid/` of the package
(not the source folder) to `/opt/redpitaya/www/apps/` with the file system in read-write mode, keeping `fpga.sh`
executable (755). From the sources: `make -C lock_in+pid upload RPIP=rp-XXXXXX.local`.

After installing: open the App page, or stop + start it (`/bazaar?stop=lock_in+pid`, `/bazaar?start=lock_in+pid`)
if an older version was running. If `nginx.conf` changed, restart nginx (`systemctl restart redpitaya_nginx`).

Notes for Ecosystem 2.0 (`testAgent.md`):

- In a non-interactive SSH, `rw` needs `PATH_REDPITAYA`: `export PATH_REDPITAYA=/opt/redpitaya; /opt/redpitaya/sbin/rw`
  (the `upload*` targets do so, and `upload_app.sh` since v2.2.7: `/opt/redpitaya/sbin/rw` on Ecosystem 2.0,
  `/boot/sbin/rw` on 0.9x; its `-w` option removed `{index.html,js.css}` up to v2.2.6, now `{index.html,js,css}`).
- Each `POST /data` leaves an open connection in the nginx of the board; after long sessions restart it with
  `systemctl restart redpitaya_nginx` (then start the App again).
- Close any tab with the main menu of the board before testing: it can relaunch the main menu and unload the App.

## Versioning and packages

- Version: `lock_in+pid/info/info.json` (`"version": "2.2.16-BUILD_NUMBER"`), `CHANGELOG.md`, `README.md` ("Current
  version"). Since v2.2.8 the build writes the version of `info.json` in `<title>` and in the page title of
  `target/…/index.html`; the title in the source `index.html` (`Oscilloscope+lock-in+PID (v2.2.16)`, l. 19) does not
  matter. Build number: `_build_number`.
  Revision: `REVISION` (default `devbuild`).
- Package name: `lock_in+pid-<VER>-<BUILD_NUMBER>-<REVISION>.{zip,tar.gz}` in `archive/` (v2.2.10: build 23; v2.2.16: build 32, `lock_in+pid-2.2.16-32-devbuild`, with the same
  `fpga.bit.bin` (`3ba3b00a…`) as v2.2.9 … v2.2.15: only the web page and the rebuilt `controllerhf.so`, same sources,
  changed; the 2.2.16-31 of the first commit is obsolete).
- Branches: since 2026-10-15 `master` is the 2.2.x line (FPGA Vivado 2020.1, Ecosystem 2.0); the 0.2.x series (FPGA
  Vivado 2015.2, Ecosystems 0.9x / 1.0) stays in the tags `v0.2.1`, `v0.2.3`, `v0.2.4`. Tags `v2.2.5` .. `v2.2.16` (local; `v2.2.16` is on the commit of the documentation).
  `devel2.0` is left as it was and is no longer used. pid 2.2.6 = `_h` 2.3.10-2.3.17, 2.2.7 = 2.3.18, 2.2.8 = 2.3.19
  (+ the reference delay of 2.3.20), 2.2.9 = 2.3.21-2.3.23, 2.2.10 = 2.3.24, 2.2.11 = 2.3.26, 2.2.12 = 2.3.27, 2.2.13 = 2.3.28, 2.2.14 = 2.3.29,
  2.2.15 = 2.3.30, 2.2.16 = 2.3.31 + 2.3.32 (`lock_in+pid_plus` 2.2.0 + 2.2.1, triangle only).
