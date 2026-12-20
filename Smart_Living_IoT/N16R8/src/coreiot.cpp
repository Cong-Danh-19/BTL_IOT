#include "global.h"
#include "coreiot.h"
#include "espnow_gateway.h"
#include "yolo_profile.h"

#if __has_include("mqtt_secrets.h")
#include "mqtt_secrets.h"
#endif

// Mosquitto (Docker) bật allow_anonymous false + ACL:
// N16R8 phải đăng nhập bằng tài khoản N16R8_MQTT_* trong .env
#ifndef N16R8_MQTT_USERNAME
#define N16R8_MQTT_USERNAME "smartliving_n16r8"
#endif
#ifndef N16R8_MQTT_PASSWORD
#error "Thieu include/mqtt_secrets.h: dinh nghia N16R8_MQTT_PASSWORD khop voi dashboardw_web/.env"
#endif

#include <atomic>
#include <strings.h>
#include <string.h>

// =====================================================
// LOCAL MQTT BRIDGE CONFIGURATION (Cách 1)
// N16R8 <-> Local Mosquitto (Docker) <-> Backend <-> CORE IoT
// =====================================================

// IPv4 máy tính chạy Docker Mosquitto (dùng làm fallback nếu LittleFS vẫn lưu app.coreiot.io)
static constexpr char LOCAL_MQTT_DEFAULT_HOST[] = "192.168.1.43";
static constexpr uint16_t LOCAL_MQTT_DEFAULT_PORT = 1883;

static constexpr uint32_t MQTT_RETRY_MS       = 3000UL;
// State được đẩy lên ngay khi có thay đổi (chỉ chặn dồn dập < 50 ms).
// Trước đây 500 ms -> mỗi thay đổi trễ thêm tới 0.5 s.
static constexpr uint32_t STATE_MIN_MS        = 50UL;
static constexpr uint32_t TELEMETRY_MIN_MS    = 1000UL;
static constexpr uint32_t TELEMETRY_PERIOD_MS = 5000UL;
// Backend coi gateway offline nếu quá HEARTBEAT_TIMEOUT_MS (mặc định 10 s)
// không nhận được status -> gửi status định kỳ làm heartbeat.
static constexpr uint32_t STATUS_PERIOD_MS    = 3000UL;
static constexpr uint32_t CMD_CACHE_MS        = 15000UL;
static constexpr uint16_t MQTT_BUFFER_SIZE    = 2048;

// Topics khớp 100% với BTL_IOT/backend/src/modules/gateway/n16r8.mqtt.js
static const char TOPIC_CMD_SUB[]   = "smartliving/n16r8/command";
static const char TOPIC_TELEMETRY[] = "smartliving/n16r8/telemetry";
static const char TOPIC_STATE[]     = "smartliving/n16r8/state";
static const char TOPIC_ACK[]       = "smartliving/n16r8/ack";
static const char TOPIC_EVENT[]     = "smartliving/n16r8/event";
static const char TOPIC_STATUS[]    = "smartliving/n16r8/status";

// =====================================================
// MQTT CLIENT (chỉ truy cập từ coreiot_task)
// =====================================================

static WiFiClient espClient;
static PubSubClient client(espClient);

static std::atomic<bool> sConnected{false};
static std::atomic<bool> sDirty{true};
static int sLastReportedEspnow = -1; // -1: chưa gửi, 0: false, 1: true
static uint32_t sLastStatusMs = 0;
static uint32_t sLastTelemetryMs = 0;

// =====================================================
// OUTGOING QUEUE (ACK + EVENT)
// =====================================================

struct OutMsg
{
    char topic[48];
    char payload[512];
};

static QueueHandle_t xOutQueue = xQueueCreate(16, sizeof(OutMsg));

// =====================================================
// CORRELATION TABLE: Backend command_id (string) <-> N16R8 rpcToken
// =====================================================

static constexpr uint8_t CMD_SLOTS = 12;

struct CmdSlot
{
    bool used;
    uint32_t createdAt;
    char backendCmdId[64];
    char token[24];
};

static CmdSlot cmdSlots[CMD_SLOTS] = {};
static SemaphoreHandle_t xCmdMutex = xSemaphoreCreateMutex();
static uint32_t cmdSeq = 0;

// =====================================================
// PUBLIC STATUS API (giữ nguyên chữ ký include/coreiot.h)
// =====================================================

bool coreiot_connected()
{
    return sConnected.load();
}

void coreiot_mark_dirty()
{
    sDirty.store(true);
}

// =====================================================
// HELPERS
// =====================================================

