#include "global.h"
#include "espnow_gateway.h"

#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <esp_system.h>
#include <time.h>
#include <strings.h>

#include "task_webserver.h"
#include "coreiot.h"
#include "yolo_profile.h"

// =====================================================
// CONFIGURATION
// =====================================================

static constexpr uint32_t LINK_TIMEOUT_MS = 6000;
static constexpr uint32_t STATE_TIMEOUT_MS = 6000;

static constexpr uint32_t CMD_TIMEOUT_MS = 3000;
// Gói ESP-NOW mất -> gửi lại sau 300 ms (trước 900 ms).
// YoloUNO lọc trùng theo command_id nên gửi lại an toàn.
static constexpr uint32_t CMD_RETRY_MS = 300;

static constexpr uint32_t TIME_SYNC_MS = 60000;
static constexpr uint32_t CONFIG_RETRY_MS = 2000;

static constexpr uint8_t MAX_PENDING = 8;
static constexpr uint8_t MAX_LOG = 20;

// =====================================================
// SHARED STATE
// =====================================================

GwState gw = {};

SemaphoreHandle_t xGwMutex =
    xSemaphoreCreateRecursiveMutex();

#define LOCK() \
    xSemaphoreTakeRecursive(xGwMutex, portMAX_DELAY)

#define UNLOCK() \
    xSemaphoreGiveRecursive(xGwMutex)

static bool radioReady = false;

static uint8_t nodeMac[6] = {};
static bool nodeKnown = false;

static uint32_t txSeq = 0;
static uint32_t nextCmdId = 0;

// =====================================================
// RX QUEUE
// =====================================================

struct RxItem
{
    uint8_t mac[6];
    uint16_t len;
    uint8_t data[250];
};

static QueueHandle_t xRxQueue = nullptr;

// =====================================================
// PENDING COMMANDS
// =====================================================

struct Pending
{
    bool active;
    SpCmd cmd;

    uint32_t sentAt;
    uint32_t lastTx;

    char rpcId[32];
};

static Pending pending[MAX_PENDING] = {};

// =====================================================
// PENDING CONFIGURATION
// =====================================================

static SpConfigMsg cfgMsg = {};

static SpSource cfgSrc = SRC_TFT;

static bool cfgPending = false;

static uint32_t cfgSentAt = 0;
static uint32_t cfgLastTx = 0;

static char cfgRpcId[32] = {};

// =====================================================
// EVENT LOG
// =====================================================

struct LogEntry
{
    uint32_t epoch;
    uint32_t ms;

    char text[72];
};

static LogEntry logBuf[MAX_LOG] = {};

static uint8_t logHead = 0;
static uint8_t logCount = 0;

// =====================================================
// UTILITIES
// =====================================================

static void copyText(
    char *dst,
    size_t capacity,
    const char *src
)
{
    if (!dst || capacity == 0)
        return;

    snprintf(
        dst,
        capacity,
        "%s",
        src ? src : ""
    );
}

static void addLog(const char *text)
{
    LOCK();

    LogEntry &e = logBuf[logHead];

    time_t now = time(nullptr);

    e.epoch = now > 1700000000
        ? static_cast<uint32_t>(now)
        : 0;

    e.ms = millis();

    copyText(
        e.text,
        sizeof(e.text),
        text
    );

    logHead = (logHead + 1) % MAX_LOG;

    if (logCount < MAX_LOG)
        logCount++;

    UNLOCK();

    Serial.printf("[LOG] %s\n", text);
}

static void setToast(
    const char *text,
    uint8_t kind
)
{
    LOCK();

    copyText(
        gw.toast,
        sizeof(gw.toast),
        text
    );

    gw.toastKind = kind;
    gw.toastAt = millis();
    gw.version++;

    UNLOCK();
}

static void publishJson(JsonDocument &doc)
{
    String out;

    serializeJson(doc, out);

    Webserver_sendata(out);
}

String gateway_fmt_time(uint32_t epoch)
{
    if (epoch == 0)
        return "--";

    time_t localTime =
        static_cast<time_t>(epoch) + TZ_OFFSET_S;

    struct tm t;

    gmtime_r(&localTime, &t);

    char buf[24];

    snprintf(
        buf,
        sizeof(buf),
        "%02d:%02d %02d/%02d",
        t.tm_hour,
        t.tm_min,
        t.tm_mday,
        t.tm_mon + 1
    );

    return String(buf);
}

bool gateway_is_ready()
{
    if (!xGwMutex)
        return false;

    LOCK();

    bool ready = radioReady;

    UNLOCK();

    return ready;
}

GwState gateway_get_snapshot()
{
    LOCK();

    GwState snapshot = gw;

    UNLOCK();

    return snapshot;
}

bool gateway_has_fresh_state()
{
    LOCK();

    bool fresh =
        gw.linked &&
        gw.hasState &&
        millis() - gw.lastStateRx <= STATE_TIMEOUT_MS;

    UNLOCK();

    return fresh;
}

// =====================================================
// ESP-NOW RX CALLBACK
// =====================================================

static void pushRx(
    const uint8_t *mac,
    const uint8_t *data,
    int len
)
{
    if (!xRxQueue || !mac || !data)
        return;

    if (
        len < static_cast<int>(sizeof(SpHeader)) ||
        len > 250
    )
    {
        return;
    }

    RxItem item = {};

    memcpy(item.mac, mac, 6);

    item.len = static_cast<uint16_t>(len);

    memcpy(item.data, data, len);

    // Wi-Fi callback must never wait.
    xQueueSend(xRxQueue, &item, 0);
}

#if ESP_ARDUINO_VERSION_MAJOR >= 3

static void onRecv(
    const esp_now_recv_info_t *info,
    const uint8_t *data,
    int len
)
{
    if (info)
        pushRx(info->src_addr, data, len);
}

#else

static void onRecv(
    const uint8_t *mac,
    const uint8_t *data,
    int len
)
{
    pushRx(mac, data, len);
}

#endif

