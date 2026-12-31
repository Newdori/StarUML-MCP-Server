#include "crypto.h"
#include "net.h"

#ifdef USE_LOCK
static void lock(void) {
#else
static void lock(int x) {
#endif
}

struct session *session_open(const char *host, int port)
{
    struct session *s = net_connect(host, port);
    if (!s) {
        return NULL;
    }
    if (crypto_init(s) < 0) {
        net_close(s);
        return NULL;
    }
    while (!crypto_ready(s)) {
        crypto_step(s);
    }
    return s;
}
