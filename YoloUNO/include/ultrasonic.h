#ifndef __ULTRASONIC_H__
#define __ULTRASONIC_H__

#include "global.h"

// =====================================================
// DISTANCE CONFIGURATION
// =====================================================

#define US_RELEASE_CM          12

#define US_MIN_CM               2
#define US_MAX_CM             200

// =====================================================
// TIMING
// =====================================================

#define US_SAMPLE_MS           60UL
#define US_TIMEOUT_US       12000UL

// =====================================================
// OBJECT CONFIRMATION
// =====================================================

// One valid near sample triggers detection.

// Two consecutive far samples release detection.

#define US_CONFIRM_SAMPLES      2

// Release stale detection after 600 ms
// without a valid measurement.

#define US_INVALID_RELEASE_MS 600UL

// =====================================================
// PUBLIC API
// =====================================================

void ultrasonic_task(void *pvParameters);

void ultrasonic_clear_alert();

#endif