// =====================================================
// PACKET SIZE VALIDATION
// =====================================================

static bool validPacketSize(
    uint8_t type,
    uint16_t len
)
{
    switch (type)
    {
        case SP_HELLO:
            return len == sizeof(SpHello);

        case SP_STATE:
            return len == sizeof(SpState);

        case SP_EVENT:
            return len == sizeof(SpEventMsg);

        case SP_ACK:
            return len == sizeof(SpAck);

        case SP_CONFIG_REP:
            return len == sizeof(SpConfigMsg);

        default:
            return false;
    }
}

// =====================================================
// PEER MANAGEMENT
// Caller must hold xGwMutex.
// =====================================================

static bool addPeerLocked(const uint8_t *mac)
{
    if (esp_now_is_peer_exist(mac))
        return true;

    esp_now_peer_info_t peer = {};

    memcpy(peer.peer_addr, mac, 6);

    // Use current radio channel.
    peer.channel = 0;

    // Gateway communicates through SoftAP interface.
    peer.ifidx = WIFI_IF_AP;

    // SmartProto V1: unencrypted.
    peer.encrypt = false;

    esp_err_t result = esp_now_add_peer(&peer);

    if (
        result != ESP_OK &&
        result != ESP_ERR_ESPNOW_EXIST
    )
    {
        Serial.printf(
            "[NOW] Add peer failed: %s\n",
            esp_err_to_name(result)
        );

        return false;
    }

    return true;
}

// =====================================================
// TRANSMISSION
// Caller must hold xGwMutex.
// =====================================================

static bool sendToNodeLocked(
    void *buffer,
    size_t len
)
{
    if (!radioReady || !nodeKnown || !buffer)
        return false;

    if (
        len < sizeof(SpHeader) ||
        len > 250
    )
    {
        return false;
    }

    if (!addPeerLocked(nodeMac))
        return false;

    SpHeader *h =
        static_cast<SpHeader *>(buffer);

    h->seq = ++txSeq;

    esp_err_t result = esp_now_send(
        nodeMac,
        static_cast<const uint8_t *>(buffer),
        len
    );

    if (result != ESP_OK)
    {
        Serial.printf(
            "[NOW] TX failed: %s\n",
            esp_err_to_name(result)
        );

        return false;
    }

    return true;
}

// =====================================================
// INITIALIZATION
// =====================================================

void espnow_gateway_begin()
{
    if (!xGwMutex)
    {
        Serial.println("[NOW] Mutex allocation failed");
        return;
    }

    LOCK();

    if (radioReady)
    {
        UNLOCK();
        return;
    }

    if (!xRxQueue)
    {
        xRxQueue = xQueueCreate(
            16,
            sizeof(RxItem)
        );
    }

    if (!xRxQueue)
    {
        UNLOCK();

        Serial.println("[NOW] RX queue allocation failed");
        return;
    }

    esp_err_t result = esp_now_init();

    if (result != ESP_OK)
    {
        UNLOCK();

        Serial.printf(
            "[NOW] Init failed: %s\n",
            esp_err_to_name(result)
        );

        return;
    }

    result = esp_now_register_recv_cb(onRecv);

    if (result != ESP_OK)
    {
        esp_now_deinit();

        UNLOCK();

        Serial.printf(
            "[NOW] RX callback failed: %s\n",
            esp_err_to_name(result)
        );

        return;
    }

    nextCmdId = esp_random();

    if (nextCmdId == 0)
        nextCmdId = 1;

    txSeq = 0;
    radioReady = true;

    UNLOCK();

    Serial.printf(
        "[NOW] Gateway READY | MAC: %s | CH: %d\n",
        WiFi.softAPmacAddress().c_str(),
        WiFi.channel()
    );
}

// =====================================================
// COMMAND RESULT
// =====================================================

static void publishResult(
    const SpCmd &cmd,
    bool ok,
    uint8_t reason,
    const char *rpcId
)
{
    char text[64];

    snprintf(
        text,
        sizeof(text),
        "%s %s: %s",
        spActionName(cmd.action),
        ok ? "OK" : "FAIL",
        spReasonText(reason)
    );

    if (ok && cmd.action == ACT_CLEAR_ALERT)
    {
        LOCK();

        gw.lastAlert[0] = '\0';
        gw.version++;

        UNLOCK();
    }

    setToast(text, ok ? 2 : 3);

    char logText[72];

    snprintf(
        logText,
        sizeof(logText),
        "#%lu [%s] %s",
        static_cast<unsigned long>(cmd.command_id),
        spSourceName(cmd.source),
        text
    );

    addLog(logText);

    StaticJsonDocument<384> doc;

    doc["page"] = "cmd_result";

    JsonObject v =
        doc.createNestedObject("value");

    v["command_id"] = cmd.command_id;
    v["source"] = spSourceName(cmd.source);
    v["action"] = spActionName(cmd.action);
    v["result"] = ok ? "success" : "fail";
    v["reason"] = spReasonText(reason);

    publishJson(doc);

    coreiot_on_cmd_result(
        cmd.command_id,
        spSourceName(cmd.source),
        spActionName(cmd.action),
        ok,
        spReasonText(reason),
        rpcId
    );

    coreiot_mark_dirty();
}

static void publishPending(
    uint32_t id,
    SpSource src,
    const char *action
)
{
    char text[64];

    snprintf(
        text,
        sizeof(text),
        "Dang xu ly: %s",
        action
    );

    setToast(text, 1);

    StaticJsonDocument<192> doc;

    doc["page"] = "cmd_pending";

    JsonObject v =
        doc.createNestedObject("value");

    v["command_id"] = id;
    v["source"] = spSourceName(src);
    v["action"] = action;

    publishJson(doc);
}

// =====================================================
// COMMAND VALIDATION
// =====================================================

