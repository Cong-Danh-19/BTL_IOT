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
// Mo cua tu Web / CoreIoT (co kiem tra PIN): 1 = cho phep, 0 = cam
#define CFG_REMOTE_DOOR      1

#define CFG_AUTO_CLOSE_MIN   2
#define CFG_AUTO_CLOSE_MAX   20
#define CFG_AUTO_CLOSE_DEF   5


#define CFG_PUMP_S_MIN       2
#define CFG_PUMP_S_MAX       15
#define CFG_PUMP_S_DEF       5

#define CFG_FEED_GAP_MIN     10
#define CFG_FEED_GAP_MAX     600
#define CFG_FEED_GAP_DEF     30     // = FEED_AUTO_INTERVAL_MS truoc day


uint32_t cfg_door_close_ms();      // auto_close_s
uint32_t cfg_pump_ms();            // pump_burst_s (Tuoi ngay)
uint32_t cfg_feed_interval_ms();   // feed_min_interval_s (AUTO + nghi toi thieu)

#endif
