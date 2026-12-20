#include <Arduino.h>
#include <ArduinoJson.h>
#include <WiFi.h>

#include <atomic>
#include <cstring>

#include "global.h"
#include "task_check_info.h"

// =====================================================
// STORAGE STATE
// =====================================================

static bool filesystemReady = false;

static bool storageInitialized = false;

static SemaphoreHandle_t infoMutex = nullptr;

// =====================================================
// RESTART MANAGEMENT
// =====================================================

static std::atomic<bool> restartPending(false);

static std::atomic<uint32_t> restartAt(0);

static constexpr uint32_t RESTART_DELAY_MS = 2000;

// =====================================================
// CONFIGURATION STRUCTURE
// =====================================================

struct StoredInfo
{
    String ssid;

    String password;

    String token;

    String server;

    String port;
};

// =====================================================
// VALIDATION HELPERS
// =====================================================

static bool isTextValid(
    const String &value,
    size_t maximumLength
)
{
    if (value.length() > maximumLength)
    {
        return false;
    }

    for (
        size_t i = 0;
        i < value.length();
        i++
    )
    {
        uint8_t c =
            (uint8_t)value[i];

        // Reject control characters.
        if (
            c < 32 ||
            c == 127
        )
        {
            return false;
        }
    }

    return true;
}

// =====================================================
// VALIDATE SERVER ADDRESS
// =====================================================

static bool isServerValid(
    const String &host
)
{
    if (
        host.isEmpty() ||
        host.length() > 253
    )
    {
        return false;
    }

    size_t labelLength = 0;

    for (
        size_t i = 0;
        i < host.length();
        i++
    )
    {
        char c = host[i];

        bool letter =
            (c >= 'a' && c <= 'z') ||
            (c >= 'A' && c <= 'Z');

        bool digit =
            c >= '0' && c <= '9';

        if (c == '.')
        {
            if (
                labelLength == 0 ||
                host[i - 1] == '-'
            )
            {
                return false;
            }

            labelLength = 0;

            continue;
        }

        if (
            !letter &&
            !digit &&
            c != '-'
        )
        {
            return false;
        }

        if (
            labelLength == 0 &&
            c == '-'
        )
        {
            return false;
        }

        labelLength++;

        if (labelLength > 63)
        {
            return false;
        }
    }

    if (
        labelLength == 0 ||
        host[host.length() - 1] == '-'
    )
    {
        return false;
    }

    return true;
}

// =====================================================
// VALIDATE MQTT PORT
// =====================================================

static bool isPortValid(
    const String &port
)
{
    if (
        port.isEmpty() ||
        port.length() > 5
    )
    {
        return false;
    }

    uint32_t number = 0;

    for (
        size_t i = 0;
        i < port.length();
        i++
    )
    {
        char c = port[i];

        if (c < '0' || c > '9')
        {
            return false;
        }

        number =
            number * 10UL +
            (uint32_t)(c - '0');
    }

    return number >= 1 &&
           number <= 65535;
}

// =====================================================
// VALIDATE ALL SETTINGS
// =====================================================

bool Validate_info(
    const String &wifiSsid,
    const String &wifiPass,
    const String &coreToken,
    const String &coreServer,
    const String &corePort
)
{
    if (!isTextValid(wifiSsid, 32))
    {
        return false;
    }

    if (!isTextValid(wifiPass, 63))
    {
        return false;
    }

    // Non-empty WPA/WPA2 password.
    if (
        !wifiPass.isEmpty() &&
        wifiPass.length() < 8
    )
    {
        return false;
    }

    // No password without an SSID.
    if (
        wifiSsid.isEmpty() &&
        !wifiPass.isEmpty()
    )
    {
        return false;
    }

    if (!isTextValid(coreToken, 256))
    {
        return false;
    }

    if (!isServerValid(coreServer))
    {
        return false;
    }

    if (!isPortValid(corePort))
    {
        return false;
    }

    return true;
}

// =====================================================
// READ CONFIGURATION FROM FILE
// =====================================================

