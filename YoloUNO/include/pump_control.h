#ifndef __PUMP_CONTROL_H__
#define __PUMP_CONTROL_H__

#include "global.h"

// ===== PUMP TIMING =====

#define PUMP_AUTO_MS              PUMP_TIME_MS
#define PUMP_ON_DEMAND_MS         5000UL

#define PUMP_TASK_MS                20UL

// ===== SENSOR PROTECTION =====

#define PUMP_SENSOR_MAX_AGE_MS     500UL

// ===== SOIL CONFIRMATION =====

#define PUMP_DRY_SAMPLES             3
#define PUMP_WET_SAMPLES             1

// ===== RELAY PROTECTION =====

#define PUMP_REST_MS            500UL

// ===== PUBLIC API =====

void pump_control_task(void *pvParameters);

uint8_t pump_start(
    SpSource src,
    uint16_t seconds
);

void pump_stop(const char *why);

#endif