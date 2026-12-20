#include "global.h"

#include "task_toogle_boot.h"
#include "task_check_info.h"
#include "task_wifi.h"
#include "task_webserver.h"

#include "coreiot.h"
#include "espnow_gateway.h"
#include "tft_display.h"

// =====================================================
// SYSTEM CONFIGURATION
// =====================================================

static constexpr uint32_t WIFI_SERVICE_MS = 100;

// =====================================================
// SAFE AUDIO OUTPUTS
// =====================================================

static void initSafeAudioOutputs()
{
    const uint8_t audioPins[] =
    {
        AMP_BCLK_PIN,
        AMP_LRC_PIN,
        AMP_DIN_PIN
    };

    for (uint8_t pin : audioPins)
    {
        digitalWrite(pin, LOW);

        pinMode(pin, OUTPUT);
    }

    Serial.println("[INIT] Audio outputs safe");
}

// =====================================================
// SYSTEM TASK INITIALIZATION
// =====================================================

static bool createSystemTasks()
{
    bool ok = true;

    // ESP-NOW gateway
    if (
        xTaskCreate(
            espnow_gateway_task,
            "ESP_NOW_GW",
            8192,
            nullptr,
            4,
            nullptr
        ) != pdPASS
    )
    {
        Serial.println("[TASK] ESP-NOW FAILED");

        ok = false;
    }
    else
    {
        Serial.println("[TASK] ESP-NOW CREATED");
    }

    // TFT display and touch
    if (
        xTaskCreatePinnedToCore(
            tft_display_task,
            "TFT_DISPLAY",
            8192,
            nullptr,
            2,
            nullptr,
            1
        ) != pdPASS
    )
    {
        Serial.println("[TASK] TFT FAILED");

        ok = false;
    }
    else
    {
        Serial.println("[TASK] TFT CREATED");
    }

    // CoreIoT MQTT
    if (
        xTaskCreate(
            coreiot_task,
            "CORE_IOT",
            8192,
            nullptr,
            2,
            nullptr
        ) != pdPASS
    )
    {
        Serial.println("[TASK] CORE IoT FAILED");

        ok = false;
    }
    else
    {
        Serial.println("[TASK] CORE IoT CREATED");
    }

    // Factory reset
    if (
        xTaskCreate(
            Task_Toogle_BOOT,
            "BOOT_RESET",
            3072,
            nullptr,
            1,
            nullptr
        ) != pdPASS
    )
    {
        Serial.println("[TASK] BOOT RESET FAILED");

        ok = false;
    }
    else
    {
        Serial.println("[TASK] BOOT RESET CREATED");
    }

    return ok;
}

// =====================================================
// SETUP
// =====================================================

void setup()
{
    Serial.begin(115200);

    delay(300);

    Serial.println();
    Serial.println("========================================");
    Serial.println(" BTL IoT - ESP32-S3 N16R8");
    Serial.println(" Display & CoreIoT Gateway");
    Serial.println(" Firmware: Cluster 1");
    Serial.println("========================================");

    // Keep inactive MAX98357A signals LOW.
    initSafeAudioOutputs();

    // Check mandatory resources.
    if (
        !xGwMutex ||
        !xBinarySemaphoreInternet
    )
    {
        Serial.println("[SYSTEM] Resource allocation FAILED");

        for (;;)
        {
            vTaskDelay(pdMS_TO_TICKS(1000));
        }
    }

    Serial.printf(
        "[MEMORY] Free heap: %u bytes\n",
        static_cast<unsigned>(ESP.getFreeHeap())
    );

    Serial.printf(
        "[MEMORY] PSRAM: %s\n",
        psramFound() ? "AVAILABLE" : "NOT FOUND"
    );

    Serial.printf(
        "[MEMORY] Free PSRAM: %u bytes\n",
        static_cast<unsigned>(ESP.getFreePsram())
    );

    // Mount LittleFS and load saved credentials.
    check_info_File(false);

    // Start AP + STA radio.
    startAP();

    // Initialize ESP-NOW before waiting for Internet.
    espnow_gateway_begin();

    // Start local WebServer.
    Webserver_reconnect();

    // Start system tasks.
    bool tasksOK = createSystemTasks();

    // Request Wi-Fi connection without blocking.
    Wifi_reconnect();

    Serial.println("========================================");

    Serial.printf(
        "[SYSTEM] Task startup: %s\n",
        tasksOK ? "OK" : "DEGRADED"
    );

    Serial.println("========================================");
}

// =====================================================
// MAIN LOOP
// =====================================================

void loop()
{
    static uint32_t lastWifiService = 0;

    uint32_t now = millis();

    if (
        now - lastWifiService >= WIFI_SERVICE_MS
    )
    {
        lastWifiService = now;

        // Non-blocking Wi-Fi state machine.
        Wifi_reconnect();
    }

    Webserver_reconnect();

    vTaskDelay(pdMS_TO_TICKS(20));
}
