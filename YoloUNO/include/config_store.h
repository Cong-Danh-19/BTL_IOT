#ifndef __CONFIG_STORE_H__
#define __CONFIG_STORE_H__

#include "global.h"

// Lưu/khôi phục SpConfig + bộ đếm trong NVS (Preferences) của YoloUNO
void config_load();
void config_save();
void config_reset_default();
void config_set(const SpConfig &cfg);

uint32_t store_get_u32(const char *key, uint32_t def);
void store_put_u32(const char *key, uint32_t value);

// ===== THAM SO CAU HINH DUOC TU WEB (UPDATE_CONFIG) =====
// Khoang gia tri khop voi backend va gateway (yolo_profile.h).
#define CFG_AUTO_CLOSE_MIN   2
#define CFG_AUTO_CLOSE_MAX   20
#define CFG_AUTO_CLOSE_DEF   5

#define CFG_SOIL_THR_MIN     5
#define CFG_SOIL_THR_MAX     90
#define CFG_SOIL_THR_DEF     10     // = PUMP_ON_PERCENT truoc day

#define CFG_PUMP_S_MIN       2
#define CFG_PUMP_S_MAX       15
#define CFG_PUMP_S_DEF       5

#define CFG_FEED_GAP_MIN     10
#define CFG_FEED_GAP_MAX     600
#define CFG_FEED_GAP_DEF     30     // = FEED_AUTO_INTERVAL_MS truoc day

#define CFG_SOIL_HYSTERESIS  10     // am lai khi >= nguong + 10 %

uint32_t cfg_door_close_ms();      // auto_close_s
float    cfg_soil_dry_percent();   // soil_threshold  (< -> dat kho)
float    cfg_soil_wet_percent();   // soil_threshold + 10 (>= -> du am)
uint32_t cfg_pump_ms();            // pump_burst_s (AUTO va Tuoi ngay)
uint32_t cfg_feed_interval_ms();   // feed_min_interval_s (AUTO + nghi toi thieu)

#endif
