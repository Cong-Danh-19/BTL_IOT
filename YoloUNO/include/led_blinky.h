#ifndef __LED_BLINKY_H__
#define __LED_BLINKY_H__

#include "global.h"

// ===== LIGHTING TASK =====
void led_blinky(void *pvParameters);

// ===== PUBLIC API =====
void light_set(bool on, SpSource src);
void light_next_color(); // bổ sung so với code gốc 

#endif