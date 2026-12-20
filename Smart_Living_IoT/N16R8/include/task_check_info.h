#ifndef __TASK_CHECK_INFO_H__
#define __TASK_CHECK_INFO_H__

#include <Arduino.h>
#include <ArduinoJson.h>
#include <WiFi.h>

#include "LittleFS.h"
#include "global.h"

// =====================================================
// CONFIGURATION STORAGE
// =====================================================

#define INFO_FILE_PATH "/info.dat"
#define INFO_TEMP_PATH "/info.tmp"

#define INFO_MAX_FILE_SIZE 4096

// =====================================================
// INITIALIZATION
// =====================================================

bool check_info_File(bool check);

void Load_info_File();

// =====================================================
// CONFIGURATION VALIDATION
// =====================================================

bool Validate_info(
    const String &wifiSsid,
    const String &wifiPass,
    const String &coreToken,
    const String &coreServer,
    const String &corePort
);

// =====================================================
// CONFIGURATION SAVE
// =====================================================

// Returns true only after successful validated file save.
bool Save_info_File(
    String wifiSsid,
    String wifiPass,
    String coreToken,
    String coreServer,
    String corePort
);

// =====================================================
// PHYSICAL FACTORY RESET
// =====================================================

// Used by the existing BOOT button task.
void Delete_info_File();

// =====================================================
// STORAGE STATUS
// =====================================================

bool Info_filesystem_ready();

bool Info_restart_pending();

// Called periodically from the main loop through WebServer.
void Info_service();

#endif