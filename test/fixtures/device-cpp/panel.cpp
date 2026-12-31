#include "panel.h"
Panel::Panel(Device* device, QWidget* parent) : QWidget(parent), device_(device) {
    connect(startButton, &QPushButton::clicked, this, &Panel::onStart);
}
void Panel::onStart() {
    int n = 0;
    do {
        if (device_->start()) break;
        device_->reset();
        n++;
    } while (n < retry_);
    switch (device_->mode()) {
    case 1: device_->warmUp(); break;
    case 2: device_->coolDown(); break;
    default: break;
    }
}
void Panel::on_stopButton_clicked() { device_->stop(); }
