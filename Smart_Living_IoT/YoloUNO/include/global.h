#ifndef __GLOBAL_H__
#define __GLOBAL_H__

#include <Arduino.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/semphr.h"
#include "freertos/queue.h"
#include <SmartProto.h>

#ifndef USE_DHT20
#define USE_DHT20 1
#endif

// =====================================================
// SMART LIVING IoT
// YOLOUNO ESP32-S3
// GLOBAL HARDWARE CONFIGURATION
// =====================================================

// ================= RFID RC522 ========================

#define RFID_SS_PIN       5
#define RFID_RST_PIN      3
#define RFID_SCK_PIN      18
#define RFID_MOSI_PIN     21
#define RFID_MISO_PIN     38

// ================= KEYPAD TTP229 =====================

#define KEYPAD_SCL_PIN    4
#define KEYPAD_SDO_PIN    9
#define KEYPAD_KEYS       8

// ================= BUZZER ============================

#define BUZZER_PIN        44
#define BUZZER_ON         HIGH
#define BUZZER_OFF        LOW

// ================= TOUCH MINI ========================

#define TOUCH_PIN         2
#define TOUCH_ACTIVE      HIGH

// ================= BUTTONS ===========================

#define BUTTON_A_PIN      10
#define BUTTON_B_PIN      17

// ================= SMART LIGHTING ====================

#define LED_GPIO                8
#define RGB_LED_PIN             LED_GPIO
#define RGB_LED_COUNT           4
#define GROVE_RGB_BRIGHTNESS    60
#define RGB_COLOR_COUNT         8

// ================= ONBOARD NEOPIXEL ==================

#define NEO_PIN           45
#define LED_COUNT         1

// ================= SMART DOOR ========================

#define SERVO_DOOR_PIN       47

#define DOOR_ANGLE_CLOSED    0
#define DOOR_ANGLE_OPEN      90

#define DOOR_SERVO_FREQ      50
#define DOOR_SERVO_MIN_US    1000
#define DOOR_SERVO_MAX_US    2000

#define DOOR_AUTO_CLOSE_MS   5000UL

// ================= ULTRASONIC ========================

#define US_TRIG_PIN       6
#define US_ECHO_PIN       7
#define US_DETECT_CM      10

// ================= DHT20 =============================

#define I2C_SDA_PIN       11
#define I2C_SCL_PIN       12

// ================= WATER PUMP ========================
// D1 = GPIO43
// Relay Active HIGH

#define PUMP_GPIO          43

#define RELAY_ON           HIGH
#define RELAY_OFF          LOW

// ================= FISH FEEDER =======================

#define SERVO_FEED_PIN     48

#define FEED_ANGLE_CLOSED  0
#define FEED_ANGLE_OPEN    90

// =====================================================
// GLOBAL SENSOR DATA
// =====================================================

extern float glob_temperature;
extern float glob_humidity;


// =====================================================
// GLOBAL SYSTEM STATES
// =====================================================

extern volatile bool glob_light_on;
extern volatile bool glob_pump_enabled;
extern volatile bool glob_door_open;

extern volatile uint32_t glob_door_close_at;

extern volatile bool glob_feeding;
extern volatile bool glob_visitor;
extern volatile bool glob_lockout;

extern volatile int16_t glob_distance_cm;

extern volatile uint32_t glob_last_feed_at;
extern volatile uint32_t glob_last_water_at;

extern volatile uint16_t glob_water_today_s;
extern volatile uint8_t glob_feeds_today;

extern volatile bool glob_gateway_linked;

// =====================================================
// SYSTEM CONFIGURATION
// =====================================================

extern SpConfig glob_cfg;

// =====================================================
// FREERTOS MUTEX
// =====================================================

extern SemaphoreHandle_t xStateMutex;

// =====================================================
// INITIALIZATION API
// =====================================================

bool global_init();

bool door_hardware_init();

bool feeder_hardware_init();

#endif