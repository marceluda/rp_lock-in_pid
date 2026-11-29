/**
 * lockin-transport-common v1 (lua_json.c) -- canonical copy: rp_lock-in_pid_h/lock_in+pid_harmonic/src/lua_json.c
 * Do not edit the copies in other Apps: edit the canonical one and run rp_lock-in_pid_h/resources/sync_transport.sh.
 *
 * JSON helpers of the <App>/data endpoint (see lua_json.h and lua_data.c). Taken from src/ws_shim.c of
 * lock_in+pid_harmonic 3.0.0 (rp_lock-in_pid_h_JS, devJS, tag v3.0.0): output buffer + ws_put_param(), and the parser
 * (ws_parse_string / ws_parse_value / ws_skip_value / ws_text_number / ws_parse_params / ws_find_member), without the
 * websocket parts (ws_seq, ws_hello, frames).
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <float.h>
#include <limits.h>

#include "lua_json.h"

/* ---------------------------------------------------------------- output buffer */

void rpld_out_reset(rpld_out_t *o)
{
    o->len = 0;
    o->overflow = 0;
    if(o->size)
        o->buf[0] = '\0';
}

void rpld_putn(rpld_out_t *o, const char *s, size_t n)
{
    if(o->overflow)
        return;
    if(o->len + n + 1 > o->size) {
        o->overflow = 1;
        return;
    }
    memcpy(&o->buf[o->len], s, n);
    o->len += n;
    o->buf[o->len] = '\0';
}

void rpld_puts(rpld_out_t *o, const char *s)
{
    rpld_putn(o, s, strlen(s));
}

static void rpld_putf(rpld_out_t *o, const char *fmt, double d)
{
    char tmp[64];
    int n = snprintf(tmp, sizeof(tmp), fmt, d);
    if(n > 0)
        rpld_putn(o, tmp, (n < (int)sizeof(tmp)) ? (size_t)n : sizeof(tmp) - 1);
}

static char *rpld_ulltoa(unsigned long long v, char *end)   /* writes backwards, returns the first char */
{
    *end = '\0';
    do {
        *--end = (char)('0' + (v % 10));
        v /= 10;
    } while(v);
    return end;
}

/* Same text as cJSON print_number() of the rp_module (GET/POST /data answers), so that a client compares the same
 * values it gets through /data (e.g. 0.1 -> "0.100000", not the float32 0.100000001). */
void rpld_put_param(rpld_out_t *o, double d)
{
    if(!isfinite(d)) {
        rpld_puts(o, "null");
        return;
    }
    if(d <= INT_MAX && d >= INT_MIN && fabs((double)(int)d - d) <= DBL_EPSILON) {
        char tmp[24], *p;
        int neg = ((int)d < 0);
        p = rpld_ulltoa(neg ? (unsigned long long)(-(long long)(int)d) : (unsigned long long)(int)d, &tmp[sizeof(tmp) - 1]);
        if(neg)
            *--p = '-';
        rpld_puts(o, p);
    }
    else if(fabs(floor(d) - d) <= DBL_EPSILON && fabs(d) < 1.0e60)
        rpld_putf(o, "%.0f", d);
    else if(fabs(d) < 1.0e-3 || fabs(d) > 1.0e9)
        rpld_putf(o, "%e", d);
    else
        rpld_putf(o, "%f", d);
}

/* ---------------------------------------------------------------- parser */

void rpld_skip_ws(rpld_parser_t *ps)
{
    while(ps->s[ps->i] == ' ' || ps->s[ps->i] == '\t' || ps->s[ps->i] == '\n' || ps->s[ps->i] == '\r')
        ps->i++;
}

