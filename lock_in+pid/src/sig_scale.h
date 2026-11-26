/**
 * @brief lock_in+pid: display scale of the signals (v2.2.17, 2nd commit)
 *
 * What one count of a signal of the FPGA is in volts, for the display only (scope traces, Measure table, scope
 * trigger level in volts). The FPGA always gets the same integers: nothing here changes a register.
 *
 * A signal is shown as  V = (n + c) * fs / 8192,  n the integer of the FPGA, fs the voltage of 8192 counts and c a
 * correction in counts (rp_sig_scale()). The rules (the page uses the same ones, block [CALIB DISPLAY] of index.html,
 * for its mV labels and the V / mV typed in the fields):
 *
 *  - in1 / in2 (direct input readings): full scale of that input in its range (gain_ch1 / gain_ch2 = jumper of IN1 /
 *    IN2: 0 LV, 1 HV), times the probe attenuation of that input (prb_att_ch1 / prb_att_ch2), and the ADC offset
 *    correction of that input and range (calib.h). Before this commit the scope channel A used the settings and the
 *    full scale of IN1 for any signal, also in2 (and B those of IN2).
 *  - Internal signals derived from the inputs (error, in1-in2, signal_i, Xo .. sqFo, pidX_in from them, the
 *    references when they do not go to an output, "0"): one common factor, the mean of the IN1 and IN2 full scales
 *    of the range in use (times the probe attenuation). If IN1 and IN2 have different range or probe settings, the
 *    mean of the LV full scales without probe factor (approximate). No offset (they are demodulated, filtered or
 *    mixed signals: the ADC offset is not theirs).
 *  - Output signals (ctrl_A, Ramp A, PID A out, aux_A and the B ones): full scale of the DAC of the output they go
 *    to (be_chX_fs = FS_DAC / gainCalc): the output where the signal or its chain is routed by out1_sw / out2_sw
 *    (chain A = ctrl_A, Ramp A, PID A out, aux_A; first OUT1, then OUT2), else OUT1 for chain A and OUT2 for
 *    chain B. The DAC offset (c = -be_chX_dc_offs, official library: n = V*8192/FS + offset) only for the signal
 *    that IS the integer of the DAC (routed directly) and, for ctrl_A / ctrl_B, also for its ramp (ctrl = ramp +
 *    PID out: the offset counted once, in the ramp, so ramp + PID out = ctrl also in volts). Other output signals
 *    (e.g. PID A out added to the ramp) without offset.
 *  - References (sin_ref, cos_ref, cos_1f .. cos_3f, sq_ref, sq_quad, sq_phas): like an output signal when routed
 *    directly to OUT1 / OUT2, else like an internal signal.
 *
 * Header only (static inline): used by main.c (scale_ch1/2), worker.c (traces, Measure, trigger) and the host
 * tests (test/sig_scale_dump.c, compared with the page by test/calib_display_sim.js).
 */
#ifndef __SIG_SCALE_H
#define __SIG_SCALE_H

#include <stdint.h>
#include "calib.h"

/* signals (not FPGA codes: the selectors map their codes to these) */
enum {
    RP_SIG_ZERO = 0, RP_SIG_IN1, RP_SIG_IN2, RP_SIG_INT,
    RP_SIG_CTRL_A, RP_SIG_RAMP_A, RP_SIG_PIDA_OUT, RP_SIG_AUX_A,
    RP_SIG_CTRL_B, RP_SIG_RAMP_B, RP_SIG_PIDB_OUT, RP_SIG_AUX_B,
    RP_SIG_SIN_REF, RP_SIG_COS_REF, RP_SIG_COS_1F, RP_SIG_COS_2F, RP_SIG_COS_3F,
    RP_SIG_SQ_REF, RP_SIG_SQ_QUAD, RP_SIG_SQ_PHAS,
    RP_SIG_PIDA_IN, RP_SIG_PIDB_IN,
    RP_SIG_N
};

/* kind of scale (rp_sig_scale()) */
#define RP_SIG_KIND_INPUT  0   /* direct input reading */
#define RP_SIG_KIND_INT    1   /* internal, common input factor */
#define RP_SIG_KIND_OUT    2   /* DAC */

/* settings that choose the scale */
typedef struct rp_sig_sel_s {
    int gain1, gain2;          /* gain_ch1 / gain_ch2: 0 LV, 1 HV */
    int att1, att2;            /* prb_att_ch1 / prb_att_ch2: 0 x1, 1 x10 */
    int out1_sw, out2_sw;      /* lock_out1_sw / lock_out2_sw */
    int pidA_sw, pidB_sw;      /* lock_pidA_sw / lock_pidB_sw */
} rp_sig_sel_t;

