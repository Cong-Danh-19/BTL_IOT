#include "global.h"
#include <math.h>

// =====================================================
// LEGACY SENSOR VARIABLES
// =====================================================

// These variables are retained for compatibility.
//
// Actual sensor data must come from the
// validated ESP-NOW Gateway snapshot.
//
// NAN and -1 indicate unavailable local data.

float glob_temperature = NAN;

float glob_humidity = NAN;

float glob_soil_moisture = NAN;

int glob_soil_moisture_raw = -1;

// =====================================================
// WI-FI STATION CONFIGURATION
// =====================================================

// Loaded from LittleFS during system initialization.

String WIFI_SSID = "ACLAB"; // TEMP default

String WIFI_PASS = "ACLAB2023"; // TEMP default

// =====================================================
// CORE IOT CONFIGURATION
// =====================================================

// Local MQTT bridge: N16R8 connects to the Docker Mosquitto broker,
// never directly to CORE IoT. Only the Docker backend holds the token.

String CORE_IOT_TOKEN = "";

String CORE_IOT_SERVER = "10.28.128.168"; // IPv4 of the PC running Docker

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