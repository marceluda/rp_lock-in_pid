-- lockin-transport-common v1 (lua/data.lua, rev 1.1: running App from rp_module_ctx) -- canonical copy: rp_lock-in_pid_h/lock_in+pid_harmonic/lua/data.lua
-- Do not edit the copies in other Apps: edit the canonical one and run rp_lock-in_pid_h/resources/sync_transport.sh.
--
-- POST /<App id>/data (location of the nginx.conf of the App, content_by_lua_file of this file). Same request and answer
-- as POST /data of the rp_module, {"datasets":{"params":{...}}} -> {"app":{"id":...},"datasets":{"params":{...}},
-- "status":"OK"}, but without its fd leak (every POST /data leaves its connection open in the nginx worker until the
-- worker dies, reportes/nginx_close_wait.md): the body is read with ngx.req.read_body() and lua-nginx-module finalizes
-- the request. Used by the page (probeApp() and the params) and by the remote clients (control_finn.py).
--
-- App-generic: the App id is taken from the URI (/<App id>/data; the location is exact, so it is the one of the
-- nginx.conf that includes this file). It calls rp_lua_data() of src/lua_data.c in THAT App's controllerhf.so through
-- LuaJIT FFI, ONLY if this App is the one the rp_module considers running (v1.1, see running_app() below):
--   1. rp_module_ctx (the global of ngx_http_rp_module, exported in .dynsym of the nginx of the board: nginx links
--      with -Wl,-E) says app.id == this App id and app.init_func ~= NULL (the module loaded it), and
--   2. dlopen(apps/<id>/controllerhf.so, RTLD_NOW | RTLD_NOLOAD) gives the resident instance (never a second copy)
--      and its dlsym("rp_app_init") is the SAME address as app.init_func (the module took it from this instance).
-- A controllerhf.so that is only still mapped (the menu dlopen()s every App to list it; C++ ones can never be
-- unloaded, OS 2.07 keeps la_pro, spectrumpro, streaming_manager), or a copy not initialized by rp_app_init(), is
-- never called: it would touch the FPGA with its own, empty state. The nginx worker serves the requests in one
-- thread: the App can not be loaded or unloaded during this call.
-- With another App running (or none) it answers status ERROR and app.id = rp_module_ctx.app.id ('' if none), as
-- POST /data and the probe of the page. If rp_module_ctx can not be found (an nginx without the export) it answers
-- HTTP 404: the page and control_finn.py then use POST /data of the rp_module (with its fd leak, but correct).
--
-- FROZEN FFI CONTRACT (see src/lua_data.c): const char *rp_lua_data(const char *body, int len), typedef name
-- lpjs_rp_lua_data_fn. ffi.cdef declarations live as long as the worker and are shared by every App: the first one
-- wins, a second one raises an error (ignored by pcall). Never change them: a new signature needs new names.
--
-- Errors of this file give a 500 on this request only (it is loaded with content_by_lua_file at the request time).
-- Tested on Red Pitaya OS 2.00-35 (2.04-35 image, nginx 1.19.10 + lua-nginx-module + LuaJIT 2.1).

local ffi = require("ffi")

pcall(ffi.cdef, "void *dlopen(const char *file, int mode);")
pcall(ffi.cdef, "void *dlsym(void *handle, const char *name);")
pcall(ffi.cdef, "int dlclose(void *handle);")
pcall(ffi.cdef, "typedef const char *(*lpjs_rp_lua_data_fn)(const char *body, int len);")
-- v1.1: the first fields of rp_module_ctx (ngx_http_rp_module_ctx_t = { ngx_log_t *log; rp_bazaar_app_t app; }, app =
-- { init_func, exit_func, desc_func, char *id, ... }). The same in the rp_bazaar_app.h of 0.95, 2.00-35 and
-- 2025.2 (2.07): the fields after id change between versions and are not read. Frozen name too (first one wins).
pcall(ffi.cdef, "typedef struct { void *log; void *init_func; void *exit_func; void *desc_func; char *id; } lpjs_rp_module_ctx_head_v1;")

local APPS_DIR = "/opt/redpitaya/www/apps/"
local RTLD_NOW, RTLD_NOLOAD = 2, 4             -- glibc (also ARM)

ngx.header["Content-Type"]  = "application/json"
ngx.header["Cache-Control"] = "no-store"

