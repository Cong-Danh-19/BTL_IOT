#ifndef __TEMP_HUMI_MONITOR_H__
#define __TEMP_HUMI_MONITOR_H__

#include <Arduino.h>
#include "global.h"

#if USE_DHT20
#include "DHT20.h"
#endif

// =====================================================
// SENSOR TIMING
// =====================================================

#define SENSOR_DHT_INTERVAL_MS  2000UL

#define SENSOR_SOIL_INTERVAL_MS 30UL

#define SENSOR_LOG_INTERVAL_MS  2000UL

#define SENSOR_TASK_DELAY_MS    10UL

// =====================================================
// I2C CONFIGURATION
// =====================================================

#define SENSOR_I2C_FREQ 100000UL

// =====================================================
// SOIL CONFIGURATION
// =====================================================

#define SENSOR_SOIL_SAMPLES 5

// Calibration is defined in global.h.

// =====================================================
// SENSOR SNAPSHOT
// =====================================================

struct SensorSnapshot
{
    float temperature;
    float humidity;

    int soilRaw;
    float soilPercent;

    bool dhtValid;
    bool soilValid;

    uint32_t dhtUpdatedAt;
    uint32_t soilUpdatedAt;
};

// =====================================================
// PUBLIC API
// =====================================================

void temp_humi_monitor(void *pvParameters);

SensorSnapshot sensor_get_snapshot();

bool sensor_dht_is_valid();

bool sensor_soil_is_valid();

#endif