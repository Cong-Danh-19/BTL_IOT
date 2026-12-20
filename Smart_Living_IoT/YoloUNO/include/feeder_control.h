#ifndef __FEEDER_CONTROL_H__
#define __FEEDER_CONTROL_H__

#include "global.h"

// ===== DEMO CONFIGURATION =====

#define FEED_AUTO_INTERVAL_MS 30000UL
// Nghi toi thieu truoc khi cho an tay o che do AUTO
#define FEED_MANUAL_GAP_MS    10000UL
#define FEED_DURATION_MS       3000UL

#define FEED_REST_ANGLE  0
#define FEED_WORK_ANGLE 90

#define FEED_SERVO_FREQ    50
#define FEED_SERVO_MIN_US 1000
#define FEED_SERVO_MAX_US 2000

#define FEED_TASK_MS 20UL

// ===== FEEDER SNAPSHOT =====

struct FeederSnapshot
{
    bool ready;
    bool feeding;
    bool hasFed;

    SpSource source;

    uint32_t lastFeedMs;
    uint32_t nextAutoMs;
    uint32_t countdownMs;
};

// ===== PUBLIC API =====

void feeder_control_task(void *pvParameters);

uint8_t feeder_start(
    SpSource src,
    bool fromSchedule
);

uint32_t feeder_next_at();

uint32_t feeder_countdown_ms();

FeederSnapshot feeder_get_snapshot();

#endif