/* voltage of a full scale field (old units: V * 2^32 / 100) */
static inline double rp_sig_fs_v(uint32_t fs)
{
    return fs / 4294967296.0 * 100.0;
}

/* scope selector (lock_oscA_sw / lock_oscB_sw) -> signal */
static inline int rp_sig_of_osc_sw(int sw)
{
    static const int t[] = {
        RP_SIG_ZERO, RP_SIG_IN1, RP_SIG_IN2, RP_SIG_INT /* error */,
        RP_SIG_CTRL_A, RP_SIG_CTRL_B, RP_SIG_RAMP_A, RP_SIG_RAMP_B, RP_SIG_PIDA_IN, RP_SIG_PIDB_IN,
        RP_SIG_PIDA_OUT, RP_SIG_PIDB_OUT, RP_SIG_SIN_REF, RP_SIG_COS_REF, RP_SIG_COS_1F, RP_SIG_COS_2F,
        RP_SIG_COS_3F, RP_SIG_SQ_REF, RP_SIG_SQ_QUAD, RP_SIG_SQ_PHAS };
    if(sw >= 0 && sw < (int)(sizeof(t) / sizeof(t[0])))
        return t[sw];
    return RP_SIG_INT;   /* 20 square ref (bin), 21 signal_i, 22.. Xo .. sqFo */
}

/* PID input selector (lock_pidA_sw / lock_pidB_sw) -> signal */
static inline int rp_sig_of_pid_sw(int sw)
{
    static const int t[] = {
        RP_SIG_RAMP_A, RP_SIG_SIN_REF, RP_SIG_COS_REF, RP_SIG_COS_1F, RP_SIG_COS_2F, RP_SIG_COS_3F,
        RP_SIG_SQ_REF, RP_SIG_SQ_QUAD, RP_SIG_SQ_PHAS, RP_SIG_AUX_A };
    if(sw >= 10 && sw <= 19)
        return t[sw - 10];
    return RP_SIG_INT;   /* 0 error, 1..8 Xo .. sqFo, 9 signal_i */
}

/* output selector (lock_out1_sw: dac 1, lock_out2_sw: dac 2) -> signal that is the integer of the DAC */
static inline int rp_sig_of_out_sw(int dac, int sw)
{
    switch(sw) {
    case 0:  return RP_SIG_ZERO;
    case 1:  return RP_SIG_IN1;
    case 2:  return RP_SIG_IN2;
    case 4:  return (dac == 1) ? RP_SIG_SIN_REF : RP_SIG_COS_REF;
    case 5:  return RP_SIG_COS_1F;
    case 6:  return RP_SIG_COS_2F;
    case 7:  return RP_SIG_COS_3F;
    case 8:  return RP_SIG_SQ_REF;
    case 9:  return RP_SIG_SQ_QUAD;
    case 10: return RP_SIG_SQ_PHAS;
    case 11: return (dac == 1) ? RP_SIG_PIDA_OUT : RP_SIG_PIDB_OUT;
    case 12: return RP_SIG_CTRL_A;
    case 13: return RP_SIG_CTRL_B;
    case 15: return (dac == 1) ? RP_SIG_AUX_A : RP_SIG_AUX_B;
    default: return RP_SIG_INT;   /* 3 in1-in2, 14 error */
    }
}

/* output chain of a signal: 1 (A), 2 (B), 0 none */
static inline int rp_sig_chain(int sig)
{
    if(sig >= RP_SIG_CTRL_A && sig <= RP_SIG_AUX_A) return 1;
    if(sig >= RP_SIG_CTRL_B && sig <= RP_SIG_AUX_B) return 2;
    return 0;
}

static inline int rp_sig_is_ref(int sig)
{
    return (sig >= RP_SIG_SIN_REF && sig <= RP_SIG_SQ_PHAS);
}

/* the DAC offset of a DAC whose integer is the signal direct is counted in sig */
static inline int rp_sig_carries(int sig, int direct)
{
    return (sig == direct) || (direct == RP_SIG_CTRL_A && sig == RP_SIG_RAMP_A) ||
                              (direct == RP_SIG_CTRL_B && sig == RP_SIG_RAMP_B);
}

/* full scale [V] of input 1 / 2 in LV (hv = 0) or HV */
static inline double rp_sig_in_fs(const rp_calib_params_t *c, int input, int hv)
{
    if(input == 1)
        return rp_sig_fs_v(hv ? c->fe_ch1_fs_g_lo : c->fe_ch1_fs_g_hi);
    return rp_sig_fs_v(hv ? c->fe_ch2_fs_g_lo : c->fe_ch2_fs_g_hi);
}