static uint8_t validateCommand(
    SpSource src,
    SpAction action,
    int32_t arg
)
{
    if (
        src != SRC_TFT &&
        src != SRC_WEB &&
        src != SRC_COREIOT
    )
    {
        return RS_BAD_ARG;
    }

    switch (action)
    {
        case ACT_LIGHT_SET:

            return (arg == 0 || arg == 1)
                ? RS_OK
                : RS_BAD_ARG;

        case ACT_WATER_NOW:

            // 0 = dùng pump_duration_sec đã cấu hình trên YoloUNO
            return (
                arg == 0 ||
                (arg >= YP_CFG_PUMP_S_MIN && arg <= YP_CFG_PUMP_S_MAX)
            )
                ? RS_OK
                : RS_BAD_ARG;

        case ACT_LIGHT_MODE:

            return (
                arg == MODE_MANUAL ||
                arg == MODE_SCHEDULE
            )
                ? RS_OK
                : RS_BAD_ARG;

        case ACT_WATER_MODE:
        case ACT_FEED_MODE:

            return (
                arg == MODE_MANUAL ||
                arg == MODE_AUTO
            )
                ? RS_OK
                : RS_BAD_ARG;

        case ACT_DOOR_OPEN:

            // Remote unlocking remains forbidden.
            return RS_FORBIDDEN;

        case ACT_LIGHT_TOGGLE:
        case ACT_PUMP_STOP:
        case ACT_FEED_NOW:
        case ACT_DOOR_CLOSE:
        case ACT_CLEAR_ALERT:

            return RS_OK;

        default:

            return RS_BAD_ARG;
    }
}

// =====================================================
// COMMAND API
// =====================================================

uint32_t gateway_send_cmd(
    SpSource src,
    SpAction act,
    int32_t arg,
    const char *pin,
    const char *rpcId
)
{
    // Remote door PIN is intentionally not transmitted.
    (void)pin;

    SpCmd cmd = {};

    LOCK();

    if (nextCmdId == 0)
    {
        nextCmdId = esp_random();

        if (nextCmdId == 0)
            nextCmdId = 1;
    }

    cmd.command_id = nextCmdId++;

    spInitHeader(cmd.h, SP_CMD, 0);

    cmd.source = src;
    cmd.action = act;
    cmd.arg = arg;

    uint8_t reason = validateCommand(src, act, arg);

    if (reason != RS_OK)
    {
        UNLOCK();

        publishResult(cmd, false, reason, rpcId);

        return cmd.command_id;
    }

    bool fresh =
        gw.hasState &&
        millis() - gw.lastStateRx <= STATE_TIMEOUT_MS;

    bool safetyCommand =
        act == ACT_PUMP_STOP ||
        act == ACT_DOOR_CLOSE;

    if (
        !radioReady ||
        !gw.linked ||
        millis() - gw.lastRx > LINK_TIMEOUT_MS ||
        (!fresh && !safetyCommand)
    )
    {
        UNLOCK();

        publishResult(
            cmd,
            false,
            RS_NO_LINK,
            rpcId
        );

        return cmd.command_id;
    }

    int slot = -1;

    for (uint8_t i = 0; i < MAX_PENDING; i++)
    {
        if (!pending[i].active)
        {
            slot = i;
            break;
        }
    }

    if (slot < 0)
    {
        UNLOCK();

        publishResult(
            cmd,
            false,
            RS_BUSY,
            rpcId
        );

        return cmd.command_id;
    }

    Pending &p = pending[slot];

    p = {};
    p.cmd = cmd;

    copyText(
        p.rpcId,
        sizeof(p.rpcId),
        rpcId
    );

    publishPending(
        cmd.command_id,
        src,
        spActionName(act)
    );

    p.sentAt = millis();
    p.lastTx = p.sentAt;
    p.active = true;

    // Actual success will be reported only after ACK.
    sendToNodeLocked(
        &p.cmd,
        sizeof(p.cmd)
    );

    UNLOCK();

    return cmd.command_id;
}

// =====================================================
// ACK PROCESSING
// =====================================================

static void handleAck(const SpAck &ack)
{
    if (ack.ok > 1)
        return;

    LOCK();

    for (auto &p : pending)
    {
        if (
            p.active &&
            p.cmd.command_id == ack.command_id &&
            p.cmd.action == ack.action
        )
        {
            Pending completed = p;

            p.active = false;

            UNLOCK();

            bool ok =
                ack.ok == 1 &&
                ack.reason == RS_OK;

            publishResult(
                completed.cmd,
                ok,
                ack.reason,
                completed.rpcId[0]
                    ? completed.rpcId
                    : nullptr
            );

            return;
        }
    }

    UNLOCK();
}

// =====================================================
// CONFIGURATION COMPARISON
// =====================================================

static bool slotSame(
    const SpSlot &a,
    const SpSlot &b
)
{
    return
        a.enabled == b.enabled &&
        a.hour == b.hour &&
        a.minute == b.minute &&
        a.days == b.days;
}

static bool cfgEffectiveSame(
    const SpConfig &a,
    const SpConfig &b
)
{
    return
        a.light_mode == b.light_mode &&
        slotSame(a.light_on, b.light_on) &&
        slotSame(a.light_off, b.light_off) &&
        a.water_mode == b.water_mode &&
        a.feed_mode == b.feed_mode &&
        a.auto_close_s == b.auto_close_s &&
        a.soil_threshold == b.soil_threshold &&
        a.pump_burst_s == b.pump_burst_s &&
        a.feed_min_interval_s == b.feed_min_interval_s;
}

// Ngưỡng đất khô (%) YoloUNO đang dùng; mặc định khi chưa đọc được cấu hình.
uint8_t gateway_soil_threshold()
{
    LOCK();

    uint8_t thr =
        (
            gw.hasCfg &&
            gw.cfg.soil_threshold >= YP_CFG_SOIL_THR_MIN &&
            gw.cfg.soil_threshold <= YP_CFG_SOIL_THR_MAX
        )
            ? gw.cfg.soil_threshold
            : YP_PUMP_ON_PERCENT;

    UNLOCK();

    return thr;
}

// =====================================================
// CONFIGURATION RESULT
// =====================================================