static bool readInfoFile(
    const char *path,
    StoredInfo &result
)
{
    File file = LittleFS.open(
        path,
        "r"
    );

    if (!file)
    {
        return false;
    }

    if (
        file.size() == 0 ||
        file.size() > INFO_MAX_FILE_SIZE
    )
    {
        file.close();

        return false;
    }

    DynamicJsonDocument doc(4096);

    DeserializationError error =
        deserializeJson(
            doc,
            file
        );

    file.close();

    if (error)
    {
        return false;
    }

    if (
        !doc["WIFI_SSID"]
            .is<const char *>() ||

        !doc["WIFI_PASS"]
            .is<const char *>() ||

        !doc["CORE_IOT_TOKEN"]
            .is<const char *>() ||

        !doc["CORE_IOT_SERVER"]
            .is<const char *>() ||

        !doc["CORE_IOT_PORT"]
            .is<const char *>()
    )
    {
        return false;
    }

    result.ssid =
        doc["WIFI_SSID"].as<const char *>();

    result.password =
        doc["WIFI_PASS"].as<const char *>();

    result.token =
        doc["CORE_IOT_TOKEN"].as<const char *>();

    result.server =
        doc["CORE_IOT_SERVER"].as<const char *>();

    result.port =
        doc["CORE_IOT_PORT"].as<const char *>();

    return Validate_info(
        result.ssid,
        result.password,
        result.token,
        result.server,
        result.port
    );
}

// =====================================================
// LOAD CONFIGURATION
// =====================================================

void Load_info_File()
{
    if (!filesystemReady)
    {
        return;
    }

    if (!LittleFS.exists(INFO_FILE_PATH))
    {
        Serial.println(
            "[CONFIG] No saved configuration"
        );

        return;
    }

    StoredInfo config;

    if (
        !readInfoFile(
            INFO_FILE_PATH,
            config
        )
    )
    {
        Serial.println(
            "[CONFIG] Invalid configuration file"
        );

        // Preserve the original file for recovery.
        // Do not format the filesystem.

        return;
    }

    // Only loaded during initialization.
    // Do not mutate these Strings while network tasks run.
    WIFI_SSID =
        config.ssid;

    WIFI_PASS =
        config.password;

    CORE_IOT_TOKEN =
        config.token;

    CORE_IOT_SERVER =
        config.server;

    CORE_IOT_PORT =
        config.port;

    Serial.println(
        "[CONFIG] Configuration loaded"
    );

    Serial.println(
        WIFI_SSID.isEmpty()
            ? "[CONFIG] Wi-Fi not configured"
            : "[CONFIG] Wi-Fi configured"
    );

    Serial.println(
        CORE_IOT_TOKEN.isEmpty()
            ? "[CONFIG] CoreIoT token not configured"
            : "[CONFIG] CoreIoT token configured"
    );

    // Never print passwords or access tokens.
}

// =====================================================
// INITIALIZE CONFIGURATION STORAGE
// =====================================================

bool check_info_File(bool check)
{
    if (
        !check &&
        !storageInitialized
    )
    {
        storageInitialized = true;

        infoMutex =
            xSemaphoreCreateMutex();

        // Do not automatically format on mount failure.
        filesystemReady =
            LittleFS.begin(false);

        if (!filesystemReady)
        {
            Serial.println(
                "[CONFIG] LittleFS mount failed"
            );

            return false;
        }

        Serial.println(
            "[CONFIG] LittleFS mounted"
        );

        Load_info_File();
    }

    return !WIFI_SSID.isEmpty();
}

// =====================================================
// RESTART SCHEDULING
// =====================================================

static void scheduleRestart()
{
    restartAt.store(millis());

    restartPending.store(true);
}

// =====================================================
// SAVE CONFIGURATION
// =====================================================