/* String at ps->i (on the opening quote). Copies at most n-1 chars to out (may be NULL). 0 ok, -1 error. */
static int rpld_parse_string(rpld_parser_t *ps, char *out, size_t n)
{
    size_t k = 0;
    if(ps->s[ps->i] != '"')
        return -1;
    ps->i++;
    while(ps->s[ps->i] != '\0' && ps->s[ps->i] != '"') {
        char c = ps->s[ps->i++];
        if(c == '\\') {
            char e = ps->s[ps->i];
            if(e == '\0')
                return -1;
            ps->i++;
            switch(e) {
            case 'n': c = '\n'; break;
            case 't': c = '\t'; break;
            case 'r': c = '\r'; break;
            case 'b': c = '\b'; break;
            case 'f': c = '\f'; break;
            case 'u':
                {
                    int h;
                    for(h = 0; h < 4 && ps->s[ps->i] != '\0'; h++)
                        ps->i++;
                    c = '?';
                }
                break;
            default:  c = e; break;   /* \" \\ \/ */
            }
        }
        if(out && k + 1 < n)
            out[k++] = c;
    }
    if(ps->s[ps->i] != '"')
        return -1;
    ps->i++;
    if(out && n)
        out[k] = '\0';
    return 0;
}

static int rpld_skip_value(rpld_parser_t *ps);

/* Value at ps->i: string or bare token (number, true, false, null) -> text (<= n-1 chars); object -> its "value"
 * member (as the rp_sdk Apps send); array -> skipped. *has = 1 if text holds a scalar. 0 ok, -1 error. */
static int rpld_parse_value(rpld_parser_t *ps, char *text, size_t n, int *has)
{
    char c;
    *has = 0;
    rpld_skip_ws(ps);
    c = ps->s[ps->i];
    if(c == '"') {
        if(rpld_parse_string(ps, text, n) < 0)
            return -1;
        *has = 1;
        return 0;
    }
    if(c == '{') {
        ps->i++;
        rpld_skip_ws(ps);
        if(ps->s[ps->i] == '}') {
            ps->i++;
            return 0;
        }
        while(1) {
            char key[32];
            rpld_skip_ws(ps);
            if(rpld_parse_string(ps, key, sizeof(key)) < 0)
                return -1;
            rpld_skip_ws(ps);
            if(ps->s[ps->i] != ':')
                return -1;
            ps->i++;
            if(!strcmp(key, "value")) {
                int h = 0;
                if(rpld_parse_value(ps, text, n, &h) < 0)
                    return -1;
                if(h)
                    *has = 1;
            }
            else if(rpld_skip_value(ps) < 0)
                return -1;
            rpld_skip_ws(ps);
            if(ps->s[ps->i] == ',') {
                ps->i++;
                continue;
            }
            if(ps->s[ps->i] == '}') {
                ps->i++;
                return 0;
            }
            return -1;
        }
    }
    if(c == '[')
        return rpld_skip_value(ps);
    {
        size_t k = 0;
        while(ps->s[ps->i] != '\0' && strchr(",}] \t\r\n", ps->s[ps->i]) == NULL) {
            if(k + 1 < n)
                text[k++] = ps->s[ps->i];
            ps->i++;
        }
        if(k == 0)
            return -1;
        text[k] = '\0';
        *has = 1;
    }
    return 0;
}

static int rpld_skip_value(rpld_parser_t *ps)
{
    char c;
    rpld_skip_ws(ps);
    c = ps->s[ps->i];
    if(c == '"')
        return rpld_parse_string(ps, NULL, 0);
    if(c == '{' || c == '[') {
        char close = (c == '{') ? '}' : ']';
        ps->i++;
        rpld_skip_ws(ps);
        if(ps->s[ps->i] == close) {
            ps->i++;
            return 0;
        }
        while(1) {
            rpld_skip_ws(ps);
            if(c == '{') {
                if(rpld_parse_string(ps, NULL, 0) < 0)
                    return -1;
                rpld_skip_ws(ps);
                if(ps->s[ps->i] != ':')
                    return -1;
                ps->i++;
            }
            if(rpld_skip_value(ps) < 0)
                return -1;
            rpld_skip_ws(ps);
            if(ps->s[ps->i] == ',') {
                ps->i++;
                continue;
            }
            if(ps->s[ps->i] == close) {
                ps->i++;
                return 0;
            }
            return -1;
        }
    }
    while(ps->s[ps->i] != '\0' && strchr(",}] \t\r\n", ps->s[ps->i]) == NULL)
        ps->i++;
    return 0;
}