static void copyText(char *dst, size_t size, const char *src)
{
    if (!dst || size == 0) return;
    snprintf(dst, size, "%s", src ? src : "");
}

static bool enqueuePublish(const char *topic, JsonDocument &doc)
{
    if (!xOutQueue || !sConnected.load()) return false;
    OutMsg msg = {};
    if (doc.overflowed() || measureJson(doc) >= sizeof(msg.payload))
    {
        Serial.printf("[LOCAL MQTT] Drop oversized msg on %s\n", topic);
        return false;
    }
    copyText(msg.topic, sizeof(msg.topic), topic);
    serializeJson(doc, msg.payload, sizeof(msg.payload));
    return xQueueSend(xOutQueue, &msg, 0) == pdTRUE;
}

static bool publishNow(const char *topic, JsonDocument &doc)
{
    if (!client.connected()) return false;
    if (doc.overflowed() || measureJson(doc) + strlen(topic) + 16 > MQTT_BUFFER_SIZE)
    {
        Serial.printf("[LOCAL MQTT] Buffer overflow on %s\n", topic);
        return false;
    }
    String payload;
    serializeJson(doc, payload);
    return client.publish(topic, payload.c_str());
}

static bool reserveCmdSlot(const char *backendCmdId, char *outToken, size_t outSize)
{
    if (!xCmdMutex || !backendCmdId || !backendCmdId[0]) return false;
    xSemaphoreTake(xCmdMutex, portMAX_DELAY);

    uint32_t now = millis();
    int freeIdx = -1;

    for (uint8_t i = 0; i < CMD_SLOTS; i++)
    {
        if (cmdSlots[i].used && (now - cmdSlots[i].createdAt >= CMD_CACHE_MS))
        {
            cmdSlots[i] = {};
        }
        if (!cmdSlots[i].used && freeIdx < 0)
        {
            freeIdx = i;
        }
    }

    if (freeIdx < 0)
    {
        // Tái sử dụng slot cũ nhất
        uint32_t oldest = 0;
        for (uint8_t i = 0; i < CMD_SLOTS; i++)
        {
            uint32_t age = now - cmdSlots[i].createdAt;
            if (freeIdx < 0 || age > oldest)
            {
                oldest = age;
                freeIdx = i;
            }
        }
    }

    CmdSlot &slot = cmdSlots[freeIdx];
    slot = {};
    slot.used = true;
    slot.createdAt = now;
    copyText(slot.backendCmdId, sizeof(slot.backendCmdId), backendCmdId);

    cmdSeq++;
    snprintf(slot.token, sizeof(slot.token), "MQTT-%06lX", static_cast<unsigned long>(cmdSeq));
    copyText(outToken, outSize, slot.token);

    xSemaphoreGive(xCmdMutex);
    return true;
}

static bool consumeCmdSlot(const char *token, char *outBackendCmdId, size_t outSize)
{
    if (!xCmdMutex || !token || !token[0]) return false;
    xSemaphoreTake(xCmdMutex, portMAX_DELAY);

    bool found = false;
    for (uint8_t i = 0; i < CMD_SLOTS; i++)
    {
        if (cmdSlots[i].used && strcmp(cmdSlots[i].token, token) == 0)
        {
            copyText(outBackendCmdId, outSize, cmdSlots[i].backendCmdId);
            cmdSlots[i] = {};
            found = true;
            break;
        }
    }

    xSemaphoreGive(xCmdMutex);
    return found;
}

static void sendImmediateAck(const char *backendCmdId, bool ok, const char *reason)
{
    if (!backendCmdId || !backendCmdId[0]) return;
    StaticJsonDocument<384> doc;
    doc["command_id"] = backendCmdId;
    doc["result"] = ok ? "ACK" : "NACK";
    doc["reason"] = reason ? reason : "";
    enqueuePublish(TOPIC_ACK, doc);
}

static void fillActualState(JsonObject st)
{
    GwState snap = gateway_get_snapshot();
    if (!snap.linked || !snap.hasState) return;
    const SpState &s = snap.st;
    st["door_state"]    = (s.door_state == DOOR_OPEN) ? "OPEN" : "CLOSED";
    st["light_state"]   = s.light_state ? "ON" : "OFF";
    st["pump_state"]    = s.pump_state ? "ON" : "OFF";
    st["feeder_state"]  = s.feeder_state ? "FEEDING" : "IDLE";
    st["visitor_alert"] = s.visitor_alert ? "DETECTED" : "NONE";
    st["light_mode"]    = (s.light_mode == MODE_SCHEDULE) ? "SCHEDULE" : "MANUAL";
    st["feeder_mode"]   = (s.feed_mode == MODE_MANUAL) ? "MANUAL" : "AUTO";
}