bool Save_info_File(
    String wifiSsid,
    String wifiPass,
    String coreToken,
    String coreServer,
    String corePort
)
{
    if (
        !filesystemReady ||
        infoMutex == nullptr
    )
    {
        return false;
    }

    if (
        !Validate_info(
            wifiSsid,
            wifiPass,
            coreToken,
            coreServer,
            corePort
        )
    )
    {
        return false;
    }

    if (
        xSemaphoreTake(
            infoMutex,
            pdMS_TO_TICKS(1000)
        ) != pdTRUE
    )
    {
        return false;
    }

    if (restartPending.load())
    {
        xSemaphoreGive(infoMutex);

        return false;
    }

    bool success = false;

    do
    {
        // =============================================
        // Build configuration document
        // =============================================

        DynamicJsonDocument doc(4096);

        doc["WIFI_SSID"] =
            wifiSsid;

        doc["WIFI_PASS"] =
            wifiPass;

        doc["CORE_IOT_TOKEN"] =
            coreToken;

        doc["CORE_IOT_SERVER"] =
            coreServer;

        doc["CORE_IOT_PORT"] =
            corePort;

        if (doc.overflowed())
        {
            break;
        }

        // =============================================
        // Remove obsolete temporary file
        // =============================================

        if (
            LittleFS.exists(INFO_TEMP_PATH) &&
            !LittleFS.remove(INFO_TEMP_PATH)
        )
        {
            break;
        }

        // =============================================
        // Write temporary file
        // =============================================

        File file = LittleFS.open(
            INFO_TEMP_PATH,
            "w"
        );

        if (!file)
        {
            break;
        }

        size_t expectedSize =
            measureJson(doc);

        size_t writtenSize =
            serializeJson(
                doc,
                file
            );

        file.flush();

        file.close();

        if (
            writtenSize == 0 ||
            writtenSize != expectedSize
        )
        {
            break;
        }

        // =============================================
        // Verify saved data
        // =============================================

        StoredInfo verified;

        if (
            !readInfoFile(
                INFO_TEMP_PATH,
                verified
            )
        )
        {
            break;
        }

        if (
            verified.ssid != wifiSsid ||

            verified.password != wifiPass ||

            verified.token != coreToken ||

            verified.server != coreServer ||

            verified.port != corePort
        )
        {
            break;
        }

        // =============================================
        // Commit configuration
        // =============================================

        // Replace the previous file using rename.
        // Never delete the working configuration first.

        if (
            !LittleFS.rename(
                INFO_TEMP_PATH,
                INFO_FILE_PATH
            )
        )
        {
            Serial.println(
                "[CONFIG] Rename failed"
            );

            break;
        }

        success = true;

        scheduleRestart();

    } while (false);

    // =============================================
    // Cleanup failed temporary write
    // =============================================

    if (!success)
    {
        if (LittleFS.exists(INFO_TEMP_PATH))
        {
            LittleFS.remove(INFO_TEMP_PATH);
        }

        Serial.println(
            "[CONFIG] Save failed"
        );
    }
    else
    {
        Serial.println(
            "[CONFIG] Save verified successfully"
        );

        Serial.println(
            "[CONFIG] Restart scheduled"
        );
    }

    xSemaphoreGive(infoMutex);

    return success;
}

// =====================================================
// FACTORY RESET
// =====================================================

// Called by the existing physical BOOT button task.
// It is not exposed as an HTTP route.

void Delete_info_File()
{
    if (
        !filesystemReady ||
        infoMutex == nullptr
    )
    {
        Serial.println(
            "[CONFIG] Reset failed: storage unavailable"
        );

        return;
    }

    if (
        xSemaphoreTake(
            infoMutex,
            pdMS_TO_TICKS(1000)
        ) != pdTRUE
    )
    {
        return;
    }

    if (restartPending.load())
    {
        xSemaphoreGive(infoMutex);

        return;
    }

    // Remove only gateway configuration files.
    // Keep touch calibration and other LittleFS data.

    bool temporaryRemoved =
        !LittleFS.exists(INFO_TEMP_PATH) ||
        LittleFS.remove(INFO_TEMP_PATH);

    bool configurationRemoved = false;

    if (temporaryRemoved)
    {
        configurationRemoved =
            !LittleFS.exists(INFO_FILE_PATH) ||
            LittleFS.remove(INFO_FILE_PATH);
    }

    if (
        temporaryRemoved &&
        configurationRemoved
    )
    {
        Serial.println(
            "[CONFIG] Factory reset successful"
        );

        scheduleRestart();
    }
    else
    {
        Serial.println(
            "[CONFIG] Factory reset failed"
        );
    }

    xSemaphoreGive(infoMutex);
}

// =====================================================
// STORAGE STATUS
// =====================================================

bool Info_filesystem_ready()
{
    return filesystemReady;
}

bool Info_restart_pending()
{
    return restartPending.load();
}

// =====================================================
// PERIODIC SERVICE
// =====================================================

void Info_service()
{
    if (!restartPending.load())
    {
        return;
    }

    uint32_t elapsed =
        millis() - restartAt.load();

    if (elapsed >= RESTART_DELAY_MS)
    {
        Serial.println(
            "[SYSTEM] Restarting N16R8"
        );

        ESP.restart();
    }
}