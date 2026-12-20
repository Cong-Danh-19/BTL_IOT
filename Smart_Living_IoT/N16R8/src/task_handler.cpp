#include <Arduino.h>
#include <WiFi.h>
#include <ArduinoJson.h>

#include "global.h"
#include "task_handler.h"
#include "task_webserver.h"
#include "task_check_info.h"
#include "espnow_gateway.h"
#include "coreiot.h"

// =====================================================
// HTTP RESPONSE HELPER
// =====================================================

static void sendResponse(
    AsyncWebServerRequest *request,
    int status,
    const char *contentType,
    const String &body
)
{
    AsyncWebServerResponse *response =
        request->beginResponse(
            status,
            contentType,
            body
        );

    response->addHeader(
        "Cache-Control",
        "no-store"
    );

    response->addHeader(
        "X-Content-Type-Options",
        "nosniff"
    );

    response->addHeader(
        "X-Frame-Options",
        "DENY"
    );

    response->addHeader(
        "Referrer-Policy",
        "no-referrer"
    );

    response->addHeader(
        "Content-Security-Policy",
        "default-src 'none'; "
        "style-src 'unsafe-inline'; "
        "form-action 'self'; "
        "frame-ancestors 'none'; "
        "base-uri 'none'"
    );

    request->send(response);
}

// =====================================================
// HTML ESCAPE
// =====================================================

static String htmlEscape(
    const String &value
)
{
    String out;

    out.reserve(value.length() + 16);

    for (
        unsigned int i = 0;
        i < value.length();
        i++
    )
    {
        char c = value[i];

        switch (c)
        {
            case '&':
                out += "&amp;";
                break;

            case '<':
                out += "&lt;";
                break;

            case '>':
                out += "&gt;";
                break;

            case '"':
                out += "&quot;";
                break;

            case '\'':
                out += "&#39;";
                break;

            default:
                out += c;
                break;
        }
    }

    return out;
}

// =====================================================
// JSON STATE
// =====================================================

static String buildStateJson()
{
    DynamicJsonDocument doc(4096);

    JsonObject root =
        doc.to<JsonObject>();

    gateway_state_to_json(root);

    // Do not expose authentication history on the portal.
    root.remove("last_auth");
    root.remove("last_alert");

    root["gateway_wifi_connected"] =
        WiFi.status() == WL_CONNECTED;

    root["gateway_mqtt_connected"] =
        coreiot_connected();

    root["filesystem_ready"] =
        Info_filesystem_ready();

    root["restart_pending"] =
        Info_restart_pending();

    root["gateway_uptime_s"] =
        millis() / 1000UL;

    root["free_heap"] =
        ESP.getFreeHeap();

    root["free_psram"] =
        ESP.getFreePsram();

    String output;

    if (doc.overflowed())
    {
        return
            "{\"error\":\"state_buffer_overflow\"}";
    }

    serializeJson(doc, output);

    return output;
}

// =====================================================
// CREATE HTML HOME PAGE
// =====================================================

static String buildHomePage()
{
    String html;

    html.reserve(9500);

    html += R"HTML(
<!DOCTYPE html>
<html lang="en">
<head>

<meta charset="UTF-8">

<meta name="viewport"
content="width=device-width, initial-scale=1">

<title>Smart Living Gateway</title>

<style>

* {
    box-sizing: border-box;
}

body {
    margin: 0;
    background: #eef2f7;
    color: #202b3c;
    font-family: Arial, sans-serif;
}

main {
    max-width: 760px;
    margin: 24px auto;
    padding: 16px;
}

.card {
    background: white;
    border: 1px solid #dce2ea;
    border-radius: 12px;
    padding: 20px;
    margin-bottom: 16px;
}

h1 {
    font-size: 25px;
    margin-top: 0;
}

h2 {
    font-size: 18px;
    margin-top: 0;
}

label {
    display: block;
    margin-top: 14px;
    margin-bottom: 6px;
    font-size: 14px;
    font-weight: bold;
}

input:not([type="checkbox"]) {
    width: 100%;
    padding: 12px;
    border: 1px solid #b8c3d0;
    border-radius: 6px;
    font-size: 16px;
}

button, .button {
    background: #245aa6;
    color: white;
    display: inline-block;
    padding: 12px 20px;
    border: 0;
    border-radius: 7px;
    text-decoration: none;
    margin-top: 16px;
    cursor: pointer;
}

pre {
    background: #f3f5f8;
    border-radius: 6px;
    padding: 12px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-size: 13px;
}

.note {
    color: #64748b;
    font-size: 13px;
    line-height: 1.6;
}

.warning {
    color: #a15c00;
    font-size: 14px;
}

.checkbox-label {
    font-weight: normal;
}

</style>

</head>

<body>
<main>

<div class="card">

<h1>Smart Living IoT</h1>

<p>N16R8 Gateway - Administration Portal</p>

<p class="note">
Configuration and diagnostics only.
<br>
Device control is handled by CoreIoT.
</p>

</div>

<div class="card">

<h2>Gateway Status</h2>
)HTML";

    // Wi-Fi status
    html += "<p>Wi-Fi: ";

    html +=
        WiFi.status() == WL_CONNECTED
            ? "CONNECTED"
            : "DISCONNECTED";

    html += "</p>";

    // CoreIoT status
    html += "<p>CoreIoT: ";

    html +=
        coreiot_connected()
            ? "CONNECTED"
            : "DISCONNECTED";

    html += "</p>";

    // ESP-NOW transport status
    html += "<p>ESP-NOW: ";

    html +=
        gateway_is_ready()
            ? "CONNECTED"
            : "DISCONNECTED";

    html += "</p>";

    // ESP-NOW state freshness
    html += "<p>YoloUNO data: ";

    html +=
        gateway_has_fresh_state()
            ? "FRESH"
            : "WAITING / STALE";

    html += "</p>";

    // IP addresses
    html += "<p>AP IP: ";

    html +=
        htmlEscape(
            WiFi.softAPIP().toString()
        );

    html += "</p>";

    html += "<p>STA IP: ";

    html +=
        htmlEscape(
            WiFi.localIP().toString()
        );

    html += "</p>";

    // Filesystem state
    html += "<p>LittleFS: ";

    html +=
        Info_filesystem_ready()
            ? "READY"
            : "NOT AVAILABLE";

    html += "</p>";

    html += R"HTML(