static void publishCfgResult(
    SpSource src,
    bool ok,
    const char *reason,
    const char *rpcId
)
{
    char text[64];

    snprintf(
        text,
        sizeof(text),
        "Config %s: %s",
        ok ? "OK" : "FAIL",
        reason
    );

    setToast(text, ok ? 2 : 3);

    addLog(text);

    StaticJsonDocument<384> doc;

    doc["page"] = "cmd_result";

    JsonObject v =
        doc.createNestedObject("value");

    v["command_id"] = 0;
    v["source"] = spSourceName(src);
    v["action"] = "config";
    v["result"] = ok ? "success" : "fail";
    v["reason"] = reason;

    publishJson(doc);

    coreiot_on_cmd_result(
        0,
        spSourceName(src),
        "config",
        ok,
        reason,
        rpcId
    );

    coreiot_mark_dirty();
}

// =====================================================
// CONFIGURATION API
// =====================================================

bool gateway_send_config(
    const SpConfig &cfg,
    SpSource src,
    const char *rpcId
)
{
    LOCK();

    if (
        !radioReady ||
        !gw.linked ||
        !gw.hasCfg ||
        millis() - gw.lastRx > LINK_TIMEOUT_MS
    )
    {
        UNLOCK();

        publishCfgResult(
            src,
            false,
            "Chua co ket noi/cau hinh",
            rpcId
        );

        return false;
    }

    if (cfgPending)
    {
        UNLOCK();

        publishCfgResult(
            src,
            false,
            spReasonText(RS_BUSY),
            rpcId
        );

        return false;
    }

    cfgMsg = {};

    spInitHeader(
        cfgMsg.h,
        SP_CONFIG,
        0
    );

    // Preserve the YoloUNO configuration.
    // Only update fields supported by the gateway.
    cfgMsg.cfg = gw.cfg;

    cfgMsg.cfg.light_mode = cfg.light_mode;
    cfgMsg.cfg.light_on = cfg.light_on;
    cfgMsg.cfg.light_off = cfg.light_off;

    cfgMsg.cfg.water_mode = cfg.water_mode;
    cfgMsg.cfg.feed_mode = cfg.feed_mode;

    // Tham số cấu hình được từ Web (UPDATE_CONFIG)
    cfgMsg.cfg.auto_close_s = cfg.auto_close_s;
    cfgMsg.cfg.soil_threshold = cfg.soil_threshold;
    cfgMsg.cfg.pump_burst_s = cfg.pump_burst_s;
    cfgMsg.cfg.feed_min_interval_s = cfg.feed_min_interval_s;

    // Never enable remote door unlocking.
    cfgMsg.cfg.allow_remote_door = 0;

    memset(
        cfgMsg.cfg.pin,
        0,
        sizeof(cfgMsg.cfg.pin)
    );

    cfgSrc = src;

    copyText(
        cfgRpcId,
        sizeof(cfgRpcId),
        rpcId
    );

    publishPending(0, src, "config");

    cfgSentAt = millis();
    cfgLastTx = cfgSentAt;
    cfgPending = true;

    sendToNodeLocked(
        &cfgMsg,
        sizeof(cfgMsg)
    );

    UNLOCK();

    return true;
}

void gateway_request_config()
{
    LOCK();

    if (radioReady && gw.linked && !cfgPending)
    {
        SpHeader header = {};

        spInitHeader(
            header,
            SP_CONFIG_REQ,
            0
        );

        sendToNodeLocked(
            &header,
            sizeof(header)
        );
    }

    UNLOCK();
}

// =====================================================
// NTP TIME SYNCHRONIZATION
// =====================================================

static bool sendTime()
{
    time_t now = time(nullptr);

    if (now < 1700000000)
        return false;

    SpTime packet = {};

    spInitHeader(
        packet.h,
        SP_TIME,
        0
    );

    packet.epoch = static_cast<uint32_t>(now);
    packet.tz_offset_s = TZ_OFFSET_S;

    LOCK();

    bool sent =
        gw.linked &&
        sendToNodeLocked(
            &packet,
            sizeof(packet)
        );

    UNLOCK();

    return sent;
}

// =====================================================
// STATE PUBLICATION
// =====================================================

static void broadcastState()
{
    DynamicJsonDocument doc(1536);

    doc["page"] = "state";

    gateway_state_to_json(
        doc.createNestedObject("value")
    );

    publishJson(doc);
}

static void broadcastConfig()
{
    DynamicJsonDocument doc(1536);

    doc["page"] = "device_config";

    gateway_config_to_json(
        doc.createNestedObject("value")
    );

    publishJson(doc);
}

// =====================================================
// EVENT PROCESSING
// =====================================================

static void handleEvent(SpEventMsg event)
{
    event.text[
        sizeof(event.text) - 1
    ] = '\0';

    // Keypad is disabled on current YoloUNO.
    if (
        !YP_KEYPAD_ENABLED &&
        (
            event.event == EV_KEY ||
            event.event == EV_PIN_OK ||
            event.event == EV_PIN_FAIL
        )
    )
    {
        return;
    }

    char text[72];

    snprintf(
        text,
        sizeof(text),
        "[%s] %s",
        spSourceName(event.source),
        event.text
    );

    if (event.event != EV_KEY)
        addLog(text);

    LOCK();

    switch (event.event)
    {
        case EV_VISITOR:
        case EV_LOCKOUT:
        case EV_WATER_ERROR:

            copyText(
                gw.lastAlert,
                sizeof(gw.lastAlert),
                event.text
            );

            break;

        case EV_RFID_OK:
        case EV_RFID_FAIL:
        case EV_PIN_OK:
        case EV_PIN_FAIL:
        {
            String when =
                gateway_fmt_time(event.epoch);

            bool granted =
                event.event == EV_RFID_OK ||
                event.event == EV_PIN_OK;

            snprintf(
                gw.lastAuth,
                sizeof(gw.lastAuth),
                "%s %s (%s)",
                granted ? "OK" : "TU CHOI",
                event.text,
                when.c_str()
            );

            if (!granted)
            {
                copyText(
                    gw.lastAlert,
                    sizeof(gw.lastAlert),
                    event.text
                );
            }

            break;
        }

        default:
            break;
    }

    gw.version++;

    UNLOCK();

    StaticJsonDocument<384> doc;

    doc["page"] = "event";

    JsonObject v =
        doc.createNestedObject("value");

    v["event"] = spEventName(event.event);
    v["source"] = spSourceName(event.source);
    v["value"] = event.value;
    v["text"] = event.text;
    v["event_time"] = event.epoch;

    publishJson(doc);

    if (event.event != EV_KEY)
    {
        coreiot_on_event(
            spEventName(event.event),
            spSourceName(event.source),
            event.text,
            event.epoch
        );
    }

    coreiot_mark_dirty();
}