// =====================================================
// COMMAND RESULT FROM ESP-NOW -> smartliving/n16r8/ack
// =====================================================

void coreiot_on_cmd_result(
    uint32_t commandId,
    const char *source,
    const char *action,
    bool ok,
    const char *reason,
    const char *rpcId
)
{
    (void)commandId;
    (void)source;
    (void)action;

    char backendCmdId[64] = {};
    if (rpcId && rpcId[0] && consumeCmdSlot(rpcId, backendCmdId, sizeof(backendCmdId)))
    {
        StaticJsonDocument<448> doc;
        doc["command_id"] = backendCmdId;
        doc["result"] = ok ? "ACK" : "NACK";
        doc["reason"] = reason ? reason : (ok ? "OK" : "NACK");

        if (ok)
        {
            JsonObject actual = doc.createNestedObject("actual_state");
            fillActualState(actual);
        }

        enqueuePublish(TOPIC_ACK, doc);
    }

    coreiot_mark_dirty();
}

// =====================================================
// EVENT FROM YOLOUNO -> smartliving/n16r8/event
// (Khớp đúng tên event_type để kích hoạt 3 cảnh báo Rule Chain)
// =====================================================

void coreiot_on_event(
    const char *event,
    const char *source,
    const char *text,
    uint32_t epoch
)
{
    (void)epoch;
    if (!event || !event[0]) return;

    const char *mappedType = "SYSTEM";
    const char *severity = "INFO";
    const char *buzzer = nullptr;
    bool patchVisitorDetected = false;
    bool patchVisitorCleared = false;
    bool patchDoorOpen = false;
    bool patchDoorClosed = false;

    if (strcmp(event, "visitor") == 0)
    {
        mappedType = "VISITOR";
        severity = "ALERT";
        buzzer = "5 tieng bip";
        patchVisitorDetected = true;
    }
    else if (strcmp(event, "visitor_gone") == 0)
    {
        mappedType = "SYSTEM";
        severity = "INFO";
        patchVisitorCleared = true;
    }
    else if (strcmp(event, "rfid_ok") == 0)
    {
        mappedType = "RFID_PASS";
        severity = "INFO";
        buzzer = "1s quet + 3s mo cua";
        patchDoorOpen = true;
    }
    else if (strcmp(event, "rfid_fail") == 0)
    {
        mappedType = "RFID_FAIL";
        severity = "ALERT";
        buzzer = "1s quet";
    }
    else if (strcmp(event, "pin_ok") == 0)
    {
        mappedType = "KEYPAD_PASS";
        severity = "INFO";
        buzzer = "3s mo cua";
        patchDoorOpen = true;
    }
    else if (strcmp(event, "pin_fail") == 0)
    {
        mappedType = "KEYPAD_FAIL";
        severity = "ALERT";
    }
    else if (strcmp(event, "lockout") == 0)
    {
        // Lockout cũng xảy ra sau 3 lần quét RFID sai (keypad đang tắt).
        // Backend bỏ mọi event "KEYPAD*" nên phải dùng LOCKOUT riêng.
        mappedType = "LOCKOUT";
        severity = "ALERT";
    }
    else if (strcmp(event, "door_open") == 0)
    {
        mappedType = "SYSTEM";
        patchDoorOpen = true;
    }
    else if (strcmp(event, "door_closed") == 0)
    {
        mappedType = "SYSTEM";
        patchDoorClosed = true;
    }
    else if (strcmp(event, "light") == 0)
    {
        mappedType = "TOUCH_TOGGLE";
    }
    else if (strcmp(event, "water_start") == 0)
    {
        mappedType = "PUMP_START";
        buzzer = "3 tieng bip";
    }
    else if (strcmp(event, "water_end") == 0)
    {
        mappedType = "PUMP_END";
        buzzer = "2 tieng bip";
    }
    else if (strcmp(event, "water_error") == 0)
    {
        mappedType = "WATER_ERROR";
        severity = "ALERT";
    }
    else if (strcmp(event, "feed") == 0)
    {
        mappedType = "FEED_DONE";
        buzzer = "4 tieng bip";
    }

    StaticJsonDocument<448> doc;
    doc["event_type"] = mappedType;
    doc["severity"] = severity;
    doc["message"] = (text && text[0]) ? text : event;
    if (buzzer) doc["buzzer_pattern"] = buzzer;

    JsonObject meta = doc.createNestedObject("metadata");
    meta["source"] = source ? source : "hardware";
    meta["raw_event"] = event;

    if (patchVisitorDetected || patchVisitorCleared || patchDoorOpen || patchDoorClosed)
    {
        GwState snap = gateway_get_snapshot();
        JsonObject sp = doc.createNestedObject("state_patch");
        if (patchVisitorDetected)
        {
            sp["visitor_alert"] = "DETECTED";
            if (snap.hasState && snap.st.distance_cm >= 0) sp["distance_cm"] = snap.st.distance_cm;
        }
        else if (patchVisitorCleared)
        {
            sp["visitor_alert"] = "NONE";
            if (snap.hasState && snap.st.distance_cm >= 0) sp["distance_cm"] = snap.st.distance_cm;
        }
        if (patchDoorOpen)   sp["door_state"] = "OPEN";
        if (patchDoorClosed) sp["door_state"] = "CLOSED";
    }

    enqueuePublish(TOPIC_EVENT, doc);
    coreiot_mark_dirty();
}

