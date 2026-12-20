#ifndef __TASK_WEBSERVER_H__
#define __TASK_WEBSERVER_H__

#include <Arduino.h>
#include <WiFi.h>
#include <AsyncTCP.h>
#include <ESPAsyncWebServer.h>
#include <ArduinoJson.h>
#include "LittleFS.h"

// =====================================================
// WEB SERVER CONFIGURATION
// =====================================================

#define WEB_SERVER_PORT 80

#define WEB_ADMIN_USER "admin"

// IMPORTANT:
// Replace this value with your own password before upload.
// Minimum length: 8 characters.
#define WEB_ADMIN_PASSWORD "12345678"

#define WEB_MAX_REQUEST_SIZE 2048

// =====================================================
// WEB SERVER OBJECTS
// =====================================================

extern AsyncWebServer server;

// Legacy compatibility.
// WebSocket is not registered in the final firmware.
extern AsyncWebSocket ws;

// =====================================================
// SERVER LIFECYCLE
// =====================================================

void Webserver_stop();

void Webserver_reconnect();

// Legacy callback used by ESP-NOW Gateway.
// Intentionally does not broadcast data to WebSocket.
void Webserver_sendata(String data);

// =====================================================
// SECURITY
// =====================================================

bool Webserver_authorize(
    AsyncWebServerRequest *request
);

const char *Webserver_csrf_token();

// =====================================================
// HTTP ROUTE HANDLERS
// =====================================================

void Webserver_handle_home(
    AsyncWebServerRequest *request
);

void Webserver_handle_state(
    AsyncWebServerRequest *request
);

void Webserver_handle_settings(
    AsyncWebServerRequest *request
);

#endif