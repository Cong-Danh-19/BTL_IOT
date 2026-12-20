#ifndef __PUMP_CONTROL_H__
#define __PUMP_CONTROL_H__

#include "global.h"

#define PUMP_TASK_MS    20UL

// Relay protection: minimum rest between two runs
#define PUMP_REST_MS    500UL

void pump_control_task(void *pvParameters);

// seconds = 0 -> dung pump_duration_sec da cau hinh
uint8_t pump_start(
    SpSource src,
    uint16_t seconds
);

void pump_stop(const char *why);

#endif
