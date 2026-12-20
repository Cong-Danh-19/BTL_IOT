#include "servo_driver.h"

// =====================================================
// LEDC CONFIGURATION
// =====================================================

static constexpr ledc_mode_t SERVO_MODE =
    LEDC_LOW_SPEED_MODE;

static constexpr ledc_timer_t SERVO_TIMER =
    LEDC_TIMER_0;

static constexpr ledc_timer_bit_t SERVO_RESOLUTION =
    LEDC_TIMER_14_BIT;

static constexpr uint32_t DUTY_MAX =
    (1UL << 14) - 1;

static bool timerReady = false;

// =====================================================
// CONSTRUCTOR
// =====================================================

ServoDriver::ServoDriver(ledc_channel_t channel)
    : channel_(channel)
{
}

// =====================================================
// SET FREQUENCY
// =====================================================

void ServoDriver::setPeriodHertz(uint32_t frequency)
{
    frequency_ = frequency;
}

// =====================================================
// ATTACH
// =====================================================

int ServoDriver::attach(
    int pin,
    int minPulse,
    int maxPulse
)
{
    if (ready_)
    {
        return channel_;
    }

    if (
        frequency_ != 50 ||
        minPulse <= 0 ||
        maxPulse <= minPulse ||
        maxPulse >= 20000
    )
    {
        Serial.println("[SERVO] Invalid configuration");

        return -1;
    }

    pin_ = pin;

    minPulse_ = minPulse;
    maxPulse_ = maxPulse;

    // =================================================
    // INITIALIZE SHARED TIMER
    // =================================================

    if (!timerReady)
    {
        Serial.println("[SERVO PWM] Timer config START");

        ledc_timer_config_t timerConfig = {};

        timerConfig.speed_mode = SERVO_MODE;
        timerConfig.timer_num = SERVO_TIMER;
        timerConfig.duty_resolution = SERVO_RESOLUTION;
        timerConfig.freq_hz = frequency_;
        timerConfig.clk_cfg = LEDC_AUTO_CLK;

        esp_err_t result =
            ledc_timer_config(&timerConfig);

        if (result != ESP_OK)
        {
            Serial.printf(
                "[SERVO PWM] Timer error: %d\n",
                (int)result
            );

            return -1;
        }

        timerReady = true;

        Serial.println("[SERVO PWM] Timer READY");
    }

    // =================================================
    // INITIAL DUTY: 0 DEGREE
    // =================================================

    uint32_t initialDuty =
        (uint32_t)(
            ((uint64_t)minPulse_ * DUTY_MAX)
            / 20000UL
        );

    // =================================================
    // CONFIGURE CHANNEL
    // =================================================

    Serial.printf(
        "[SERVO PWM] Channel config | GPIO: %d | CH: %d\n",
        pin_,
        (int)channel_
    );

    ledc_channel_config_t channelConfig = {};

    channelConfig.gpio_num = pin_;
    channelConfig.speed_mode = SERVO_MODE;
    channelConfig.channel = channel_;
    channelConfig.intr_type = LEDC_INTR_DISABLE;
    channelConfig.timer_sel = SERVO_TIMER;
    channelConfig.duty = initialDuty;
    channelConfig.hpoint = 0;

    esp_err_t result =
        ledc_channel_config(&channelConfig);

    if (result != ESP_OK)
    {
        Serial.printf(
            "[SERVO PWM] Channel error: %d\n",
            (int)result
        );

        return -1;
    }

    ready_ = true;

    Serial.printf(
        "[SERVO PWM] READY | GPIO: %d | CH: %d\n",
        pin_,
        (int)channel_
    );

    return channel_;
}

// =====================================================
// ATTACHED
// =====================================================

bool ServoDriver::attached() const
{
    return ready_;
}

// =====================================================
// WRITE ANGLE
// =====================================================

void ServoDriver::write(int angle)
{
    if (!ready_)
    {
        return;
    }

    angle = constrain(angle, 0, 180);

    uint32_t pulseWidth =
        minPulse_ +
        (
            (uint32_t)angle *
            (maxPulse_ - minPulse_)
        ) / 180UL;

    uint32_t duty =
        (uint32_t)(
            ((uint64_t)pulseWidth * DUTY_MAX)
            / 20000UL
        );

    esp_err_t result =
        ledc_set_duty(
            SERVO_MODE,
            channel_,
            duty
        );

    if (result != ESP_OK)
    {
        Serial.printf(
            "[SERVO PWM] Set duty error: %d\n",
            (int)result
        );

        return;
    }

    result = ledc_update_duty(
        SERVO_MODE,
        channel_
    );

    if (result != ESP_OK)
    {
        Serial.printf(
            "[SERVO PWM] Update error: %d\n",
            (int)result
        );

        return;
    }

    Serial.printf(
        "[SERVO PWM] GPIO%d | Angle: %d | Pulse: %lu us\n",
        pin_,
        angle,
        (unsigned long)pulseWidth
    );
}

// =====================================================
// DETACH
// =====================================================

void ServoDriver::detach()
{
    if (!ready_)
    {
        return;
    }

    ledc_stop(
        SERVO_MODE,
        channel_,
        0
    );

    ready_ = false;

    Serial.printf(
        "[SERVO PWM] GPIO%d STOPPED\n",
        pin_
    );
}