// =====================================================
// FAIL PENDING COMMANDS
// =====================================================

static void failPending(uint8_t reason)
{
    for (auto &p : pending)
    {
        LOCK();

        if (!p.active)
        {
            UNLOCK();
            continue;
        }

        Pending old = p;

        p.active = false;

        UNLOCK();

        publishResult(
            old.cmd,
            false,
            reason,
            old.rpcId[0] ? old.rpcId : nullptr
        );
    }

    LOCK();

    bool wasPending = cfgPending;

    SpSource source = cfgSrc;

    char rpcId[sizeof(cfgRpcId)];

    copyText(
        rpcId,
        sizeof(rpcId),
        cfgRpcId
    );

    cfgPending = false;
    cfgRpcId[0] = '\0';

    UNLOCK();

    if (wasPending)
    {
        publishCfgResult(
            source,
            false,
            spReasonText(reason),
            rpcId[0] ? rpcId : nullptr
        );
    }
}

// =====================================================
// STATE PROCESSING
// =====================================================

static void handleState(const SpState &state)
{
    LOCK();

    bool rebooted =
        gw.everHadState &&
        state.uptime_s < gw.st.uptime_s;

    if (rebooted)
    {
        gw.hasState = false;
        gw.hasCfg = false;

        UNLOCK();

        failPending(RS_NO_LINK);

        addLog("[NOW] YoloUNO reboot detected");

        LOCK();
    }

    gw.st = state;

    gw.hasState = true;
    gw.everHadState = true;

    gw.lastStateRx = millis();

    // Keep runtime mode synchronized with SP_STATE.
    if (gw.hasCfg)
    {
        gw.cfg.light_mode = state.light_mode;
        gw.cfg.water_mode = state.water_mode;
        gw.cfg.feed_mode = state.feed_mode;
    }

    gw.version++;

    UNLOCK();

    if (rebooted)
    {
        gateway_request_config();
        sendTime();
    }

    broadcastState();

    coreiot_mark_dirty();
}

// =====================================================
// CONFIGURATION REPLY
// =====================================================

static void handleConfigReply(
    const SpConfigMsg &message
)
{
    LOCK();

    gw.cfg = message.cfg;
    gw.hasCfg = true;

    gw.cfg.allow_remote_door = 0;

    memset(
        gw.cfg.pin,
        0,
        sizeof(gw.cfg.pin)
    );

    gw.version++;

    bool confirmed =
        cfgPending &&
        cfgEffectiveSame(
            gw.cfg,
            cfgMsg.cfg
        );

    SpSource source = cfgSrc;

    char rpcId[sizeof(cfgRpcId)] = {};

    if (confirmed)
    {
        copyText(
            rpcId,
            sizeof(rpcId),
            cfgRpcId
        );

        cfgPending = false;
        cfgRpcId[0] = '\0';
    }

    UNLOCK();

    if (confirmed)
    {
        // Confirm applied configuration, not NVS persistence.
        publishCfgResult(
            source,
            true,
            "YoloUNO da ap dung",
            rpcId[0] ? rpcId : nullptr
        );
    }

    broadcastConfig();

    coreiot_mark_dirty();
}

// =====================================================
// PROCESS RX QUEUE
// =====================================================

static void processRx()
{
    if (!xRxQueue)
        return;

    RxItem item;

    for (uint8_t i = 0; i < 12; i++)
    {
        if (
            xQueueReceive(
                xRxQueue,
                &item,
                0
            ) != pdTRUE
        )
        {
            break;
        }

        if (!spValid(item.data, item.len))
            continue;

        SpHeader header;

        memcpy(
            &header,
            item.data,
            sizeof(header)
        );

        if (!validPacketSize(header.type, item.len))
            continue;

        LOCK();

        // Bind to the first YoloUNO discovered.
        // Do not switch to another MAC during this boot.
        if (header.type == SP_HELLO)
        {
            if (!nodeKnown)
            {
                if (!addPeerLocked(item.mac))
                {
                    UNLOCK();
                    continue;
                }

                memcpy(nodeMac, item.mac, 6);

                nodeKnown = true;

                Serial.printf(
                    "[NOW] YoloUNO MAC: "
                    "%02X:%02X:%02X:%02X:%02X:%02X\n",
                    nodeMac[0], nodeMac[1],
                    nodeMac[2], nodeMac[3],
                    nodeMac[4], nodeMac[5]
                );
            }
        }

        if (
            !nodeKnown ||
            memcmp(nodeMac, item.mac, 6) != 0
        )
        {
            UNLOCK();
            continue;
        }

        bool newLink = !gw.linked;

        // Re-establish through HELLO before accepting
        // other packets after a link timeout.
        if (newLink && header.type != SP_HELLO)
        {
            UNLOCK();
            continue;
        }

        if (header.type == SP_HELLO)
        {
            SpHello ack = {};

            spInitHeader(
                ack.h,
                SP_HELLO_ACK,
                0
            );

            uint8_t channel = 0;

            wifi_second_chan_t secondary;

            if (
                esp_wifi_get_channel(
                    &channel,
                    &secondary
                ) != ESP_OK
            )
            {
                UNLOCK();
                continue;
            }

            ack.channel = channel;

            if (
                !sendToNodeLocked(
                    &ack,
                    sizeof(ack)
                )
            )
            {
                UNLOCK();
                continue;
            }
        }

        gw.lastRx = millis();
        gw.linked = true;

        if (newLink)
        {
            // Never publish old state as live data.
            gw.hasState = false;
            gw.hasCfg = false;
            gw.version++;
        }

        UNLOCK();

        if (newLink)
        {
            addLog("[NOW] YoloUNO connected");

            gateway_request_config();

            sendTime();

            broadcastState();

            coreiot_mark_dirty();
        }

        switch (header.type)
        {
            case SP_STATE:
            {
                SpState state;

                memcpy(
                    &state,
                    item.data,
                    sizeof(state)
                );

                handleState(state);

                break;
            }

            case SP_EVENT:
            {
                SpEventMsg event;

                memcpy(
                    &event,
                    item.data,
                    sizeof(event)
                );

                handleEvent(event);

                break;
            }

            case SP_ACK:
            {
                SpAck ack;

                memcpy(
                    &ack,
                    item.data,
                    sizeof(ack)
                );

                handleAck(ack);

                break;
            }

            case SP_CONFIG_REP:
            {
                SpConfigMsg cfg;

                memcpy(
                    &cfg,
                    item.data,
                    sizeof(cfg)
                );

                handleConfigReply(cfg);

                break;
            }

            default:
                break;
        }
    }
}