<a class="button" href="/">
Refresh Status
</a>

<a class="button" href="/api/state">
View State JSON
</a>

</div>

<div class="card">

<h2>YoloUNO State</h2>

<p class="note">
Values are received from the YoloUNO.
Unavailable data is not simulated.
</p>

<pre>
)HTML";

    html += htmlEscape(
        buildStateJson()
    );

    html += R"HTML(
</pre>

</div>

<div class="card">

<h2>Gateway Configuration</h2>

<form method="POST" action="/settings">

<input type="hidden"
name="csrf" value="
)HTML";

    html += htmlEscape(
        String(Webserver_csrf_token())
    );

    html += R"HTML(">

<label for="ssid">Wi-Fi SSID</label>

<input id="ssid"
name="ssid"
maxlength="32"
value="
)HTML";

    html += htmlEscape(WIFI_SSID);

    html += R"HTML(">

<label for="password">Wi-Fi Password</label>

<input id="password"
name="password"
type="password"
maxlength="63"
autocomplete="new-password">

<p class="note">
Leave blank to keep the previous password
when the SSID is unchanged.
</p>

<label class="checkbox-label">
<input type="checkbox" name="open_wifi" value="1">
Use an open Wi-Fi network / clear password
</label>

<label for="server">CoreIoT Server</label>

<input id="server"
name="server"
maxlength="253"
required
value="
)HTML";

    html += htmlEscape(
        CORE_IOT_SERVER
    );

    html += R"HTML(">

<label for="port">MQTT Port</label>

<input id="port"
name="port"
type="number"
min="1"
max="65535"
required
value="
)HTML";

    html += htmlEscape(
        CORE_IOT_PORT
    );

    html += R"HTML(">

<label for="token">CoreIoT Access Token</label>

<input id="token"
name="token"
type="password"
maxlength="256"
autocomplete="new-password">

<p class="note">
Leave blank to keep the current access token.
</p>

<label class="checkbox-label">
<input type="checkbox" name="clear_token" value="1">
Clear the current access token
</label>
)HTML";

    html += "<p>Access Token: ";

    html += CORE_IOT_TOKEN.isEmpty()
        ? "NOT CONFIGURED"
        : "CONFIGURED";

    html += "</p>";

    html += R"HTML(

<p class="warning">
Saving valid settings will restart
the N16R8 gateway.
</p>

<button type="submit">
Save Configuration
</button>

</form>

</div>

<div class="card">

<h2>System Protection</h2>

<ul class="note">

<li>Remote WebSocket control disabled</li>

<li>Web OTA disabled</li>

<li>Web factory reset disabled</li>

<li>Physical BOOT reset retained</li>

<li>YoloUNO actuator control remains on CoreIoT</li>

</ul>

</div>

</main>
</body>
</html>
)HTML";

    return html;
}

// =====================================================
// GET /
// =====================================================

void Webserver_handle_home(
    AsyncWebServerRequest *request
)
{
    if (!Webserver_authorize(request))
    {
        return;
    }

    sendResponse(
        request,
        200,
        "text/html; charset=utf-8",
        buildHomePage()
    );
}

// =====================================================
// GET /api/state
// =====================================================

void Webserver_handle_state(
    AsyncWebServerRequest *request
)
{
    if (!Webserver_authorize(request))
    {
        return;
    }

    sendResponse(
        request,
        200,
        "application/json",
        buildStateJson()
    );
}