// =====================================================
// COMMAND FROM BACKEND: smartliving/n16r8/command
// =====================================================

static SpSource mapSource(const char *src)
{
    if (!src) return SRC_WEB;
    if (!strcasecmp(src, "CORE_IOT")) return SRC_COREIOT;
    return SRC_WEB; // espnow_gateway.cpp validateCommand chấp nhận SRC_TFT / SRC_WEB / SRC_COREIOT
}

// =====================================================
// SET_SCHEDULE
// {"device":"light","enabled":true,"days":[1..7],"on_time":"18:00","off_time":"22:30"}
// {"device":"watering"|"feeder","enabled":true,"days":[..],"slots":["07:00",..]}
// Ngày: 1 = T2 ... 7 = CN. SpSlot.days: bit0 = CN, bit1 = T2 ...
// days = 0 trong SpSlot nghĩa là khung giờ không dùng.
// =====================================================

static bool parseSlotTime(const char *text, SpSlot &slot)
{
    int hour = -1, minute = -1;
    char extra;
    if (!text || sscanf(text, "%2d:%2d%c", &hour, &minute, &extra) != 2) return false;
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return false;
    slot.hour = static_cast<uint8_t>(hour);
    slot.minute = static_cast<uint8_t>(minute);
    return true;
}

static const char *applySlotList(
    JsonArrayConst times, uint8_t enabled, uint8_t days, SpSlot *slots, size_t count)
{
    if (times.isNull() || times.size() == 0) return "Thieu khung gio";
    if (times.size() > count) return "Qua nhieu khung gio";

    for (size_t i = 0; i < count; i++)
    {
        SpSlot slot = {0, 0, 0, 0};
        if (i < times.size())
        {
            if (!parseSlotTime(times[i].as<const char *>(), slot)) return "Gio khong hop le";
            slot.enabled = enabled;
            slot.days = days;
        }
        slots[i] = slot;
    }
    return nullptr;
}

// Trả về nullptr nếu hợp lệ, ngược lại là lý do từ chối.
static const char *applySchedule(JsonObjectConst p, SpConfig &cfg)
{
    if (!p["enabled"].is<bool>()) return "Thieu enabled";
    uint8_t enabled = p["enabled"].as<bool>() ? 1 : 0;

    uint8_t days = 0;
    for (JsonVariantConst v : p["days"].as<JsonArrayConst>())
    {
        int d = v | 0;
        if (d < 1 || d > 7) return "Ngay khong hop le";
        days |= 1U << (d % 7);
    }
    if (days == 0) return "Thieu ngay ap dung";

    const char *device = p["device"] | "";

    if (strcmp(device, "light") == 0)
    {
        SpSlot on = {enabled, 0, 0, days};
        SpSlot off = {enabled, 0, 0, days};
        if (!parseSlotTime(p["on_time"] | "", on) || !parseSlotTime(p["off_time"] | "", off))
        {
            return "Gio khong hop le";
        }
        cfg.light_on = on;
        cfg.light_off = off;
        // Lịch đèn chỉ chạy khi light_mode = SCHEDULE
        cfg.light_mode = enabled ? MODE_SCHEDULE : MODE_MANUAL;
        return nullptr;
    }

    if (strcmp(device, "watering") == 0)
    {
        return applySlotList(p["slots"].as<JsonArrayConst>(), enabled, days,
                             cfg.water_slots, SP_WATER_SLOTS);
    }

    if (strcmp(device, "feeder") == 0)
    {
        return applySlotList(p["slots"].as<JsonArrayConst>(), enabled, days,
                             cfg.feed_slots, SP_FEED_SLOTS);
    }

    return "Thiet bi khong ho tro lich";
}