-- App id: /<App id>/data. Only the characters of an App folder name (no "/" nor "..")
local APP_ID = ngx.var.uri:match("^/([^/]+)/data$")
if not APP_ID or not APP_ID:match("^[%w%._%+%-]+$") or APP_ID:find("..", 1, true) then
    ngx.status = 404
    ngx.say('{"status":"ERROR","reason":"bad App id in the URI"}')
    return
end
local SO = APPS_DIR .. APP_ID .. "/controllerhf.so"

local method = ngx.req.get_method()
if method ~= "POST" and method ~= "GET" then
    ngx.status = 405
    ngx.say('{"status":"ERROR","reason":"POST or GET only"}')
    return
end

-- body (GET or empty POST: probe, as POST /data with "params":{})
local body = ""
if method == "POST" then
    ngx.req.read_body()
    body = ngx.req.get_body_data()
    if not body then
        local fname = ngx.req.get_body_file()      -- body bigger than client_body_buffer_size: nginx wrote it to a file
        if fname then
            local fh = io.open(fname, "rb")
            if fh then
                body = fh:read("*a")
                fh:close()
            end
        end
    end
    body = body or ""
end

-- The App the rp_module considers running: its id ('' if none) and its app.init_func, from rp_module_ctx. nil if
-- rp_module_ctx is not exported. Same test as POST /data (rp_data_cmd.c: app.handle ~= NULL): init_func is set right
-- after the dlopen() of bazaar?start and everything is zeroed by the unload (rp_bazaar_app_unload_module()).
local function running_app()
    local p = ffi.C.dlsym(nil, "rp_module_ctx")    -- RTLD_DEFAULT (NULL in glibc): the nginx executable first
    if p == nil then
        return nil
    end
    local ctx = ffi.cast("lpjs_rp_module_ctx_head_v1 *", p)
    if ctx.init_func == nil or ctx.id == nil then
        return "", nil
    end
    local id = ffi.string(ctx.id)
    if not id:match("^[%w%._%+%-]+$") then         -- only an App folder name goes into the JSON
        id = id:gsub("[^%w%._%+%-]", "?")
    end
    return id, ctx.init_func
end

local function not_loaded(other)                    -- as the "app" of POST /data
    ngx.say('{"app":{"id":"' .. other .. '"},"status":"ERROR","reason":"Application not loaded (' .. APP_ID .. ')' ..
            (other ~= "" and ('; loaded: ' .. other) or '') .. '"}')
end

local run_id, run_init = running_app()
if run_id == nil then
    ngx.log(ngx.ERR, APP_ID .. "/data: rp_module_ctx not found in the nginx executable: answering 404 (use POST /data)")
    ngx.status = 404
    ngx.say('{"status":"ERROR","reason":"running App unknown (rp_module_ctx not found): use POST /data"}')
    return
end
if run_id ~= APP_ID then
    not_loaded(run_id)
    return
end

-- running, but apps/<id>/controllerhf.so is not its instance: app.id '' (as no App), so the page restarts the App
local function not_instance()
    ngx.say('{"app":{"id":""},"status":"ERROR","reason":"Application not loaded (' .. APP_ID ..
            '): its controllerhf.so is not the instance loaded by the rp_module, restart the App"}')
end

-- this App is the running one: its instance (the resident file of SO) must be the one the rp_module initialized.
-- Otherwise (the App folder replaced or renamed while it ran) it is never called.
local h = ffi.C.dlopen(SO, RTLD_NOW + RTLD_NOLOAD)
if h == nil then
    not_instance()
    return
end
if ffi.C.dlsym(h, "rp_app_init") ~= run_init then
    ffi.C.dlclose(h)
    not_instance()
    return
end

local ok, out = pcall(function()
    local sym = ffi.C.dlsym(h, "rp_lua_data")
    if sym == nil then
        return '{"app":{"id":"' .. APP_ID .. '"},"status":"ERROR","reason":"rp_lua_data not found in controllerhf.so"}'
    end
    local fn = ffi.cast("lpjs_rp_lua_data_fn", sym)
    local r = fn(body, #body)
    if r == nil then
        return '{"app":{"id":"' .. APP_ID .. '"},"status":"ERROR","reason":"no answer"}'
    end
    return ffi.string(r)
end)
ffi.C.dlclose(h)                                    -- the reference of dlopen() above (the rp_module keeps its own)

if not ok then
    ngx.log(ngx.ERR, APP_ID .. "/data: ", tostring(out))
    ngx.status = 500
    ngx.say('{"app":{"id":"' .. APP_ID .. '"},"status":"ERROR","reason":"lua error"}')
    return
end
ngx.print(out)
