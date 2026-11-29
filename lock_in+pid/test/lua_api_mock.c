/* lock_in+pid 2.2.19 (port of lock_in+pid_harmonic 2.3.34): mock of the API of src/main.c (rp_set_params / rp_get_params) for a host build of src/lua_data.c +
 * src/lua_json.c as a shared library (test/lua_data_test.py): the "controllerhf.so" that the test loads as the
 * rp_module would, then reaches again with dlopen(RTLD_NOLOAD) as lua/data.lua does. Taken from test/ws_api_mock.c of
 * lock_in+pid_harmonic 3.0.0 (without rp_api_mutex and the signals: the Lua endpoint does not use them). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "../src/main.h"

#define NP 6
static rp_app_params_t P[NP + 1] = {
    { "xmin",          0,   1, 0, -1e9, 1e9 },
    { "xmax",          131, 1, 0, -1e9, 1e9 },
    { "trig_mode",     0,   1, 0, 0,    2   },
    { "lock_pidA_kp",  0,   1, 0, -8192, 8191 },
    { "lock_aux_A",    0,   1, 0, -8192, 8191 },
    { "lock_X",        0.1f, 0, 1, -1e9, 1e9 },
    { NULL, 0, -1, -1, 0, 0 }
};
static int set_calls = 0, last_len = -1, get_calls = 0, init_calls = 0;

/* v2.3.34 (2nd build): the 3 symbols the rp_module needs (test/rp_module_mock.c loads the App as bazaar?start) */
int rp_app_init(void) { init_calls++; return 0; }
int rp_app_exit(void) { return 0; }
const char *rp_app_desc(void) { return "lua_api_mock"; }

int rp_set_params(rp_app_params_t *p, int len)
{
    int i, j;
    set_calls++;
    last_len = len;
    for(i = 0; i < len && p[i].name != NULL; i++)
        for(j = 0; j < NP; j++)
            if(!strcmp(P[j].name, p[i].name) && !P[j].read_only) {
                float v = p[i].value;
                if(v < P[j].min_val) v = P[j].min_val;
                if(v > P[j].max_val) v = P[j].max_val;
                P[j].value = v;
            }
    if(p[len].name != NULL)         /* the list must end with a NULL name, as the rp_module builds it */
        last_len = -2;
    return 0;
}

int rp_get_params(rp_app_params_t **p)
{
    int i;
    rp_app_params_t *c = malloc((NP + 1) * sizeof(*c));
    get_calls++;
    for(i = 0; i < NP; i++) {
        c[i] = P[i];
        c[i].name = strdup(P[i].name);
    }
    c[NP].name = NULL;
    *p = c;
    return NP;
}

/* test helpers */
int mock_set_calls(void) { return set_calls; }
int mock_last_len(void) { return last_len; }
int mock_get_calls(void) { return get_calls; }    /* every rp_lua_data() reads the params once: calls of it */
int mock_init_calls(void) { return init_calls; }
float mock_value(const char *name)
{
    int j;
    for(j = 0; j < NP; j++)
        if(!strcmp(P[j].name, name))
            return P[j].value;
    return -12345;
}
