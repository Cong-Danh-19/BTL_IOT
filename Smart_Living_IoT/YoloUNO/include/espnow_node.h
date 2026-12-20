#ifndef __ESPNOW_NODE_H__
#define __ESPNOW_NODE_H__

#include "global.h"

// ===== ESP-NOW SERVICE =====

void espnow_node_task(void *pvParameters);

bool node_is_ready();

bool node_is_linked();

// ===== EVENT API =====

void node_send_event(
    SpEvent ev,
    SpSource src,
    int32_t value,
    const char *text
);

// ===== STATE API =====

void node_send_state();

#endif