static void slotToJson(JsonArray arr, const SpSlot &slot)
{
    char text[8];
    snprintf(text, sizeof(text), "%02u:%02u", slot.hour % 100U, slot.minute % 100U);
    JsonObject o = arr.createNestedObject();
    o["time"] = text;
    o["enabled"] = slot.enabled != 0;
    o["days"] = slot.days;
}

static void mqttCallback(char *topic, uint8_t *payload, unsigned int length)
{
    if (!topic || strcmp(topic, TOPIC_CMD_SUB) != 0) return;
    if (!payload || length == 0 || length > 1024) return;

    StaticJsonDocument<1024> doc;
    if (deserializeJson(doc, reinterpret_cast<const char *>(payload), length))
    {
        Serial.println("[LOCAL MQTT] Invalid command JSON");
        return;
    }

    const char *backendCmdId = doc["command_id"] | "";
    const char *action       = doc["action"] | "";
    const char *sourceStr    = doc["source"] | "WEB";
    JsonObjectConst p        = doc["payload"].as<JsonObjectConst>();

    if (!backendCmdId[0] || !action[0]) return;

    Serial.printf("[LOCAL MQTT] CMD %s: %s (from %s)\n", backendCmdId, action, sourceStr);

    char token[24] = {};
    if (!reserveCmdSlot(backendCmdId, token, sizeof(token)))
    {
        sendImmediateAck(backendCmdId, false, "Gateway het bo dem lenh");
        return;
    }

    SpSource src = mapSource(sourceStr);

    if (strcmp(action, "SET_LIGHT") == 0)
    {
        const char *st = p["state"] | "OFF";
        bool on = !strcasecmp(st, "ON") || !strcasecmp(st, "true") || !strcmp(st, "1");
        gateway_send_cmd(src, ACT_LIGHT_SET, on ? 1 : 0, nullptr, token);
        return;
    }

    if (strcmp(action, "TOGGLE_LIGHT") == 0)
    {
        gateway_send_cmd(src, ACT_LIGHT_TOGGLE, 0, nullptr, token);
        return;
    }

    if (strcmp(action, "SET_LIGHT_MODE") == 0)
    {
        const char *modeStr = p["mode"] | "";
        int32_t m;
        if (!strcasecmp(modeStr, "MANUAL"))        m = MODE_MANUAL;
        else if (!strcasecmp(modeStr, "SCHEDULE")) m = MODE_SCHEDULE;
        else                                       m = -1; // -> RS_BAD_ARG
        gateway_send_cmd(src, ACT_LIGHT_MODE, m, nullptr, token);
        return;
    }

    if (strcmp(action, "PUMP_STOP") == 0)
    {
        gateway_send_cmd(src, ACT_PUMP_STOP, 0, nullptr, token);
        return;
    }

    if (strcmp(action, "CLEAR_ALERT") == 0)
    {
        gateway_send_cmd(src, ACT_CLEAR_ALERT, 0, nullptr, token);
        return;
    }

    if (strcmp(action, "WATER_NOW") == 0)
    {
        // duration_sec 2..15 (hoặc bỏ trống -> 0 = dùng pump_duration_sec
        // đã cấu hình trên YoloUNO)
        int32_t seconds = p["duration_sec"] | 0;
        gateway_send_cmd(src, ACT_WATER_NOW, seconds, nullptr, token);
        return;
    }

    if (strcmp(action, "FEED_NOW") == 0)
    {
        gateway_send_cmd(src, ACT_FEED_NOW, 0, nullptr, token);
        return;
    }

    if (strcmp(action, "SET_FEEDER_MODE") == 0)
    {
        const char *modeStr = p["mode"] | "AUTO";
        SpMode m = !strcasecmp(modeStr, "MANUAL") ? MODE_MANUAL : MODE_AUTO;
        gateway_send_cmd(src, ACT_FEED_MODE, static_cast<int32_t>(m), nullptr, token);
        return;
    }

    if (strcmp(action, "UNLOCK_DOOR") == 0)
    {
        const char *pin = p["pin"] | "";
        gateway_send_cmd(src, ACT_DOOR_OPEN, 0, pin, token);
        return;
    }

    if (strcmp(action, "CLOSE_DOOR") == 0)
    {
        gateway_send_cmd(src, ACT_DOOR_CLOSE, 0, nullptr, token);
        return;
    }

    if (strcmp(action, "UPDATE_CONFIG") == 0)
    {
        // Lấy cấu hình hiện tại của YoloUNO, chỉ thay các trường được gửi.
        // Kết quả (ACK/NACK) trả về khi YoloUNO gửi SP_CONFIG_REP khớp
        // (gateway_send_config -> publishCfgResult -> coreiot_on_cmd_result).
        GwState snap = gateway_get_snapshot();
        SpConfig cfg = snap.cfg;

        struct Field
        {
            const char *key;
            long minV;
            long maxV;
        };

        static const Field fields[] = {
            {"auto_close_seconds", YP_CFG_AUTO_CLOSE_MIN, YP_CFG_AUTO_CLOSE_MAX},
            {"pump_duration_sec",  YP_CFG_PUMP_S_MIN,     YP_CFG_PUMP_S_MAX},
            {"feed_cooldown_sec",  YP_CFG_FEED_GAP_MIN,   YP_CFG_FEED_GAP_MAX},
        };

        bool any = false;

        for (const Field &f : fields)
        {
            if (!p.containsKey(f.key)) continue;

            JsonVariantConst value = p[f.key];

            if (!value.is<long>() ||
                value.as<long>() < f.minV ||
                value.as<long>() > f.maxV)
            {
                char ignored[64];
                consumeCmdSlot(token, ignored, sizeof(ignored));

                char reason[64];
                snprintf(reason, sizeof(reason),
                         "%s phai tu %ld den %ld", f.key, f.minV, f.maxV);
                sendImmediateAck(backendCmdId, false, reason);
                return;
            }

            long v = value.as<long>();
            any = true;

            if (f.key[0] == 'a')      cfg.auto_close_s = static_cast<uint8_t>(v);
            else if (f.key[0] == 'p') cfg.pump_burst_s = static_cast<uint8_t>(v);
            else                      cfg.feed_min_interval_s = static_cast<uint16_t>(v);
        }

        if (!any)
        {
            char ignored[64];
            consumeCmdSlot(token, ignored, sizeof(ignored));
            sendImmediateAck(backendCmdId, false, "Khong co tham so cau hinh");
            return;
        }

        // Nếu chưa có cấu hình/kết nối hoặc đang bận, hàm tự báo NACK qua rpcId
        gateway_send_config(cfg, src, token);
        return;
    }

    if (strcmp(action, "SET_SCHEDULE") == 0)
    {
        GwState snap = gateway_get_snapshot();
        SpConfig cfg = snap.cfg;
        const char *error = applySchedule(p, cfg);

        if (error)
        {
            char ignored[64];
            consumeCmdSlot(token, ignored, sizeof(ignored));
            sendImmediateAck(backendCmdId, false, error);
            return;
        }

        // ACK khi YoloUNO trả cấu hình khớp (giống UPDATE_CONFIG)
        gateway_send_config(cfg, src, token);
        return;
    }

    char ignored[64];
    consumeCmdSlot(token, ignored, sizeof(ignored));
    sendImmediateAck(backendCmdId, false, "Lenh khong duoc N16R8 ho tro");
}

