#pragma once
#include "device.h"
#define DEVICE_API __declspec(dllexport)

class DEVICE_API Panel : public QWidget {
    Q_OBJECT
public:
    explicit Panel(Device* device, QWidget* parent = nullptr);
private slots:
    void onStart();
    void on_stopButton_clicked();
private:
    Device* device_;
    std::vector<Parser*> parsers_;
    int retry_ = 3;
};

struct Config { int baud; Parser* parser; };
