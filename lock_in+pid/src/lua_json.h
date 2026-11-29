/**
 * lockin-transport-common v1 (lua_json.h) -- canonical copy: rp_lock-in_pid_h/lock_in+pid_harmonic/src/lua_json.h
 * Do not edit the copies in other Apps: edit the canonical one and run rp_lock-in_pid_h/resources/sync_transport.sh.
 *
 * Small JSON helpers of the <App>/data endpoint (lua_data.c): an output buffer that writes the numbers as the cJSON of
 * the rp_module (POST /data answers), and a parser of the flat object of params of a POST /data body. App-generic:
 * only rp_app_params_t of main.h is used. Every function is hidden (not exported by controllerhf.so, also when the
 * App is built without -fvisibility=hidden): only rp_lua_data() is an entry point.
 *
 * Taken from src/ws_shim.c of lock_in+pid_harmonic 3.0.0 (rp_lock-in_pid_h_JS, devJS, tag v3.0.0), ws_ -> rpld_.
 */
#ifndef LUA_JSON_H
#define LUA_JSON_H

#include <stddef.h>
#include "main.h"

#define RPLD_HIDDEN     __attribute__((visibility("hidden")))
#define RPLD_NAME_MAX   64      /* longest param name kept + 1 (the longest of the lock-in Apps is 32) */

/* ---- output buffer (NUL terminated; overflow: the rest is dropped and the flag set) */
typedef struct rpld_out_s {
    char   *buf;
    size_t  size;
    size_t  len;
    int     overflow;
} rpld_out_t;

RPLD_HIDDEN void rpld_out_reset(rpld_out_t *o);
RPLD_HIDDEN void rpld_putn(rpld_out_t *o, const char *s, size_t n);
RPLD_HIDDEN void rpld_puts(rpld_out_t *o, const char *s);
/* a parameter value, same text as cJSON print_number() of the rp_module (e.g. 0.1f -> 0.100000, 131 -> 131) */
RPLD_HIDDEN void rpld_put_param(rpld_out_t *o, double d);

/* ---- parser */
typedef struct rpld_parser_s {
    const char *s;              /* NUL terminated text */
    size_t      i;              /* position */
} rpld_parser_t;

RPLD_HIDDEN void rpld_skip_ws(rpld_parser_t *ps);
/* object at ps->i: leaves ps->i on the value of the member `key` (0) or returns -1 (not there / JSON error) */
RPLD_HIDDEN int  rpld_find_member(rpld_parser_t *ps, const char *key);
/* object of params at ps->i ({"name":value,...}; value: number, number as a string or {"value":X}; "ws_*" and
 * "in_command" keys and values that are not finite numbers ignored) -> in[0..*np-1], names copied in names[] (at most
 * max). who: prefix of the messages on stderr. 0 ok, -1 JSON error (*np: the params read before the error). */
RPLD_HIDDEN int  rpld_parse_params(rpld_parser_t *ps, rp_app_params_t *in, char (*names)[RPLD_NAME_MAX], int max,
                                   int *np, const char *who);

#endif /* LUA_JSON_H */