// =====================================================
// PUBLISH STATUS, STATE, TELEMETRY -> LOCAL MOSQUITTO
// =====================================================

// Status = heartbeat. Backend (protocol.js normalizeStatus) yêu cầu có
// cả wifi_connected và espnow_connected, thiếu một trong hai sẽ bị loại.
static bool publishStatus()
{
    bool espnowOnline = gateway_get_snapshot().linked;

    StaticJsonDocument<128> statusDoc;
    statusDoc["online"]           = true;
    statusDoc["wifi_connected"]   = (WiFi.status() == WL_CONNECTED);
    statusDoc["espnow_connected"] = espnowOnline;

    if (!publishNow(TOPIC_STATUS, statusDoc)) return false;

    sLastReportedEspnow = espnowOnline ? 1 : 0;
    sLastStatusMs = millis();
    return true;
}

static bool publishSnapshot()
{
    GwState snap = gateway_get_snapshot();

    // 1. Gửi status ngay khi trạng thái ESP-NOW thay đổi
    //    (heartbeat định kỳ được gửi riêng trong coreiot_task)
    int espInt = snap.linked ? 1 : 0;
    if (sLastReportedEspnow != espInt)
    {
        if (!publishStatus()) return false;
    }

    // Nếu chưa có state tươi từ YoloUNO thì không gửi số giả
    if (!gateway_has_fresh_state()) return true;

    const SpState &s = snap.st;
    bool timeValid = s.time_valid != 0;

    // 2. Đẩy trạng thái thiết bị (các cột của bảng device_state mà
    //    backend normalizeState() chấp nhận)
    DynamicJsonDocument stateDoc(3072);
    stateDoc["door_state"]       = (s.door_state == DOOR_OPEN) ? "OPEN" : "CLOSED";
    stateDoc["light_state"]      = s.light_state ? "ON" : "OFF";
    stateDoc["pump_state"]       = s.pump_state ? "ON" : "OFF";
    stateDoc["feeder_state"]     = s.feeder_state ? "FEEDING" : "IDLE";
    stateDoc["visitor_alert"]    = s.visitor_alert ? "DETECTED" : "NONE";
    stateDoc["light_mode"]       = (s.light_mode == MODE_SCHEDULE) ? "SCHEDULE" : "MANUAL";
    stateDoc["feeder_mode"]      = (s.feed_mode == MODE_MANUAL) ? "MANUAL" : "AUTO";
    stateDoc["espnow_connected"] = true;

    stateDoc["lockout"]          = s.lockout != 0;
    stateDoc["door_close_in_s"]  = s.door_close_in_s;
    stateDoc["node_time_valid"]  = timeValid;
    stateDoc["node_uptime_s"]    = s.uptime_s;
    stateDoc["water_today_s"]    = s.water_today_s;
    stateDoc["feeds_today"]      = s.feeds_today;

    // Cấu hình thực tế YoloUNO đang áp dụng (để Web hiển thị đúng sau khi lưu)
    if (snap.hasCfg)
    {
        stateDoc["auto_close_seconds"] = snap.cfg.auto_close_s;
        stateDoc["pump_duration_sec"]  = snap.cfg.pump_burst_s;
        stateDoc["feed_cooldown_sec"]  = snap.cfg.feed_min_interval_s;

        // Lịch thực tế trên YoloUNO: light = [bật, tắt]
        JsonObject sched = stateDoc.createNestedObject("schedules");
        JsonArray light = sched.createNestedArray("light");
        slotToJson(light, snap.cfg.light_on);
        slotToJson(light, snap.cfg.light_off);
        JsonArray watering = sched.createNestedArray("watering");
        for (const SpSlot &slot : snap.cfg.water_slots) slotToJson(watering, slot);
        JsonArray feeder = sched.createNestedArray("feeder");
        for (const SpSlot &slot : snap.cfg.feed_slots) slotToJson(feeder, slot);
    }

    // Epoch UTC (giây). 0 / giờ chưa hợp lệ -> backend lưu null
    stateDoc["last_feed_at"]     = timeValid ? s.last_feed_at : 0;
    stateDoc["next_feed_at"]     = timeValid ? s.next_feed_at : 0;
    stateDoc["last_water_at"]    = timeValid ? s.last_water_at : 0;

    bool stateOk = publishNow(TOPIC_STATE, stateDoc);

    // 3. Đẩy số đo cảm biến (khớp đúng cột distance_cm, temperature_c, humidity_c)
    StaticJsonDocument<256> telDoc;
    if (s.distance_cm >= 0)
    {
        telDoc["distance_cm"] = s.distance_cm;
    }
    if (s.temperature_x10 != INT16_MIN)
    {
        telDoc["temperature_c"] = s.temperature_x10 / 10.0f;
    }
    if (s.humidity_x10 != INT16_MIN)
    {
        telDoc["humidity_c"] = s.humidity_x10 / 10.0f;
    }

    // Telemetry (ghi lịch sử vào DB) giới hạn 1 lần/giây; state thì gửi
    // ngay khi đổi để Web phản hồi nhanh.
    bool telOk = true;
    uint32_t nowMs = millis();
    if (telDoc.size() > 0 &&
        (sLastTelemetryMs == 0 || nowMs - sLastTelemetryMs >= TELEMETRY_MIN_MS))
    {
        telOk = publishNow(TOPIC_TELEMETRY, telDoc);
        if (telOk) sLastTelemetryMs = nowMs;
    }

    return stateOk && telOk;
}

