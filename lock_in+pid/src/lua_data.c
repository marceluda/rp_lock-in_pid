/**
 * lockin-transport-common v1 (lua_data.c) -- canonical copy: rp_lock-in_pid_h/lock_in+pid_harmonic/src/lua_data.c
 * Do not edit the copies in other Apps: edit the canonical one and run rp_lock-in_pid_h/resources/sync_transport.sh.
 *
 * POST <App>/data without the fd leak of POST /data (reportes/nginx_close_wait.md, nginx_close_wait_faseB.md: the
 * rp_module never finalizes a POST /data request, every one leaves its connection open in the nginx worker until the
 * worker dies). The location `= /<App id>/data` of the nginx.conf of the App runs lua/data.lua (LuaJIT FFI, in the
 * nginx worker, same thread as the rp_module): it reads the body with ngx.req.read_body() (lua-nginx-module finalizes
 * the request), gets THIS controllerhf.so with dlopen(RTLD_NOW | RTLD_NOLOAD) (only if the rp_module has it loaded:
 * never a second copy, which would run without rp_app_init()), dlsym("rp_lua_data"), calls it, copies the answer
 * (ffi.string) and dlclose()s its reference.
 *
 * ===================================== FROZEN FFI CONTRACT (all the Apps) =====================================
 *
 *     const char *rp_lua_data(const char *body, int len);
 *
 *   lua/data.lua declares it as  typedef const char *(*lpjs_rp_lua_data_fn)(const char *body, int len);
 *   ffi.cdef declarations live as long as the nginx worker and are shared by every App (one Lua VM per worker): the
 *   FIRST declaration of a name wins, a second one is an error (ignored by the pcall of data.lua). So this signature
 *   and the typedef name must stay identical in every App and every version (also lock_in+pid_harmonic 3.0.0, which
 *   declares the same). A different signature needs a NEW symbol and a NEW typedef name (e.g. rp_lua_data2 /
 *   lpjs_rp_lua_data2_fn), never a change of these.
 *
 *   body: the JSON of POST /data, {"datasets":{"params":{"name":value,...}}} (values: numbers; numbers as strings and
 *         {"value":X} are accepted too); empty, or "params":{}, = probe (nothing applied). NUL terminated; len is
 *         its length (not needed).
 *   answer: NUL terminated, in a static buffer valid until the next call (the caller copies it at once):
 *         the same as POST /data, {"app":{"id":APP,"version":V},"datasets":{"params":{...all...}},"status":"OK"};
 *         with a body that is not valid JSON / without datasets.params: status "ERROR" + "reason" (and the params),
 *         nothing applied (the rp_module did not answer at all); more than PARAMS_NUM params: status "ERROR",
 *         reason "Too many parameters", nothing applied (rp_set_params() of the Apps refuses them all anyway).
 *   Threads: called only from the nginx worker thread (as rp_set_params() by the rp_module): no lock here.
 * ===============================================================================================================
 *
 * App-generic: the App id comes from -DLUA_DATA_APP_ID (src/Makefile: the name of the App folder), the version from
 * version.h (-DVERSION), the params from rp_set_params() / rp_get_params() and PARAMS_NUM of main.h.
 * Taken from rp_lua_data() of src/ws_shim.c of lock_in+pid_harmonic 3.0.0 (rp_lock-in_pid_h_JS, devJS, tag v3.0.0),
 * without the rp_api_mutex of the websocket version.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "main.h"
#include "version.h"
#include "lua_json.h"

/* Without it: a warning (an error with the -Werror of src/Makefile; host builds of the tests that compile every .c of src/
 * only warn) and an id that is no App */
#ifndef LUA_DATA_APP_ID
#warning "LUA_DATA_APP_ID is not defined (src/Makefile: -DLUA_DATA_APP_ID='\"<App id>\"')"
#define LUA_DATA_APP_ID "LUA_DATA_APP_ID-not-defined"
#endif

#define LUA_DATA_EXPORT    __attribute__((visibility("default")))
#define LUA_DATA_BUF_SIZE  (64 * 1024)          /* answer: params only (~6 kB with 225 params) */
#define LUA_DATA_MAX_IN    (PARAMS_NUM + 16)

static char       lua_data_buf[LUA_DATA_BUF_SIZE];
static rpld_out_t lua_data_out = { lua_data_buf, sizeof(lua_data_buf), 0, 0 };

LUA_DATA_EXPORT const char *rp_lua_data(const char *body, int len);

LUA_DATA_EXPORT const char *rp_lua_data(const char *body, int len)
{
    static rp_app_params_t in[LUA_DATA_MAX_IN + 1];
    static char            names[LUA_DATA_MAX_IN][RPLD_NAME_MAX];
    rp_app_params_t *p = NULL;
    rpld_out_t *o = &lua_data_out;
    rpld_parser_t ps;
    int n = 0, i, np;
    const char *reason = NULL;

    (void)len;
    ps.s = body ? body : "";
    ps.i = 0;
    rpld_skip_ws(&ps);
    if(ps.s[ps.i] != '\0') {                        /* empty body: probe */
        if(rpld_find_member(&ps, "datasets") < 0)
            reason = "Can not find 'datasets' in req body";
        else if(rpld_find_member(&ps, "params") < 0)
            reason = "Can not find 'params' in req body";
        else if(rpld_parse_params(&ps, in, names, LUA_DATA_MAX_IN, &n, "rp_lua_data") < 0)
            reason = "Can not parse the params of the req body";
    }
    if(!reason && n > PARAMS_NUM)                   /* rp_set_params() refuses more than PARAMS_NUM: say it */
        reason = "Too many parameters";
    if(reason)
        n = 0;                                      /* nothing applied from a broken body */
    in[n].name = NULL;
    if(n > 0 && rp_set_params(in, n) < 0)
        fprintf(stderr, "rp_lua_data: rp_set_params() failed\n");

    rpld_out_reset(o);
    rpld_puts(o, "{\"app\":{\"id\":\"" LUA_DATA_APP_ID "\",\"version\":\"" VERSION_STR "\"},\"datasets\":{\"params\":{");
    np = rp_get_params(&p);
    if(np > PARAMS_NUM)
        np = PARAMS_NUM;
    for(i = 0; p != NULL && i < np && p[i].name != NULL; i++) {
        if(i)
            rpld_puts(o, ",");
        rpld_puts(o, "\"");
        rpld_puts(o, p[i].name);
        rpld_puts(o, "\":");
        rpld_put_param(o, (double)p[i].value);
    }
    rpld_puts(o, "}},\"status\":\"");
    rpld_puts(o, reason ? "ERROR" : "OK");
    rpld_puts(o, "\"");
    if(reason) {
        rpld_puts(o, ",\"reason\":\"");
        rpld_puts(o, reason);
        rpld_puts(o, "\"");
    }
    rpld_puts(o, "}");
    if(o->overflow)
        snprintf(lua_data_buf, sizeof(lua_data_buf),
                 "{\"app\":{\"id\":\"%s\"},\"status\":\"ERROR\",\"reason\":\"answer too big\"}", LUA_DATA_APP_ID);
    if(p) {
        for(i = 0; i < np; i++)
            if(p[i].name)
                free(p[i].name);
        free(p);
    }
    return lua_data_buf;
}