/* Text of a number: finite double, the whole text used (leading/trailing blanks allowed). 0 ok, -1 not a number. */
static int rpld_text_number(const char *t, double *v)
{
    char *end;
    double d;
    while(*t == ' ')
        t++;
    if(*t == '\0')
        return -1;
    d = strtod(t, &end);
    if(end == t)
        return -1;
    while(*end == ' ')
        end++;
    if(*end != '\0' || !isfinite(d))
        return -1;
    *v = d;
    return 0;
}

int rpld_parse_params(rpld_parser_t *ps, rp_app_params_t *in, char (*names)[RPLD_NAME_MAX], int max, int *np,
                      const char *who)
{
    int n = 0, ret = 0;
    rpld_skip_ws(ps);
    if(ps->s[ps->i] != '{') {
        fprintf(stderr, "%s: not a JSON object, ignored\n", who);
        *np = 0;
        return -1;
    }
    ps->i++;
    rpld_skip_ws(ps);
    if(ps->s[ps->i] == '}')
        ps->i++;
    else while(1) {
        char key[RPLD_NAME_MAX], text[64];
        int has = 0;
        double v;

        rpld_skip_ws(ps);
        if(rpld_parse_string(ps, key, sizeof(key)) < 0) { ret = -1; break; }
        rpld_skip_ws(ps);
        if(ps->s[ps->i] != ':') { ret = -1; break; }
        ps->i++;
        if(rpld_parse_value(ps, text, sizeof(text), &has) < 0) { ret = -1; break; }

        if(!strncmp(key, "ws_", 3) || !strcmp(key, "in_command")) {
            /* transport keys of the websocket version (ws_seq, ws_ping, ...): not parameters */
        }
        else if(has && rpld_text_number(text, &v) == 0) {
            if(n < max) {
                strncpy(names[n], key, RPLD_NAME_MAX - 1);
                names[n][RPLD_NAME_MAX - 1] = '\0';
                in[n].name        = names[n];
                in[n].value       = (float)v;    /* as rp_module: (float)valuedouble */
                in[n].fpga_update = 0;
                in[n].read_only   = 0;
                in[n].min_val     = 0;
                in[n].max_val     = 0;
                n++;
            }
        }
        else
            fprintf(stderr, "%s: %s is not a finite number, ignored\n", who, key);

        rpld_skip_ws(ps);
        if(ps->s[ps->i] == ',') { ps->i++; continue; }
        if(ps->s[ps->i] == '}') { ps->i++; break; }
        ret = -1;
        break;
    }
    if(ret < 0)
        fprintf(stderr, "%s: JSON error at %u, %d param(s) taken\n", who, (unsigned)ps->i, n);
    *np = n;
    return ret;
}

int rpld_find_member(rpld_parser_t *ps, const char *key)
{
    rpld_skip_ws(ps);
    if(ps->s[ps->i] != '{')
        return -1;
    ps->i++;
    rpld_skip_ws(ps);
    if(ps->s[ps->i] == '}')
        return -1;
    while(1) {
        char k[RPLD_NAME_MAX];
        rpld_skip_ws(ps);
        if(rpld_parse_string(ps, k, sizeof(k)) < 0)
            return -1;
        rpld_skip_ws(ps);
        if(ps->s[ps->i] != ':')
            return -1;
        ps->i++;
        if(!strcmp(k, key)) {
            rpld_skip_ws(ps);
            return 0;
        }
        if(rpld_skip_value(ps) < 0)
            return -1;
        rpld_skip_ws(ps);
        if(ps->s[ps->i] == ',') { ps->i++; continue; }
        return -1;
    }
}