static void serviceOutQueue()
{
    if (!xOutQueue) return;
    for (int i = 0; i < 4; i++)
    {
        if (!client.connected()) return;
        OutMsg msg;
        if (xQueuePeek(xOutQueue, &msg, 0) != pdTRUE) return;
        if (!client.publish(msg.topic, msg.payload)) return;
        xQueueReceive(xOutQueue, &msg, 0);
    }
}

// =====================================================
// CONNECT TO LOCAL MOSQUITTO (KHÔNG NỐI TRỰC TIẾP CORE IOT)
// =====================================================

static String resolveLocalBrokerHost()
{
    String host = CORE_IOT_SERVER;
    host.trim();
    // Bảo vệ chống file /info.dat cũ trỏ nhầm vào app.coreiot.io gây đá token
    if (host.isEmpty() || host.indexOf("coreiot.io") >= 0)
    {
        return String(LOCAL_MQTT_DEFAULT_HOST);
    }
    return host;
}

static bool mqttConnect()
{
    if (WiFi.status() != WL_CONNECTED) return false;

    String host = resolveLocalBrokerHost();
    long port = CORE_IOT_PORT.toInt();
    if (port <= 0 || port > 65535) port = LOCAL_MQTT_DEFAULT_PORT;

    client.setServer(host.c_str(), static_cast<uint16_t>(port));

    String mac = WiFi.macAddress();
    mac.replace(":", "");
    String clientId = "N16R8-GW-" + mac;

    Serial.printf("[LOCAL MQTT] Connecting to %s:%ld ...\n", host.c_str(), port);

    // Đăng nhập Local Mosquitto bằng tài khoản N16R8 (ACL chỉ cho phép
    // ghi status/state/telemetry/event/ack và đọc command)
    if (!client.connect(clientId.c_str(), N16R8_MQTT_USERNAME, N16R8_MQTT_PASSWORD))
    {
        // rc=5: sai user/password -> kiểm tra include/mqtt_secrets.h với .env
        Serial.printf("[LOCAL MQTT] Connect FAILED rc=%d\n", client.state());
        return false;
    }

    if (!client.subscribe(TOPIC_CMD_SUB))
    {
        Serial.println("[LOCAL MQTT] Subscribe command failed");
        client.disconnect();
        return false;
    }

    // Tắt Nagle: gói MQTT nhỏ (ACK/state) được gửi ngay, không bị
    // TCP gom lại chờ ACK (có thể trễ thêm 40-200 ms).
    espClient.setNoDelay(true);

    sConnected.store(true);
    sDirty.store(true);
    sLastTelemetryMs = 0;
    sLastReportedEspnow = -1; // Ép gửi lại status ngay khi vừa kết nối

    Serial.printf("[LOCAL MQTT] CONNECTED -> %s:%ld\n", host.c_str(), port);
    return true;
}