// =====================================================
// COMMAND TIMEOUT AND RETRY
// =====================================================

static void serviceCommands()
{
    for (auto &p : pending)
    {
        LOCK();

        if (!p.active)
        {
            UNLOCK();
            continue;
        }

        uint32_t now = millis();

        if (
            !gw.linked ||
            now - p.sentAt >= CMD_TIMEOUT_MS
        )
        {
            Pending old = p;

            uint8_t reason =
                gw.linked
                    ? RS_TIMEOUT
                    : RS_NO_LINK;

            p.active = false;

            UNLOCK();

            publishResult(
                old.cmd,
                false,
                reason,
                old.rpcId[0]
                    ? old.rpcId
                    : nullptr
            );

            continue;
        }

        if (now - p.lastTx >= CMD_RETRY_MS)
        {
            p.lastTx = now;

            // Reuse the original command_id.
            sendToNodeLocked(
                &p.cmd,
                sizeof(p.cmd)
            );
        }

        UNLOCK();
    }
}

// =====================================================
// CONFIGURATION TIMEOUT AND RETRY
// =====================================================

static void serviceConfig()
{
    LOCK();

    if (!cfgPending)
    {
        UNLOCK();
        return;
    }

    uint32_t now = millis();

    if (
        !gw.linked ||
        now - cfgSentAt >= CMD_TIMEOUT_MS
    )
    {
        SpSource source = cfgSrc;

        char rpcId[sizeof(cfgRpcId)];

        copyText(
            rpcId,
            sizeof(rpcId),
            cfgRpcId
        );

        cfgPending = false;
        cfgRpcId[0] = '\0';

        UNLOCK();

        publishCfgResult(
            source,
            false,
            "Chua xac nhan cau hinh",
            rpcId[0] ? rpcId : nullptr
        );

        return;
    }

    if (now - cfgLastTx >= CMD_RETRY_MS)
    {
        cfgLastTx = now;

        sendToNodeLocked(
            &cfgMsg,
            sizeof(cfgMsg)
        );
    }

    UNLOCK();
}

// =====================================================
// LINK MONITORING
// =====================================================

static void serviceLink()
{
    bool disconnected = false;
    bool stale = false;

    LOCK();

    uint32_t now = millis();

    if (
        gw.linked &&
        now - gw.lastRx > LINK_TIMEOUT_MS
    )
    {
        gw.linked = false;
        gw.hasState = false;
        gw.hasCfg = false;
        gw.version++;

        disconnected = true;
    }
    else if (
        gw.hasState &&
        now - gw.lastStateRx > STATE_TIMEOUT_MS
    )
    {
        gw.hasState = false;
        gw.version++;

        stale = true;
    }

    UNLOCK();

    if (disconnected)
    {
        failPending(RS_NO_LINK);

        addLog("[NOW] YoloUNO disconnected");

        setToast("Mat ket noi YoloUNO", 3);
    }
    else if (stale)
    {
        addLog("[NOW] State data stale");

        setToast("Du lieu YoloUNO da cu", 3);
    }

    if (disconnected || stale)
    {
        broadcastState();

        coreiot_mark_dirty();
    }
}

// =====================================================
// GATEWAY FREERTOS TASK
// =====================================================

void espnow_gateway_task(void *pvParameters)
{
    (void)pvParameters;

    uint32_t lastTime = 0;
    uint32_t lastConfigReq = 0;

    bool timeSent = false;

    for (;;)
    {
        if (!gateway_is_ready())
        {
            espnow_gateway_begin();

            if (!gateway_is_ready())
            {
                vTaskDelay(pdMS_TO_TICKS(5000));
                continue;
            }
        }

        processRx();

        serviceLink();

        serviceCommands();

        serviceConfig();

        uint32_t now = millis();

        GwState snapshot =
            gateway_get_snapshot();

        if (snapshot.linked)
        {
            if (
                !snapshot.hasCfg &&
                now - lastConfigReq >= CONFIG_RETRY_MS
            )
            {
                lastConfigReq = now;

                gateway_request_config();
            }

            if (
                (!timeSent && now - lastTime >= 1000) ||
                (timeSent && now - lastTime >= TIME_SYNC_MS)
            )
            {
                lastTime = now;

                timeSent = sendTime();
            }
        }
        else
        {
            timeSent = false;
        }

        // Ngủ tối đa 10 ms nhưng thức dậy NGAY khi có gói ESP-NOW mới
        // (trước đây luôn ngủ đủ 10 ms).
        static RxItem peekItem;

        if (
            xQueuePeek(
                xRxQueue,
                &peekItem,
                pdMS_TO_TICKS(10)
            ) == pdTRUE
        )
        {
            // Luôn nhường CPU ít nhất 1 tick cho task khác
            vTaskDelay(1);
        }
    }
}

