CC=$(CROSS_COMPILE)gcc
RM=rm

OBJECTS=main.o fpga.o worker.o calib.o fpga_awg.o generate.o fpga_pid.o pid.o fpga_lock.o lock.o lua_data.o lua_json.o

# v2.2.19: POST <App>/data (lua/data.lua -> rp_lua_data() of lua_data.c, sources common to the lock-in Apps, port of
# lock_in+pid_harmonic 2.3.34). The App id of its answers is the name of the App folder (the one of /bazaar?start= and
# of the location in nginx.conf).
LUA_DATA_APP_ID ?= $(notdir $(abspath $(CURDIR)/..))

CFLAGS+= -Wall -Werror -g -fPIC $(INCLUDE) -DLUA_DATA_APP_ID='"$(LUA_DATA_APP_ID)"'
LDFLAGS=-shared -lm -lpthread

CONTROLLER     = ../controllerhf.so

all: $(CONTROLLER)

$(CONTROLLER): $(OBJECTS)
	$(CC) -o $(CONTROLLER) $(OBJECTS) $(CFLAGS) $(LDFLAGS)
	-$(RM) -f $(OBJECTS)

clean:
	-$(RM) -f $(OBJECTS)
