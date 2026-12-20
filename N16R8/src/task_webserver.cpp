#include <Arduino.h>
#include <WiFi.h>
#include <esp_system.h>
#include <cstring>

#include "global.h"
#include "task_webserver.h"
#include "task_check_info.h"

// =====================================================
// HTTP SERVER
// =====================================================

AsyncWebServer server(WEB_SERVER_PORT);

// Legacy compatibility only.
// Do not register this endpoint with the server.
AsyncWebSocket ws("/ws");

// =====================================================
// SERVER STATE
// =====================================================

static bool webserver_isrunning = false;

static bool routesRegistered = false;

// Random 128-bit CSRF token encoded as hexadecimal.
static char csrfToken[33] = {0};

// =====================================================
// ADMIN PASSWORD VALIDATION
// =====================================================

static bool adminPasswordConfigured()
{
    if (
        strcmp(
            WEB_ADMIN_PASSWORD,
            "CHANGE_ME_BEFORE_UPLOAD"
        ) == 0
    )
    {
        return false;
    }

    size_t length =
        strlen(WEB_ADMIN_PASSWORD);

    return length >= 8 &&
           length <= 128;
}

// =====================================================
// CSRF GENERATION
// =====================================================

static void generateCsrfToken()
{
    snprintf(
        csrfToken,
        sizeof(csrfToken),
        "%08lx%08lx%08lx%08lx",
        (unsigned long)esp_random(),
        (unsigned long)esp_random(),
        (unsigned long)esp_random(),
        (unsigned long)esp_random()
    );
}

const char *Webserver_csrf_token()
{
    return csrfToken;
}

// =====================================================
// LOCAL AP ACCESS CHECK
// =====================================================

static bool isApRequest(
    AsyncWebServerRequest *request
)
{
    if (
        request == nullptr ||
        request->client() == nullptr
    )
    {
        return false;
    }

    IPAddress apIP =
        WiFi.softAPIP();

    if (apIP == IPAddress(0, 0, 0, 0))
    {
        return false;
    }

    // Request must arrive at the AP-side local address.
    if (
        request->client()->localIP() !=
        apIP
    )
    {
        return false;
    }

    // Reject requests using unrelated Host headers.
    String expectedHost =
        apIP.toString();

    String expectedHostWithPort =
        expectedHost + ":80";

    String requestHost =
        request->host();

    if (
        requestHost != expectedHost &&
        requestHost != expectedHostWithPort
    )
    {
        return false;
    }

    return true;
}

// =====================================================
// AUTHORIZATION
// =====================================================

bool Webserver_authorize(
    AsyncWebServerRequest *request
)
{
    // Reject access from the STA-side network.
    if (!isApRequest(request))
    {
        request->send(
            403,
            "text/plain",
            "Administration is available "
            "through the N16R8 Wi-Fi AP only."
        );

        return false;
    }

    // Fail closed if the admin password was not changed.
    if (!adminPasswordConfigured())
    {
        request->send(
            503,
            "text/plain",
            "Administrator password is not configured."
        );

        return false;
    }

    // HTTP Basic Authentication.
    if (
        !request->authenticate(
            WEB_ADMIN_USER,
            WEB_ADMIN_PASSWORD
        )
    )
    {
        request->requestAuthentication();

        return false;
    }

    return true;
}

// =====================================================
// REGISTER HTTP ROUTES
// =====================================================

static void registerRoutes()
{
    if (routesRegistered)
    {
        return;
    }

    generateCsrfToken();

    // Administration portal.
    server.on(
        "/",
        HTTP_GET,
        Webserver_handle_home
    );

    // Read-only diagnostic API.
    server.on(
        "/api/state",
        HTTP_GET,
        Webserver_handle_state
    );

    // Wi-Fi and CoreIoT configuration.
    server.on(
        "/settings",
        HTTP_POST,
        Webserver_handle_settings
    );

    // Explicitly disable the legacy WebSocket endpoint.
    server.on(
        "/ws",
        HTTP_ANY,
        [](AsyncWebServerRequest *request)
        {
            request->send(
                403,
                "text/plain",
                "WebSocket control is disabled"
            );
        }
    );

    // Explicitly disable OTA from browser.
    server.on(
        "/update",
        HTTP_ANY,
        [](AsyncWebServerRequest *request)
        {
            request->send(
                403,
                "text/plain",
                "Web OTA is disabled"
            );
        }
    );

    // Explicitly disable remote reset.
    server.on(
        "/reset",
        HTTP_ANY,
        [](AsyncWebServerRequest *request)
        {
            request->send(
                403,
                "text/plain",
                "Remote reset is disabled"
            );
        }
    );

    server.on(
        "/reset_factory",
        HTTP_ANY,
        [](AsyncWebServerRequest *request)
        {
            request->send(
                403,
                "text/plain",
                "Use the physical BOOT button"
            );
        }
    );

    // No filesystem directory is exposed.
    // No OTA library is registered.
    // No WebSocket handler is registered.

    server.onNotFound(
        [](AsyncWebServerRequest *request)
        {
            request->send(
                404,
                "text/plain",
                "Not found"
            );
        }
    );

    routesRegistered = true;
}

// =====================================================
// LEGACY BROADCAST FUNCTION
// =====================================================

// ESP-NOW Gateway still calls this function.
// It is retained to avoid changing C1 firmware.

void Webserver_sendata(String data)
{
    (void)data;

    // Intentionally disabled.
    // TFT and CoreIoT retain their existing data paths.
}

// =====================================================
// START WEB SERVER
// =====================================================

static void startWebserver()
{
    if (webserver_isrunning)
    {
        return;
    }

    registerRoutes();

    server.begin();

    webserver_isrunning = true;

    Serial.println(
        "[WEB] Administration portal started"
    );

    Serial.println(
        "[WEB] WebSocket: DISABLED"
    );

    Serial.println(
        "[WEB] Web OTA: DISABLED"
    );

    Serial.println(
        "[WEB] Remote reset: DISABLED"
    );

    if (!adminPasswordConfigured())
    {
        Serial.println(
            "[WEB] Admin password not configured"
        );
    }

    Serial.print("[WEB] AP address: http://");

    Serial.println(
        WiFi.softAPIP()
    );
}

// =====================================================
// STOP WEB SERVER
// =====================================================

void Webserver_stop()
{
    if (!webserver_isrunning)
    {
        return;
    }

    server.end();

    webserver_isrunning = false;

    Serial.println(
        "[WEB] Administration portal stopped"
    );
}

// =====================================================
// WEB SERVER SERVICE
// =====================================================

void Webserver_reconnect()
{
    // Start once.
    if (!webserver_isrunning)
    {
        startWebserver();
    }

    // Handle pending restart outside HTTP callbacks.
    Info_service();
}