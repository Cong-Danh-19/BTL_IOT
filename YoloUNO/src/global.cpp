#include "global.h"

// =====================================================
// SENSOR DATA
// =====================================================

float glob_temperature = NAN;
float glob_humidity = NAN;

float glob_soil_moisture = 0.0f;

int glob_soil_moisture_raw = 0;

// =====================================================
// SYSTEM STATES
// =====================================================

volatile bool glob_light_on = false;
volatile bool glob_pump_enabled = false;
volatile bool glob_door_open = false;

volatile uint32_t glob_door_close_at = 0;

volatile bool glob_feeding = false;
volatile bool glob_visitor = false;
volatile bool glob_lockout = false;

volatile int16_t glob_distance_cm = -1;

volatile uint32_t glob_last_feed_at = 0;
volatile uint32_t glob_last_water_at = 0;

volatile uint16_t glob_water_today_s = 0;
volatile uint8_t glob_feeds_today = 0;

volatile bool glob_gateway_linked = false;

// =====================================================
// SYSTEM CONFIGURATION
// =====================================================

SpConfig glob_cfg = {};

// =====================================================
// FREERTOS RECURSIVE MUTEX
// =====================================================

SemaphoreHandle_t xStateMutex = nullptr;

// =====================================================
// GLOBAL INITIALIZATION
// =====================================================

bool global_init()
{
    if (xStateMutex != nullptr)
    {
        return true;
    }

    xStateMutex =
        xSemaphoreCreateRecursiveMutex();

    if (xStateMutex == nullptr)
    {
        Serial.println(
            "[GLOBAL] ERROR: Cannot create state mutex"
        );

        return false;
    }

    Serial.println(
        "[GLOBAL] State mutex ready"
    );

    return true;
}
