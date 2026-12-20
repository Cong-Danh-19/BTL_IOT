#include "global.h"
#include "task_wifi.h"

#include <esp_wifi.h>
#include <time.h>

// =====================================================
// WIFI CONFIGURATION
// =====================================================

static constexpr uint32_t WIFI_TIMEOUT_MS =
    15000UL;

static constexpr uint32_t WIFI_RETRY_MS =
    120000UL;

// =====================================================
// WIFI STATE MACHINE
// =====================================================

enum WifiState : uint8_t
{
    WIFI_IDLE,

    WIFI_CONNECTING,

    WIFI_ONLINE,

    WIFI_BACKOFF
};

static WifiState wifiState = WIFI_IDLE;

static uint32_t connectStartedAt = 0;

static uint32_t retryStartedAt = 0;

// =====================================================
// START SOFT AP
// =====================================================

void startAP()
{
    WiFi.mode(WIFI_AP_STA);

    WiFi.setSleep(false);

    WiFi.setAutoReconnect(false);

    bool ok = WiFi.softAP(
        SSID_AP,
        PASS_AP
    );

    if (ok)
    {
        Serial.println("[WIFI] SoftAP READY");

        Serial.printf(
            "[WIFI] AP SSID: %s\n",
            SSID_AP
        );

        Serial.printf(
            "[WIFI] AP IP: %s\n",
            WiFi.softAPIP().toString().c_str()
        );

        Serial.printf(
            "[WIFI] AP MAC: %s\n",
            WiFi.softAPmacAddress().c_str()
        );
    }
    else
    {
        Serial.println("[WIFI] SoftAP FAILED");
    }

    wifiState = WIFI_IDLE;
    isWifiConnected = false;
}

// =====================================================
// START STA CONNECTION
// =====================================================

void startSTA()
{
    if (WIFI_SSID.isEmpty())
        return;

    if (wifiState == WIFI_CONNECTING)
        return;

    if (WiFi.getMode() != WIFI_AP_STA)
    {
        WiFi.mode(WIFI_AP_STA);
    }

    WiFi.setSleep(false);

    WiFi.setAutoReconnect(false);

    Serial.printf(
        "[WIFI] Connecting to: %s\n",
        WIFI_SSID.c_str()
    );

    connectStartedAt = millis();

    wifiState = WIFI_CONNECTING;

    isWifiConnected = false;

    if (WIFI_PASS.isEmpty())
    {
        WiFi.begin(
            WIFI_SSID.c_str()
        );
    }
    else
    {
        WiFi.begin(
            WIFI_SSID.c_str(),
            WIFI_PASS.c_str()
        );
    }

    // No delay or blocking connection loop here.
}

// =====================================================
// WIFI CONNECTION ESTABLISHED
// =====================================================

static void onWifiConnected()
{
    wifiState = WIFI_ONLINE;

    isWifiConnected = true;

    Serial.println("[WIFI] STA CONNECTED");

    Serial.printf(
        "[WIFI] Local IP: %s\n",
        WiFi.localIP().toString().c_str()
    );

    Serial.printf(
        "[WIFI] STA MAC: %s\n",
        WiFi.macAddress().c_str()
    );

    Serial.printf(
        "[WIFI] Radio channel: %d\n",
        WiFi.channel()
    );

    // NTP returns asynchronously.
    // Store UTC and apply timezone only for display.
    configTime(
        0,
        0,
        NTP_SERVER,
        "time.google.com"
    );

    if (xBinarySemaphoreInternet)
    {
        xSemaphoreGive(
            xBinarySemaphoreInternet
        );
    }
}

// =====================================================
// WIFI CONNECTION LOST
// =====================================================

static void onWifiDisconnected()
{
    isWifiConnected = false;

    wifiState = WIFI_BACKOFF;

    retryStartedAt = millis();

    Serial.println("[WIFI] STA DISCONNECTED");

    if (xBinarySemaphoreInternet)
    {
        xSemaphoreTake(
            xBinarySemaphoreInternet,
            0
        );
    }

    // Keep AP + STA enabled.
    // Stop the current STA connection attempt.
    WiFi.disconnect(false, false);
}

// =====================================================
// NON-BLOCKING WIFI SERVICE
// =====================================================

bool Wifi_reconnect()
{
    uint32_t now = millis();

    wl_status_t status = WiFi.status();

    // Already connected.
    if (status == WL_CONNECTED)
    {
        if (wifiState != WIFI_ONLINE)
        {
            onWifiConnected();
        }

        return true;
    }

    // Router connection not configured.
    if (WIFI_SSID.isEmpty())
    {
        isWifiConnected = false;

        wifiState = WIFI_IDLE;

        return false;
    }

    // Detect a lost connection.
    if (wifiState == WIFI_ONLINE)
    {
        onWifiDisconnected();

        return false;
    }

    switch (wifiState)
    {
        case WIFI_IDLE:
        {
            startSTA();

            break;
        }

        case WIFI_CONNECTING:
        {
            if (
                now - connectStartedAt >= WIFI_TIMEOUT_MS
            )
            {
                Serial.println(
                    "[WIFI] STA connect timeout"
                );

                onWifiDisconnected();

                Serial.println(
                    "[WIFI] Retry in 120 seconds"
                );
            }

            break;
        }

        case WIFI_BACKOFF:
        {
            if (
                now - retryStartedAt >= WIFI_RETRY_MS
            )
            {
                wifiState = WIFI_IDLE;

                startSTA();
            }

            break;
        }

        default:

            wifiState = WIFI_IDLE;

            break;
    }

    return false;
}
