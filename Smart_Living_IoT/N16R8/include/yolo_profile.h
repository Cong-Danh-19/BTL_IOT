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
// Khoảng giá trị cấu hình từ Web (khớp YoloUNO normalize() và backend)
#define YP_CFG_AUTO_CLOSE_MIN  2
#define YP_CFG_AUTO_CLOSE_MAX  20
#define YP_CFG_PUMP_S_MIN      2
#define YP_CFG_PUMP_S_MAX      15
#define YP_CFG_FEED_GAP_MIN    10
#define YP_CFG_FEED_GAP_MAX    600

// Watering: on demand or by schedule slots.
#define YP_PUMP_MANUAL_S       5

#define YP_PUMP_TASK_MS        20UL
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
#define YP_REMOTE_DOOR         1   // mo cua tu Web / CoreIoT, YoloUNO kiem tra PIN

#endif
