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


#define SENSOR_LOG_INTERVAL_MS  2000UL

#define SENSOR_TASK_DELAY_MS    10UL

// =====================================================
// I2C CONFIGURATION
// =====================================================

#define SENSOR_I2C_FREQ 100000UL

// =====================================================
// SENSOR SNAPSHOT
// =====================================================

struct SensorSnapshot
{
    float temperature;
    float humidity;


    bool dhtValid;

    uint32_t dhtUpdatedAt;
};

// =====================================================
// PUBLIC API
// =====================================================

void temp_humi_monitor(void *pvParameters);

SensorSnapshot sensor_get_snapshot();

bool sensor_dht_is_valid();


#endif