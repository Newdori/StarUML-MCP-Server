#include "crypto.h"
int crypto_init(struct session *s) { return s ? 0 : -1; }
int crypto_ready(struct session *s) { return 1; }
void crypto_step(struct session *s) { (void)s; }