static void mqttOffline()
{
    if (sConnected.exchange(false))
    {
        Serial.println("[LOCAL MQTT] OFFLINE");
        if (xOutQueue) xQueueReset(xOutQueue);
    }
    sLastReportedEspnow = -1;
    sDirty.store(true);
}

// =====================================================
// FREERTOS TASK (giữ tên coreiot_task để không phải sửa main.cpp)
// =====================================================

void coreiot_task(void *pvParameters)
{
    (void)pvParameters;

    if (!xCmdMutex || !xOutQueue)
    {
        Serial.println("[LOCAL MQTT] Resource allocation FAILED");
        vTaskDelete(nullptr);
        return;
    }

    if (!client.setBufferSize(MQTT_BUFFER_SIZE))
    {
        Serial.println("[LOCAL MQTT] Buffer allocation FAILED");
        vTaskDelete(nullptr);
        return;
    }

    client.setKeepAlive(30);
    client.setSocketTimeout(4);
    client.setCallback(mqttCallback);

    Serial.println("[LOCAL MQTT] Bridge Task READY");

    uint32_t lastAttempt = 0;
    uint32_t lastPublish = 0;
    bool attempted = false;

    for (;;)
    {
        if (WiFi.status() != WL_CONNECTED)
        {
            mqttOffline();
            if (client.connected()) client.disconnect();
            espClient.stop();
            attempted = false;
            vTaskDelay(pdMS_TO_TICKS(500));
            continue;
        }

        if (!client.connected())
        {
            mqttOffline();
            uint32_t now = millis();
            if (!attempted || now - lastAttempt >= MQTT_RETRY_MS)
            {
                attempted = true;
                lastAttempt = now;
                if (mqttConnect())
                {
                    lastPublish = 0;
                }
            }
            if (!client.connected())
            {
                vTaskDelay(pdMS_TO_TICKS(100));
                continue;
            }
        }

        if (!client.loop())
        {
            mqttOffline();
            vTaskDelay(pdMS_TO_TICKS(100));
            continue;
        }

        serviceOutQueue();

        uint32_t now = millis();

        // Heartbeat: status định kỳ để backend không coi gateway offline
        // (cũng giúp backend khôi phục ngay sau khi nó khởi động lại).
        if (now - sLastStatusMs >= STATUS_PERIOD_MS)
        {
            if (!publishStatus())
            {
                sLastStatusMs = now; // thử lại ở chu kỳ sau, tránh spam
            }
        }

        uint32_t elapsed = now - lastPublish;
        if (elapsed >= STATE_MIN_MS && (sDirty.load() || elapsed >= TELEMETRY_PERIOD_MS))
        {
            sDirty.exchange(false);
            lastPublish = now;
            if (!publishSnapshot())
            {
                sDirty.store(true);
            }
        }

        vTaskDelay(pdMS_TO_TICKS(5));
    }
}
