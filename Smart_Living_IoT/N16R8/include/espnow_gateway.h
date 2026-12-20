#ifndef __ESPNOW_GATEWAY_H__
#define __ESPNOW_GATEWAY_H__

#include <ArduinoJson.h>
#include "global.h"

// =====================================================
// ESP-NOW GATEWAY STATE
// =====================================================

struct GwState
{
    bool linked;
    uint32_t lastRx;

    bool hasState;
    bool everHadState;
    uint32_t lastStateRx;

    SpState st;

    bool hasCfg;
    SpConfig cfg;

    uint32_t version;

    char lastAlert[64];
    char lastAuth[64];

    char toast[64];
    uint8_t toastKind;
    uint32_t toastAt;
};

extern GwState gw;
extern SemaphoreHandle_t xGwMutex;

// =====================================================
// INITIALIZATION AND TASK
// =====================================================

void espnow_gateway_begin();

void espnow_gateway_task(void *pvParameters);

bool gateway_is_ready();

bool gateway_has_fresh_state();

GwState gateway_get_snapshot();

// =====================================================
// COMMAND API
// =====================================================

uint32_t gateway_send_cmd(
    SpSource src,
    SpAction act,
    int32_t arg,
    const char *pin,
    const char *rpcId
);

// Default argument preserves compatibility
// with the existing TFT and WebServer.
bool gateway_send_config(
    const SpConfig &cfg,
    SpSource src,
    const char *rpcId = nullptr
);

void gateway_request_config();

// =====================================================
// JSON API
// =====================================================

void gateway_state_to_json(JsonObject obj);

void gateway_config_to_json(JsonObject obj);

bool gateway_config_from_json(
    JsonObjectConst obj,
    SpConfig &cfg
);

void gateway_log_to_json(JsonArray arr);

// =====================================================
// HELPER API
// =====================================================

SpAction gateway_action_from_name(const char *name);

SpMode gateway_mode_from_name(
    const char *name,
    SpMode def
);

const char *gateway_mode_name(uint8_t mode);

String gateway_fmt_time(uint32_t epoch);

#endif