/* common factor of the internal signals (see the top) */
static inline double rp_sig_in_common_fs(const rp_calib_params_t *c, const rp_sig_sel_t *s)
{
    int hv1 = (s->gain1 != 0), hv2 = (s->gain2 != 0), a1 = (s->att1 > 0), a2 = (s->att2 > 0);
    if(hv1 == hv2 && a1 == a2)
        return (rp_sig_in_fs(c, 1, hv1) + rp_sig_in_fs(c, 2, hv1)) / 2.0 * (a1 ? 10.0 : 1.0);
    return (rp_sig_in_fs(c, 1, 0) + rp_sig_in_fs(c, 2, 0)) / 2.0;
}

/* scale of a signal: *fs_v voltage of 8192 counts, *offs correction in counts (V = (n + offs) * fs_v / 8192),
 * returns the kind (RP_SIG_KIND_*) */
static inline int rp_sig_scale(const rp_calib_params_t *c, const rp_sig_sel_t *s, int sig, double *fs_v, int32_t *offs)
{
    int d;
    if(sig == RP_SIG_PIDA_IN) sig = rp_sig_of_pid_sw(s->pidA_sw);
    if(sig == RP_SIG_PIDB_IN) sig = rp_sig_of_pid_sw(s->pidB_sw);

    if(sig == RP_SIG_IN1 || sig == RP_SIG_IN2) {
        int in = (sig == RP_SIG_IN1) ? 1 : 2;
        int hv = ((in == 1 ? s->gain1 : s->gain2) != 0);
        int att = ((in == 1 ? s->att1 : s->att2) > 0);
        *fs_v = rp_sig_in_fs(c, in, hv) * (att ? 10.0 : 1.0);
        *offs = rp_calib_adc_offs(c, in, hv);
        return RP_SIG_KIND_INPUT;
    }
    if(rp_sig_chain(sig) || rp_sig_is_ref(sig)) {
        int direct[2];
        direct[0] = rp_sig_of_out_sw(1, s->out1_sw);
        direct[1] = rp_sig_of_out_sw(2, s->out2_sw);
        for(d = 0; d < 2; d++) {
            if(rp_sig_carries(sig, direct[d])) {
                *fs_v = rp_sig_fs_v(d ? c->be_ch2_fs : c->be_ch1_fs);
                *offs = -(d ? c->be_ch2_dc_offs : c->be_ch1_dc_offs);
                return RP_SIG_KIND_OUT;
            }
        }
        if(rp_sig_chain(sig)) {
            int dac = rp_sig_chain(sig) - 1;    /* default: A -> OUT1, B -> OUT2 */
            for(d = 0; d < 2; d++)
                if(rp_sig_chain(direct[d]) == rp_sig_chain(sig)) { dac = d; break; }
            *fs_v = rp_sig_fs_v(dac ? c->be_ch2_fs : c->be_ch1_fs);
            *offs = 0;
            return RP_SIG_KIND_OUT;
        }
    }
    *fs_v = rp_sig_in_common_fs(c, s);
    *offs = 0;
    return RP_SIG_KIND_INT;
}

#ifdef LOCK_OSCA_SW
/* settings of a parameter table of the controller (main.h) */
static inline void rp_sig_sel_of_params(rp_sig_sel_t *s, const rp_app_params_t *p)
{
    s->gain1   = (int)p[GAIN_CH1].value;
    s->gain2   = (int)p[GAIN_CH2].value;
    s->att1    = (int)p[PRB_ATT_CH1].value;
    s->att2    = (int)p[PRB_ATT_CH2].value;
    s->out1_sw = (int)p[LOCK_OUT1_SW].value;
    s->out2_sw = (int)p[LOCK_OUT2_SW].value;
    s->pidA_sw = (int)p[LOCK_PIDA_SW].value;
    s->pidB_sw = (int)p[LOCK_PIDB_SW].value;
}

/* scale of the signal shown on scope channel A (ch 0) or B (ch 1) */
static inline int rp_sig_osc_scale(const rp_calib_params_t *c, const rp_app_params_t *p, int ch,
                                   float *fs_v, int32_t *offs)
{
    rp_sig_sel_t s;
    double fs = 1;
    int32_t o = 0;
    int k;
    rp_sig_sel_of_params(&s, p);
    k = rp_sig_scale(c, &s, rp_sig_of_osc_sw((int)p[ch ? LOCK_OSCB_SW : LOCK_OSCA_SW].value), &fs, &o);
    if(fs_v) *fs_v = (float)fs;
    if(offs) *offs = o;
    return k;
}
#endif

#endif /* __SIG_SCALE_H */
