#ifndef __COREIOT_H__
#define __COREIOT_H__

#include <Arduino.h>
#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>

#include "global.h"

// =====================================================
// CORE IOT MQTT TASK
// =====================================================

void coreiot_task(void *pvParameters);

// =====================================================
// CONNECTION STATUS
// =====================================================

bool coreiot_connected();

// =====================================================
// TELEMETRY UPDATE
// =====================================================

// Request an early telemetry update.
// Safe to call from other FreeRTOS tasks.
void coreiot_mark_dirty();

// =====================================================
// COMMAND RESULT
// =====================================================

// Called by ESP-NOW Gateway when:
// - Command ACK
// - Command NACK
// - Command timeout
// - Config confirmation
// - Command rejected
//
// rpcId is the internal RPC correlation identifier.

void coreiot_on_cmd_result(
    uint32_t commandId,
    const char *source,
    const char *action,
    bool ok,
    const char *reason,
    const char *rpcId
);

// =====================================================
// YOLOUNO EVENT
// =====================================================

void coreiot_on_event(
    const char *event,
    const char *source,
    const char *text,
    uint32_t epoch
);

#endif