// =====================================================
// FORM HELPERS
// =====================================================

static String formValue(
    AsyncWebServerRequest *request,
    const char *name
)
{
    if (
        !request->hasParam(
            name,
            true
        )
    )
    {
        return "";
    }

    return request
        ->getParam(name, true)
        ->value();
}

static bool checked(
    AsyncWebServerRequest *request,
    const char *name
)
{
    return formValue(
        request,
        name
    ) == "1";
}

// =====================================================
// POST /settings
// =====================================================

void Webserver_handle_settings(
    AsyncWebServerRequest *request
)
{
    if (!Webserver_authorize(request))
    {
        return;
    }

    if (
        request->contentLength() >
        WEB_MAX_REQUEST_SIZE
    )
    {
        sendResponse(
            request,
            413,
            "text/plain",
            "Request too large"
        );

        return;
    }

    // CSRF validation.
    if (
        formValue(request, "csrf") !=
        String(Webserver_csrf_token())
    )
    {
        sendResponse(
            request,
            403,
            "text/plain",
            "Invalid request token"
        );

        return;
    }

    if (Info_restart_pending())
    {
        sendResponse(
            request,
            409,
            "text/plain",
            "Gateway restart pending"
        );

        return;
    }

    if (!Info_filesystem_ready())
    {
        sendResponse(
            request,
            503,
            "text/plain",
            "Configuration storage unavailable"
        );

        return;
    }

    if (
        !request->hasParam("ssid", true) ||
        !request->hasParam("server", true) ||
        !request->hasParam("port", true)
    )
    {
        sendResponse(
            request,
            400,
            "text/plain",
            "Missing required fields"
        );

        return;
    }

    String newSsid =
        formValue(request, "ssid");

    String newPass =
        formValue(request, "password");

    String newToken =
        formValue(request, "token");

    String newServer =
        formValue(request, "server");

    String newPort =
        formValue(request, "port");

    newServer.trim();
    newPort.trim();

    bool openWifi =
        checked(request, "open_wifi");

    bool clearToken =
        checked(request, "clear_token");

    // =================================================
    // Wi-Fi password handling
    // =================================================

    if (newSsid.isEmpty())
    {
        newPass = "";
    }
    else if (openWifi)
    {
        if (!newPass.isEmpty())
        {
            sendResponse(
                request,
                400,
                "text/plain",
                "Conflicting Wi-Fi settings"
            );

            return;
        }

        newPass = "";
    }
    else if (newPass.isEmpty())
    {
        if (newSsid == WIFI_SSID)
        {
            newPass = WIFI_PASS;
        }
        else
        {
            sendResponse(
                request,
                400,
                "text/plain",
                "Enter the new Wi-Fi password "
                "or select open Wi-Fi"
            );

            return;
        }
    }

    // =================================================
    // Access Token handling
    // =================================================

    if (clearToken)
    {
        if (!newToken.isEmpty())
        {
            sendResponse(
                request,
                400,
                "text/plain",
                "Conflicting token settings"
            );

            return;
        }

        newToken = "";
    }
    else if (newToken.isEmpty())
    {
        newToken = CORE_IOT_TOKEN;
    }

    // =================================================
    // Validate configuration
    // =================================================

    if (
        !Validate_info(
            newSsid,
            newPass,
            newToken,
            newServer,
            newPort
        )
    )
    {
        sendResponse(
            request,
            400,
            "text/plain",
            "Invalid configuration values"
        );

        return;
    }

    // =================================================
    // Save configuration
    // =================================================

    bool saved = Save_info_File(
        newSsid,
        newPass,
        newToken,
        newServer,
        newPort
    );

    if (!saved)
    {
        sendResponse(
            request,
            500,
            "text/plain",
            "Failed to save configuration "
            "or another operation is pending"
        );

        return;
    }

    // No fake success before saving.
    sendResponse(
        request,
        200,
        "text/html; charset=utf-8",
        R"HTML(
<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta name="viewport"
content="width=device-width, initial-scale=1">
<title>Configuration Saved</title>
</head>

<body style="
font-family:Arial;
max-width:600px;
margin:40px auto;
padding:20px">

<h2>Configuration saved successfully</h2>

<p>The N16R8 gateway will restart shortly.</p>

<p>Reconnect to the N16R8 Wi-Fi AP,
then open the administration page again.</p>

<p>Wi-Fi and CoreIoT connectivity
must be verified after restarting.</p>

<a href="/">Return to administration portal</a>

</body>
</html>
)HTML"
    );
}

// =====================================================
// LEGACY WEBSOCKET HANDLER
// =====================================================

// Keep the symbol for compatibility with previous files.
// WebSocket control is intentionally disabled.

void handleWebSocketMessage(String message)
{
    (void)message;
}