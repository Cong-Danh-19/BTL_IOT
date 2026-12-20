#ifndef SERVO_DRIVER_H
#define SERVO_DRIVER_H

#include <Arduino.h>
#include <driver/ledc.h>

class ServoDriver
{
public:

    explicit ServoDriver(ledc_channel_t channel);

    void setPeriodHertz(uint32_t frequency);

    int attach(
        int pin,
        int minPulse = 1000,
        int maxPulse = 2000
    );

    bool attached() const;

    void write(int angle);

    void detach();

private:

    ledc_channel_t channel_;

    int pin_ = -1;

    int minPulse_ = 1000;
    int maxPulse_ = 2000;

    uint32_t frequency_ = 50;

    bool ready_ = false;
};

#endif
