#include "global.h"

// Gia tri that nam trong include/mqtt_secrets.h (khong dua len git).
#if __has_include("mqtt_secrets.h")
#include "mqtt_secrets.h"
#endif

#ifndef WIFI_DEFAULT_SSID
#define WIFI_DEFAULT_SSID ""
#endif

#ifndef WIFI_DEFAULT_PASS
#define WIFI_DEFAULT_PASS ""
#endif

#include <math.h>

// =====================================================
// LEGACY SENSOR VARIABLES
// =====================================================

// These variables are retained for compatibility.
//
// Actual sensor data must come from the
// validated ESP-NOW Gateway snapshot.
//
// NAN indicates unavailable local data.

float glob_temperature = NAN;

float glob_humidity = NAN;

// =====================================================
// WI-FI STATION CONFIGURATION
// =====================================================

// Loaded from LittleFS during system initialization.

String WIFI_SSID = WIFI_DEFAULT_SSID; // default (2.4 GHz)

String WIFI_PASS = WIFI_DEFAULT_PASS; // default

// =====================================================
// CORE IOT CONFIGURATION
// =====================================================

// Local MQTT bridge: N16R8 connects to the Docker Mosquitto broker,
// never directly to CORE IoT. Only the Docker backend holds the token.

String CORE_IOT_TOKEN = "";

String CORE_IOT_SERVER = "192.168.1.43"; // IPv4 of the PC running Docker

String CORE_IOT_PORT = "1883";

// =====================================================
// LOCAL ACCESS POINT
// =====================================================

// Keep the configuration defined in platformio.ini.

String ssid = SSID_AP;

String password = PASS_AP;

// =====================================================
// CONNECTION STATE
// =====================================================

bool isWifiConnected = false;

// =====================================================
// FREERTOS SYNCHRONIZATION
// =====================================================

SemaphoreHandle_t xBinarySemaphoreInternet =
    xSemaphoreCreateBinary();