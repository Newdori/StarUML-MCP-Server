#pragma once
class Port { public: virtual ~Port() {} virtual bool open() = 0; virtual int read(char* b, int n) = 0; };
class SerialPort : public Port { public: bool open() override; int read(char* b, int n) override; private: int fd_; };
class Parser { public: bool parse(const char* b, int n); };
class Device { public: explicit Device(Port* p); bool start(); void stop(); void reset(); int mode() const; void warmUp(); void coolDown(); private: Port* port_; Parser parser_; void fail(); };
