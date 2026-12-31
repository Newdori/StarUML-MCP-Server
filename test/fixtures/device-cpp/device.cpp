#include "device.h"
bool SerialPort::open() { fd_ = 1; return fd_ > 0; }
int SerialPort::read(char* b, int n) { return n; }
bool Parser::parse(const char* b, int n) { return n > 0; }
Device::Device(Port* p) : port_(p) {}
void Device::fail() { }
bool Device::start() {
  char buf[16];
  if (!port_->open()) { fail(); return false; }
  while (port_->read(buf, 16) > 0) { if (!parser_.parse(buf, 16)) { fail(); break; } }
  return true;
}
void Device::stop() { port_->open(); }
void Device::reset() { fail(); }
int Device::mode() const { return 1; }
void Device::warmUp() { fail(); }
void Device::coolDown() { fail(); }
int main() { SerialPort p; Device d(&p); d.start(); return 0; }