// =====================================================
// JSON HELPERS
// =====================================================

const char *gateway_mode_name(uint8_t mode)
{
    switch (mode)
    {
        case MODE_MANUAL:
            return "manual";

        case MODE_AUTO:
            return "auto";

        case MODE_SCHEDULE:
            return "schedule";

        default:
            return "unknown";
    }
}

SpMode gateway_mode_from_name(
    const char *name,
    SpMode def
)
{
    if (!name)
        return def;

    if (!strcasecmp(name, "manual"))
        return MODE_MANUAL;

    if (!strcasecmp(name, "auto"))
        return MODE_AUTO;

    if (!strcasecmp(name, "schedule"))
        return MODE_SCHEDULE;

    return def;
}

SpAction gateway_action_from_name(
    const char *name
)
{
    if (!name)
        return ACT_NONE;

    for (
        uint8_t a = ACT_LIGHT_SET;
        a <= ACT_LIGHT_MODE;
        a++
    )
    {
        if (!strcmp(name, spActionName(a)))
            return static_cast<SpAction>(a);
    }

    return ACT_NONE;
}

// =====================================================
// STATE TO JSON
// =====================================================

void gateway_state_to_json(JsonObject v)
{
    GwState snapshot =
        gateway_get_snapshot();

    bool fresh =
        snapshot.linked &&
        snapshot.hasState &&
        millis() - snapshot.lastStateRx <= STATE_TIMEOUT_MS;

    const SpState &s = snapshot.st;

    v["system_status"] =
        fresh ? "online" : "offline";

    v["espnow"] = snapshot.linked;

    v["wifi"] =
        WiFi.status() == WL_CONNECTED;

    v["coreiot"] = coreiot_connected();

    v["has_state"] = fresh;

    v["state_stale"] =
        snapshot.everHadState && !fresh;

    if (snapshot.everHadState)
    {
        v["state_age_ms"] =
            millis() - snapshot.lastStateRx;
    }

    if (fresh)
    {
        // SECURITY
        v["door_state"] =
            s.door_state == DOOR_OPEN
                ? "open"
                : "closed";

        v["door_close_in_s"] =
            s.door_close_in_s;

        v["visitor_alert"] =
            static_cast<bool>(s.visitor_alert);

        v["lockout"] =
            static_cast<bool>(s.lockout);

        bool distanceValid =
            s.distance_cm >= 0;

        v["distance_valid"] = distanceValid;

        if (distanceValid)
            v["distance_cm"] = s.distance_cm;

        // LIGHTING
        v["light_state"] =
            static_cast<bool>(s.light_state);

        v["light_mode"] =
            gateway_mode_name(s.light_mode);

        // GARDEN
        v["pump_state"] =
            static_cast<bool>(s.pump_state);

        v["watering_mode"] =
            gateway_mode_name(s.water_mode);

        bool soilValid =
            s.soil_raw != UINT16_MAX &&
            s.soil_percent <= 100;

        v["soil_valid"] = soilValid;

        if (soilValid)
        {
            v["soil_raw"] = s.soil_raw;
            v["soil_percent"] = s.soil_percent;

            bool dry =
                YP_SOIL_IS_DRY(s.soil_percent);

            bool wet =
                YP_SOIL_IS_WET(s.soil_percent);

            v["soil_dry"] = dry;

            v["soil_zone"] =
                dry ? "dry" :
                wet ? "wet" :
                "mid";
        }

        v["last_water_at"] = s.last_water_at;
        v["water_today_s"] = s.water_today_s;

        // AQUARIUM
        v["feeder_state"] =
            static_cast<bool>(s.feeder_state);

        v["feed_mode"] =
            gateway_mode_name(s.feed_mode);

        v["last_feed_at"] = s.last_feed_at;
        v["next_feed_at"] = s.next_feed_at;
        v["feeds_today"] = s.feeds_today;

        // DHT20
        bool tempValid =
            s.temperature_x10 != INT16_MIN;

        bool humidityValid =
            s.humidity_x10 != INT16_MIN;

        v["dht_valid"] =
            tempValid && humidityValid;

        if (tempValid)
        {
            v["temperature_c"] =
                s.temperature_x10 / 10.0;
        }

        if (humidityValid)
        {
            v["humidity"] =
                s.humidity_x10 / 10.0;
        }

        // CLOCK
        v["node_time_valid"] =
            static_cast<bool>(s.time_valid);

        v["node_epoch"] =
            s.time_valid ? s.epoch : 0;

        v["node_uptime_s"] = s.uptime_s;
    }

    v["last_alert"] = String(snapshot.lastAlert);
    v["last_auth"] = String(snapshot.lastAuth);
}

// =====================================================
// SCHEDULE JSON
// =====================================================

static String slotTime(const SpSlot &s)
{
    char buf[8];

    snprintf(
        buf,
        sizeof(buf),
        "%02u:%02u",
        s.hour,
        s.minute
    );

    return String(buf);
}

static void slotToJson(
    JsonObject obj,
    const SpSlot &slot
)
{
    obj["enabled"] =
        static_cast<bool>(slot.enabled);

    obj["time"] = slotTime(slot);

    obj["days"] = slot.days;
}

