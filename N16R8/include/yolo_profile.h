#ifndef __YOLO_PROFILE_H__
#define __YOLO_PROFILE_H__

// =====================================================
// YOLOUNO FIRMWARE PROFILE
// Reference: YoloUNO firmware 08/12/2026
// Gateway uses these values for display only.
// =====================================================

// SMART LIVING
#define YP_RGB_LED_COUNT       4
#define YP_RGB_COLOR_COUNT     8

// SMART GARDEN
// Must match YoloUNO include/global.h:
//   SENSOR_SOIL_RAW_WET / SENSOR_SOIL_RAW_DRY
//   PUMP_ON_PERCENT (dry) / PUMP_OFF_PERCENT (wet)
// Cảm biến ĐIỆN TRỞ: khô = 0, ngâm nước = 4095 (càng ướt ADC càng cao)
#define YP_SENSOR_SOIL_RAW_WET 4095
#define YP_SENSOR_SOIL_RAW_DRY 0
#define YP_PUMP_ON_PERCENT     10
#define YP_PUMP_OFF_PERCENT    20

// Khô / ướt xác định theo soil_percent do YoloUNO tính
// (không so ADC thô -> đúng với mọi chiều cảm biến).
// Ngưỡng khô = soil_threshold cấu hình được từ Web (mặc định 10 %),
// ngưỡng ẩm = ngưỡng khô + 10 % (giống YoloUNO pump_control).
//   DRY: percent < thr, WET: percent >= thr + 10, còn lại MID
#define YP_SOIL_HYSTERESIS     10

#include <stdint.h>
uint8_t gateway_soil_threshold();   // espnow_gateway.cpp

#define YP_SOIL_IS_DRY(pct) \
    ((pct) < gateway_soil_threshold())
#define YP_SOIL_IS_WET(pct) \
    ((pct) >= gateway_soil_threshold() + YP_SOIL_HYSTERESIS)

// Khoảng giá trị cấu hình từ Web (khớp YoloUNO normalize() và backend)
#define YP_CFG_AUTO_CLOSE_MIN  2
#define YP_CFG_AUTO_CLOSE_MAX  20
#define YP_CFG_SOIL_THR_MIN    5
#define YP_CFG_SOIL_THR_MAX    90
#define YP_CFG_PUMP_S_MIN      2
#define YP_CFG_PUMP_S_MAX      15
#define YP_CFG_FEED_GAP_MIN    10
#define YP_CFG_FEED_GAP_MAX    600

// AUTO burst = YoloUNO PUMP_AUTO_MS (PUMP_TIME_MS = 3000 ms),
// started only when the soil is confirmed dry.
#define YP_PUMP_AUTO_S         3
#define YP_PUMP_MANUAL_S       5

#define YP_PUMP_AUTO_DRY_CONFIRM 5
#define YP_PUMP_DRY_SAMPLES    3
#define YP_PUMP_WET_SAMPLES    1
#define YP_PUMP_TASK_MS        20UL
#define YP_PUMP_SENSOR_AGE_MS  500UL
#define YP_PUMP_REST_MS        500UL

#define YP_RELAY_ACTIVE_HIGH   1

// SMART AQUARIUM
#define YP_FEED_INTERVAL_S     30
#define YP_FEED_DURATION_S     3

// SMART SECURITY
#define YP_DOOR_AUTO_CLOSE_S   5
#define YP_VISITOR_CM          10

#define YP_KEYPAD_ENABLED      0
#define YP_MAX_WRONG           3
#define YP_REMOTE_DOOR         0

#endif
