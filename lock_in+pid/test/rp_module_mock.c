/* lock_in+pid 2.2.19 (port of lock_in+pid_harmonic 2.3.34): mock of the rp_module of nginx (ngx_http_rp_module) for test/lua_data_test.py: the global
 * rp_module_ctx that lua/data.lua reads (rev 1.1), with the layout of study_refs/rp-2025.2 (OS 2.07, 12 ws_* fields)
 * or, with -DRP_MODULE_LAYOUT_200, of rp-2.00-35 (OS 2.00/2.04, 11 ws_* fields: no ws_get_bin_signals_func).
 * Loaded RTLD_GLOBAL by the test, so dlsym(RTLD_DEFAULT, "rp_module_ctx") finds it as data.lua finds the one of the
 * nginx executable. mod_start() / mod_stop() / mod_list() do what bazaar?start / bazaar?stop / the App list of the
 * main menu do with the controllerhf.so (rp_bazaar_cmd.c, rp_bazaar_app.c: load_module, unload_module,
 * is_controller_ok with a LOCAL rp_bazaar_app_t). */
#include <dlfcn.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

typedef int (*init_f)(void);
typedef void *fp;                                   /* the other function pointers: only the size matters */

typedef struct rp_bazaar_app_s {
    init_f   init_func;
    init_f   exit_func;
    fp       desc_func;
    char    *id;
    fp       set_params_func, get_params_func, get_signals_func;
    uint8_t  ws_api_supported;
    fp       ws_set_params_interval_func, ws_set_signals_interval_func, ws_get_params_interval_func,
             ws_get_signals_interval_func, ws_get_params_func, ws_get_signals_func;
#ifndef RP_MODULE_LAYOUT_200
    fp       ws_get_bin_signals_func;
#endif
    fp       ws_set_signals_func, ws_set_params_func, ws_set_params_demo_func, verify_app_license_func, ws_gzip_func;
    void    *handle;
    char    *file_name;
    int      initialized;
} rp_bazaar_app_t;

typedef struct ngx_http_rp_ctx_s {
    void            *log;
    rp_bazaar_app_t  app;
} ngx_http_rp_module_ctx_t;

ngx_http_rp_module_ctx_t rp_module_ctx;

int mod_ctx_size(void) { return (int)sizeof(rp_module_ctx); }

static int load_module(const char *file, rp_bazaar_app_t *app)
{
    app->handle = dlopen(file, RTLD_LAZY);
    if(!app->handle)
        return -1;
    app->init_func = (init_f)dlsym(app->handle, "rp_app_init");
    if(!app->init_func)
        return -2;
    app->exit_func = (init_f)dlsym(app->handle, "rp_app_exit");
    app->desc_func = dlsym(app->handle, "rp_app_desc");
    app->file_name = strdup(file);
    return 0;
}

static void unload_module(rp_bazaar_app_t *app)
{
    if(app->handle) {
        if(app->initialized && app->exit_func)
            app->exit_func();
        free(app->file_name);
        free(app->id);
        dlclose(app->handle);
        memset(app, 0, sizeof(*app));
    }
}

/* bazaar?start=<id> with the controllerhf.so at file. 0 OK */
int mod_start(const char *file, const char *id)
{
    rp_bazaar_app_t *a = &rp_module_ctx.app;
    unload_module(a);
    a->id = strdup(id);
    if(load_module(file, a) < 0) {
        unload_module(a);                           /* as rp_bazaar_cmd.c: id stays set if dlopen() failed */
        return -1;
    }
    if(a->init_func() < 0) {
        unload_module(a);
        return -2;
    }
    a->initialized = 1;
    return 0;
}

void mod_stop(void) { unload_module(&rp_module_ctx.app); }

/* is_controller_ok(): load and unload with a local struct (the main menu does it for every App) */
int mod_list(const char *file)
{
    rp_bazaar_app_t a;
    int r;
    memset(&a, 0, sizeof(a));
    r = load_module(file, &a);
    unload_module(&a);
    return r;
}