static bool slotFromJson(
    JsonObjectConst obj,
    SpSlot &slot
)
{
    if (obj.isNull())
        return true;

    if (obj.containsKey("enabled"))
    {
        if (obj["enabled"].is<bool>())
        {
            slot.enabled =
                obj["enabled"].as<bool>();
        }
        else if (obj["enabled"].is<int>())
        {
            int enabled =
                obj["enabled"].as<int>();

            if (enabled != 0 && enabled != 1)
                return false;

            slot.enabled = enabled;
        }
        else
        {
            return false;
        }
    }

    if (obj.containsKey("days"))
    {
        if (!obj["days"].is<int>())
            return false;

        int days = obj["days"].as<int>();

        if (days < 0 || days > 127)
            return false;

        slot.days = days;
    }

    if (obj.containsKey("time"))
    {
        const char *t = obj["time"];

        if (!t)
            return false;

        int hour;
        int minute;
        char extra;

        if (
            sscanf(
                t,
                "%d:%d%c",
                &hour,
                &minute,
                &extra
            ) != 2
        )
        {
            return false;
        }

        if (
            hour < 0 || hour > 23 ||
            minute < 0 || minute > 59
        )
        {
            return false;
        }

        slot.hour = hour;
        slot.minute = minute;
    }

    return true;
}

// =====================================================
// CONFIGURATION TO JSON
// =====================================================

void gateway_config_to_json(JsonObject v)
{
    GwState snapshot =
        gateway_get_snapshot();

    const SpConfig &cfg = snapshot.cfg;

    v["loaded"] = snapshot.hasCfg;

    if (snapshot.hasCfg)
    {
        v["light_mode"] =
            gateway_mode_name(cfg.light_mode);

        slotToJson(
            v.createNestedObject("light_on"),
            cfg.light_on
        );

        slotToJson(
            v.createNestedObject("light_off"),
            cfg.light_off
        );

        v["watering_mode"] =
            gateway_mode_name(cfg.water_mode);

        v["feed_mode"] =
            gateway_mode_name(cfg.feed_mode);

        // Tham số cấu hình được từ Web
        v["auto_close_seconds"] = cfg.auto_close_s;
        v["soil_threshold"] = cfg.soil_threshold;
        v["pump_duration_sec"] = cfg.pump_burst_s;
        v["feed_cooldown_sec"] = cfg.feed_min_interval_s;
    }

    JsonObject fixed =
        v.createNestedObject("fixed");

    fixed["soil_dry_raw"] = YP_SENSOR_SOIL_RAW_DRY;
    fixed["soil_wet_raw"] = YP_SENSOR_SOIL_RAW_WET;
    fixed["soil_dry_percent"] = gateway_soil_threshold();
    fixed["soil_wet_percent"] = gateway_soil_threshold() + YP_SOIL_HYSTERESIS;

    fixed["pump_auto_s"] = snapshot.hasCfg ? cfg.pump_burst_s : YP_PUMP_AUTO_S;
    fixed["pump_auto_policy"] = "moisture_based";

    fixed["pump_manual_s"] = snapshot.hasCfg ? cfg.pump_burst_s : YP_PUMP_MANUAL_S;

    fixed["feed_interval_s"] = snapshot.hasCfg ? cfg.feed_min_interval_s : YP_FEED_INTERVAL_S;
    fixed["feed_duration_s"] = YP_FEED_DURATION_S;

    fixed["rgb_led_count"] = YP_RGB_LED_COUNT;

    fixed["auto_close_seconds"] =
        snapshot.hasCfg ? cfg.auto_close_s : YP_DOOR_AUTO_CLOSE_S;

    fixed["visitor_cm"] = YP_VISITOR_CM;

    fixed["keypad_enabled"] =
        static_cast<bool>(YP_KEYPAD_ENABLED);

    fixed["max_wrong"] = YP_MAX_WRONG;

    fixed["allow_remote_door"] = false;
}

// =====================================================
// CONFIGURATION FROM JSON
// =====================================================

bool gateway_config_from_json(
    JsonObjectConst v,
    SpConfig &cfg
)
{
    if (v.isNull())
        return false;

    SpConfig updated = cfg;

    if (v.containsKey("light_mode"))
    {
        SpMode mode = gateway_mode_from_name(
            v["light_mode"],
            static_cast<SpMode>(0xFF)
        );

        if (
            mode != MODE_MANUAL &&
            mode != MODE_SCHEDULE
        )
        {
            return false;
        }

        updated.light_mode = mode;
    }

    if (
        v.containsKey("light_on") &&
        !v["light_on"].is<JsonObjectConst>()
    )
    {
        return false;
    }

    if (
        v.containsKey("light_off") &&
        !v["light_off"].is<JsonObjectConst>()
    )
    {
        return false;
    }

    if (
        !slotFromJson(
            v["light_on"],
            updated.light_on
        ) ||
        !slotFromJson(
            v["light_off"],
            updated.light_off
        )
    )
    {
        return false;
    }

    if (v.containsKey("watering_mode"))
    {
        SpMode mode = gateway_mode_from_name(
            v["watering_mode"],
            static_cast<SpMode>(0xFF)
        );

        if (
            mode != MODE_MANUAL &&
            mode != MODE_AUTO
        )
        {
            return false;
        }

        updated.water_mode = mode;
    }

    if (v.containsKey("feed_mode"))
    {
        SpMode mode = gateway_mode_from_name(
            v["feed_mode"],
            static_cast<SpMode>(0xFF)
        );

        if (
            mode != MODE_MANUAL &&
            mode != MODE_AUTO
        )
        {
            return false;
        }

        updated.feed_mode = mode;
    }

    updated.allow_remote_door = 0;

    memset(
        updated.pin,
        0,
        sizeof(updated.pin)
    );

    cfg = updated;

    return true;
}

// =====================================================
// EVENT LOG TO JSON
// =====================================================

void gateway_log_to_json(JsonArray arr)
{
    LOCK();

    for (uint8_t i = 0; i < logCount; i++)
    {
        uint8_t index =
            (logHead + MAX_LOG - 1 - i) % MAX_LOG;

        const LogEntry &entry =
            logBuf[index];

        JsonObject obj =
            arr.createNestedObject();

        obj["t"] =
            entry.epoch
                ? gateway_fmt_time(entry.epoch)
                : String(
                    (millis() - entry.ms) / 1000
                ) + "s truoc";

        obj["text"] = String(entry.text);
    }

    UNLOCK();
}
