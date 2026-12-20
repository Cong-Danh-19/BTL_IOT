#include "global.h"
#include "espnow_node.h"

#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <esp_arduino_version.h>
#include <atomic>
#include <cstring>

#include "config_store.h"
#include "schedule_task.h"
#include "led_blinky.h"
#include "door_control.h"
#include "pump_control.h"
#include "feeder_control.h"
#include "ultrasonic.h"
#include "temp_humi_monitor.h"

// =====================================================
// CONFIGURATION
// =====================================================

static constexpr uint32_t HELLO_MS = 250;
static constexpr uint32_t HEARTBEAT_MS = 2000;
static constexpr uint32_t LINK_TIMEOUT_MS = 15000;

static const uint8_t BCAST[6] =
{
    0xFF, 0xFF, 0xFF,
    0xFF, 0xFF, 0xFF
};

// =====================================================
// INTERNAL STATE
// =====================================================

static uint8_t gwMac[6] = {};

static uint8_t channel = 1;

static uint32_t txSeq = 0;
static uint32_t lastGwRx = 0;

static std::atomic<bool> ready(false);
static std::atomic<bool> linked(false);
static std::atomic<bool> stateRequested(false);

// =====================================================
// FREERTOS QUEUES
// Created inside ESP-NOW Task.
// =====================================================

struct RxItem
{
    uint8_t mac[6];
    uint16_t len;
    uint8_t data[250];
};

static QueueHandle_t xRxQueue = nullptr;

static QueueHandle_t xEventQueue = nullptr;

// =====================================================
// ACK CACHE
// =====================================================

struct AckCache
{
    uint32_t id;
    uint8_t action;
    uint8_t ok;
    uint8_t reason;
};

static AckCache ackCache[16] = {};

static uint8_t ackIdx = 0;

// =====================================================
// PUBLIC STATUS API
// =====================================================

bool node_is_ready()
{
    return ready.load();
}

bool node_is_linked()
{
    return linked.load();
}

// =====================================================
// LINK STATE
// =====================================================

static void setLinked(bool value)
{
    linked.store(value);

    xSemaphoreTakeRecursive(
        xStateMutex,
        portMAX_DELAY
    );

    glob_gateway_linked = value;

    xSemaphoreGiveRecursive(
        xStateMutex
    );
}

// =====================================================
// RECEIVE CALLBACK
// No hardware control inside callback.
// =====================================================

static void pushRx(
    const uint8_t *mac,
    const uint8_t *data,
    int len
)
{
    if (
        !xRxQueue ||
        !mac ||
        !data ||
        len < (int)sizeof(SpHeader) ||
        len > 250
    )
    {
        return;
    }

    RxItem item = {};

    memcpy(item.mac, mac, 6);

    item.len = len;

    memcpy(
        item.data,
        data,
        len
    );

    xQueueSend(
        xRxQueue,
        &item,
        0
    );
}

#if ESP_ARDUINO_VERSION_MAJOR >= 3

static void onRecv(
    const esp_now_recv_info_t *info,
    const uint8_t *data,
    int len
)
{
    if (info)
    {
        pushRx(
            info->src_addr,
            data,
            len
        );
    }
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
// PEER MANAGEMENT
// =====================================================

static bool addPeer(
    const uint8_t *mac
)
{
    if (esp_now_is_peer_exist(mac))
    {
        return true;
    }

    esp_now_peer_info_t peer = {};

    memcpy(
        peer.peer_addr,
        mac,
        6
    );

    peer.channel = 0;
    peer.ifidx = WIFI_IF_STA;
    peer.encrypt = false;

    esp_err_t result =
        esp_now_add_peer(&peer);

    if (result != ESP_OK)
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
// CHANNEL MANAGEMENT
// =====================================================

static bool setChannel(uint8_t ch)
{
    if (ch < 1 || ch > 13)
    {
        return false;
    }

    esp_err_t result =
        esp_wifi_set_channel(
            ch,
            WIFI_SECOND_CHAN_NONE
        );

    if (result != ESP_OK)
    {
        Serial.printf(
            "[NOW] Channel error: %s\n",
            esp_err_to_name(result)
        );

        return false;
    }

    channel = ch;

    return true;
}

// =====================================================
// TRANSMIT PACKET
// Called only from ESP-NOW Task.
// =====================================================

static bool sendRaw(
    void *buffer,
    size_t len
)
{
    if (
        !ready.load() ||
        !buffer ||
        len < sizeof(SpHeader) ||
        len > 250
    )
    {
        return false;
    }

    SpHeader *header =
        static_cast<SpHeader *>(buffer);

    header->seq = ++txSeq;

    esp_err_t result =
        esp_now_send(
            linked.load()
                ? gwMac
                : BCAST,
            static_cast<uint8_t *>(buffer),
            len
        );

    if (result != ESP_OK)
    {
        Serial.printf(
            "[NOW] TX error: %s\n",
            esp_err_to_name(result)
        );

        return false;
    }

    return true;
}

// =====================================================
// PUBLIC EVENT API
// =====================================================

void node_send_event(
    SpEvent ev,
    SpSource src,
    int32_t value,
    const char *text
)
{
    Serial.printf(
        "[EVT] %s src=%s v=%ld %s\n",
        spEventName(ev),
        spSourceName(src),
        (long)value,
        text ? text : ""
    );

    if (
        !ready.load() ||
        !linked.load() ||
        !xEventQueue
    )
    {
        return;
    }

    SpEventMsg message = {};

    spInitHeader(
        message.h,
        SP_EVENT,
        0
    );

    message.event = ev;
    message.source = src;
    message.value = value;
    message.epoch = time_now();

    strncpy(
        message.text,
        text ? text : "",
        sizeof(message.text) - 1
    );

    if (
        xQueueSend(
            xEventQueue,
            &message,
            0
        ) != pdPASS
    )
    {
        Serial.println(
            "[NOW] Event queue full"
        );
    }
}

// =====================================================
// PUBLIC STATE REQUEST
// =====================================================

void node_send_state()
{
    stateRequested.store(true);
}

// =====================================================
// SEND ACTUAL SYSTEM SNAPSHOT
// =====================================================

static void sendStateNow()
{
    if (!linked.load())
    {
        return;
    }

    SpState s = {};

    spInitHeader(
        s.h,
        SP_STATE,
        0
    );

    xSemaphoreTakeRecursive(
        xStateMutex,
        portMAX_DELAY
    );

    SensorSnapshot sensor =
        sensor_get_snapshot();

    // ===== SYSTEM =====

    s.uptime_s = millis() / 1000UL;

    s.epoch = time_now();

    s.time_valid = time_valid();

    // ===== SMART DOOR =====

    s.door_state =
        glob_door_open
        ? DOOR_OPEN
        : DOOR_CLOSED;

    s.lockout = glob_lockout;

    if (glob_door_open)
    {
        int32_t left =
            (int32_t)(
                glob_door_close_at -
                millis()
            );

        s.door_close_in_s =
            left > 0
            ? (left + 999) / 1000
            : 0;
    }

    // ===== LIGHTING =====

    s.light_state = glob_light_on;

    s.light_mode = glob_cfg.light_mode;

    // ===== SMART GARDEN =====

    s.pump_state = glob_pump_enabled;

    s.water_mode = glob_cfg.water_mode;

    s.last_water_at = glob_last_water_at;

    s.water_today_s = glob_water_today_s;

    // ===== SMART AQUARIUM =====

    s.feeder_state = glob_feeding;

    s.feed_mode = glob_cfg.feed_mode;

    s.last_feed_at = glob_last_feed_at;

    s.next_feed_at = feeder_next_at();

    s.feeds_today = glob_feeds_today;

    // ===== ENVIRONMENT =====

    s.soil_raw =
        sensor.soilValid
        ? sensor.soilRaw
        : UINT16_MAX;

    s.soil_percent =
        sensor.soilValid
        ? (uint8_t)constrain(
            sensor.soilPercent,
            0.0f,
            100.0f
          )
        : UINT8_MAX;

    s.temperature_x10 =
        sensor.dhtValid
        ? (int16_t)(
            sensor.temperature * 10
          )
        : INT16_MIN;

    s.humidity_x10 =
        sensor.dhtValid
        ? (int16_t)(
            sensor.humidity * 10
          )
        : INT16_MIN;

    // ===== SECURITY =====

    s.visitor_alert = glob_visitor;

    s.distance_cm = glob_distance_cm;

    xSemaphoreGiveRecursive(
        xStateMutex
    );

    sendRaw(
        &s,
        sizeof(s)
    );
}

// =====================================================
// CONFIGURATION REPORT
// =====================================================

static void sendConfigRep()
{
    SpConfigMsg message = {};

    spInitHeader(
        message.h,
        SP_CONFIG_REP,
        0
    );

    xSemaphoreTakeRecursive(
        xStateMutex,
        portMAX_DELAY
    );

    message.cfg = glob_cfg;

    xSemaphoreGiveRecursive(
        xStateMutex
    );

    // Do not transmit the stored PIN.

    memset(
        message.cfg.pin,
        0,
        sizeof(message.cfg.pin)
    );

    sendRaw(
        &message,
        sizeof(message)
    );
}

// =====================================================
// COMMAND ACK
// =====================================================

static void sendAck(
    uint32_t id,
    uint8_t action,
    bool ok,
    uint8_t reason
)
{
    SpAck ack = {};

    spInitHeader(
        ack.h,
        SP_ACK,
        0
    );

    ack.command_id = id;
    ack.action = action;
    ack.ok = ok;
    ack.reason = reason;

    sendRaw(
        &ack,
        sizeof(ack)
    );
}

// =====================================================
// MODE UPDATE
// =====================================================

static uint8_t setMode(
    uint8_t action,
    int32_t mode
)
{
    if (action == ACT_LIGHT_MODE)
    {
        if (
            mode != MODE_MANUAL &&
            mode != MODE_SCHEDULE
        )
        {
            return RS_BAD_ARG;
        }
    }
    else
    {
        if (
            mode != MODE_MANUAL &&
            mode != MODE_AUTO
        )
        {
            return RS_BAD_ARG;
        }
    }

    xSemaphoreTakeRecursive(
        xStateMutex,
        portMAX_DELAY
    );

    switch (action)
    {
        case ACT_LIGHT_MODE:

            glob_cfg.light_mode = mode;

            break;

        case ACT_WATER_MODE:

            glob_cfg.water_mode = mode;

            break;

        case ACT_FEED_MODE:

            glob_cfg.feed_mode = mode;

            break;

        default:

            xSemaphoreGiveRecursive(
                xStateMutex
            );

            return RS_BAD_ARG;
    }

    config_save();

    xSemaphoreGiveRecursive(
        xStateMutex
    );

    return RS_OK;
}

// =====================================================
// EXECUTE COMMAND
// =====================================================

static uint8_t executeCommand(
    const SpCmd &c
)
{
    // Only accept commands from Gateway interfaces.

    if (
        c.source != SRC_TFT &&
        c.source != SRC_WEB &&
        c.source != SRC_COREIOT
    )
    {
        return RS_BAD_ARG;
    }

    SpSource src =
        (SpSource)c.source;

    switch (c.action)
    {
        // =============================================
        // SMART LIGHTING
        // =============================================

        case ACT_LIGHT_SET:

            if (
                c.arg != 0 &&
                c.arg != 1
            )
            {
                return RS_BAD_ARG;
            }

            light_set(
                c.arg != 0,
                src
            );

            return RS_OK;

        case ACT_LIGHT_TOGGLE:
        {
            xSemaphoreTakeRecursive(
                xStateMutex,
                portMAX_DELAY
            );

            light_set(
                !glob_light_on,
                src
            );

            xSemaphoreGiveRecursive(
                xStateMutex
            );

            return RS_OK;
        }

        // =============================================
        // SMART GARDEN
        // =============================================

        case ACT_WATER_NOW:

            // 0 = dùng pump_duration_sec đã cấu hình,
            // 2..15 = số giây do Web chỉ định.
            if (
                c.arg != 0 &&
                (
                    c.arg < CFG_PUMP_S_MIN ||
                    c.arg > CFG_PUMP_S_MAX
                )
            )
            {
                return RS_BAD_ARG;
            }

            return pump_start(
                src,
                (uint16_t)c.arg
            );

        case ACT_PUMP_STOP:

            pump_stop(
                "Dung bom tu Gateway"
            );

            return RS_OK;

        // =============================================
        // SMART AQUARIUM
        // =============================================

        case ACT_FEED_NOW:

            return feeder_start(
                src,
                false
            );

        // =============================================
        // MODE CONTROL
        // =============================================

        case ACT_LIGHT_MODE:
        case ACT_WATER_MODE:
        case ACT_FEED_MODE:

            return setMode(
                c.action,
                c.arg
            );

        // =============================================
        // SMART DOOR
        // =============================================

        case ACT_DOOR_OPEN:
        {
            xSemaphoreTakeRecursive(
                xStateMutex,
                portMAX_DELAY
            );

            bool allowed =
                glob_cfg.allow_remote_door;

            bool locked =
                glob_lockout;

            bool pinValid =
                strncmp(
                    c.pin,
                    glob_cfg.pin,
                    sizeof(glob_cfg.pin)
                ) == 0;

            xSemaphoreGiveRecursive(
                xStateMutex
            );

            if (!allowed)
            {
                return RS_FORBIDDEN;
            }

            if (locked)
            {
                return RS_LOCKED;
            }

            if (!pinValid)
            {
                return RS_BAD_PIN;
            }

            // ESP-NOW link is not encrypted yet.
            // Remote unlocking remains disabled.

            return RS_FORBIDDEN;
        }

        case ACT_DOOR_CLOSE:

            door_close(src);

            return RS_OK;

        // =============================================
        // SECURITY
        // =============================================

        case ACT_CLEAR_ALERT:

            ultrasonic_clear_alert();

            return RS_OK;

        default:

            return RS_BAD_ARG;
    }
}

// =====================================================
// COMMAND DEDUPLICATION
// =====================================================

static void handleCmd(
    const SpCmd &c
)
{
    if (c.command_id == 0)
    {
        sendAck(
            0,
            c.action,
            false,
            RS_BAD_ARG
        );

        return;
    }

    for (const auto &entry : ackCache)
    {
        if (
            entry.id != 0 &&
            entry.id == c.command_id
        )
        {
            if (entry.action != c.action)
            {
                sendAck(
                    c.command_id,
                    c.action,
                    false,
                    RS_BAD_ARG
                );
            }
            else
            {
                sendAck(
                    entry.id,
                    entry.action,
                    entry.ok,
                    entry.reason
                );
            }

            return;
        }
    }

    uint8_t reason =
        executeCommand(c);

    bool ok =
        reason == RS_OK;

    ackCache[ackIdx] =
    {
        c.command_id,
        c.action,
        (uint8_t)ok,
        reason
    };

    ackIdx =
        (ackIdx + 1) % 16;

    Serial.printf(
        "[CMD] #%lu %s src=%s -> %s\n",
        (unsigned long)c.command_id,
        spActionName(c.action),
        spSourceName(c.source),
        spReasonText(reason)
    );

    sendAck(
        c.command_id,
        c.action,
        ok,
        reason
    );

    node_send_state();
}

// =====================================================
// RECEIVE PACKET SIZE VALIDATION
// =====================================================

static bool validPacketSize(
    uint8_t type,
    uint16_t len
)
{
    switch (type)
    {
        case SP_HELLO_ACK:

            return
                len == sizeof(SpHello) ||
                len == sizeof(SpHeader);

        case SP_CMD:

            return len == sizeof(SpCmd);

        case SP_CONFIG:

            return len == sizeof(SpConfigMsg);

        case SP_CONFIG_REQ:

            return len == sizeof(SpHeader);

        case SP_TIME:

            return len == sizeof(SpTime);

        default:

            return false;
    }
}

// =====================================================
// PROCESS RECEIVED PACKETS
// =====================================================

static void processRx()
{
    RxItem item;

    // Limit work per iteration.

    for (uint8_t i = 0; i < 8; i++)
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

        if (
            !spValid(
                item.data,
                item.len
            )
        )
        {
            continue;
        }

        SpHeader header;

        memcpy(
            &header,
            item.data,
            sizeof(header)
        );

        if (
            !validPacketSize(
                header.type,
                item.len
            )
        )
        {
            continue;
        }

        // =============================================
        // HELLO ACK
        // =============================================

        if (header.type == SP_HELLO_ACK)
        {
            if (
                linked.load() &&
                memcmp(
                    item.mac,
                    gwMac,
                    6
                ) != 0
            )
            {
                continue;
            }

            bool wasLinked =
                linked.load();

            if (!wasLinked)
            {
                if (!addPeer(item.mac))
                {
                    continue;
                }

                if (
                    memcmp(
                        gwMac,
                        item.mac,
                        6
                    ) != 0
                )
                {
                    memset(
                        ackCache,
                        0,
                        sizeof(ackCache)
                    );

                    ackIdx = 0;

                    if (
                        esp_now_is_peer_exist(
                            gwMac
                        )
                    )
                    {
                        esp_now_del_peer(
                            gwMac
                        );
                    }
                }

                memcpy(
                    gwMac,
                    item.mac,
                    6
                );

                setLinked(true);

                store_put_u32(
                    "ch",
                    channel
                );

                Serial.printf(
                    "[NOW] Gateway linked | CH: %u\n",
                    channel
                );

                sendConfigRep();

                node_send_state();
            }

            lastGwRx = millis();

            continue;
        }

        // =============================================
        // ONLY ACCEPT LINKED GATEWAY
        // =============================================

        if (
            !linked.load() ||
            memcmp(
                item.mac,
                gwMac,
                6
            ) != 0
        )
        {
            continue;
        }

        lastGwRx = millis();

        switch (header.type)
        {
            // =========================================
            // COMMAND
            // =========================================

            case SP_CMD:
            {
                SpCmd command;

                memcpy(
                    &command,
                    item.data,
                    sizeof(command)
                );

                handleCmd(command);

                break;
            }

            // =========================================
            // CONFIGURATION
            // =========================================

            case SP_CONFIG:
            {
                SpConfigMsg message;

                memcpy(
                    &message,
                    item.data,
                    sizeof(message)
                );

                // Keep demo PIN and remote door disabled.

                memset(
                    message.cfg.pin,
                    0,
                    sizeof(message.cfg.pin)
                );

                strcpy(
                    message.cfg.pin,
                    "12345"
                );

                message.cfg.allow_remote_door = 0;

                config_set(message.cfg);

                Serial.println(
                    "[NOW] Configuration updated"
                );

                sendConfigRep();

                node_send_state();

                break;
            }

            case SP_CONFIG_REQ:

                sendConfigRep();

                break;

            // =========================================
            // TIME SYNCHRONIZATION
            // =========================================

            case SP_TIME:
            {
                SpTime message;

                memcpy(
                    &message,
                    item.data,
                    sizeof(message)
                );

                time_set(
                    message.epoch,
                    message.tz_offset_s
                );

                node_send_state();

                break;
            }

            default:

                break;
        }
    }
}

// =====================================================
// SEND HELLO
// =====================================================

static void sendHello()
{
    SpHello message = {};

    spInitHeader(
        message.h,
        SP_HELLO,
        0
    );

    message.channel = channel;

    sendRaw(
        &message,
        sizeof(message)
    );
}

// =====================================================
// INITIALIZE RADIO
// =====================================================

static bool initRadio()
{
    Serial.println(
        "[NOW INIT] WiFi STA START"
    );

    if (!WiFi.mode(WIFI_STA))
    {
        Serial.println(
            "[NOW INIT] WiFi STA failed"
        );

        return false;
    }

    WiFi.setAutoReconnect(false);

    WiFi.disconnect();

    vTaskDelay(
        pdMS_TO_TICKS(100)
    );

    WiFi.setSleep(false);

    Serial.println(
        "[NOW INIT] WiFi STA PASS"
    );

    Serial.println(
        "[NOW INIT] ESP-NOW START"
    );

    esp_err_t result =
        esp_now_init();

    if (result != ESP_OK)
    {
        Serial.printf(
            "[NOW INIT] ESP-NOW failed: %s\n",
            esp_err_to_name(result)
        );

        return false;
    }

    result =
        esp_now_register_recv_cb(
            onRecv
        );

    if (result != ESP_OK)
    {
        esp_now_deinit();

        return false;
    }

    uint32_t savedChannel =
        store_get_u32("ch", 1);

    if (
        !setChannel(
            savedChannel >= 1 &&
            savedChannel <= 13
            ? savedChannel
            : 1
        ) ||
        !addPeer(BCAST)
    )
    {
        esp_now_deinit();

        return false;
    }

    Serial.printf(
        "[NOW] YoloUNO MAC: %s\n",
        WiFi.macAddress().c_str()
    );

    Serial.println(
        "[NOW INIT] ESP-NOW PASS"
    );

    return true;
}

// =====================================================
// ESP-NOW TASK
// =====================================================

void espnow_node_task(
    void *pvParameters
)
{
    (void)pvParameters;

    // ===== CREATE RESOURCES =====

    xRxQueue =
        xQueueCreate(
            12,
            sizeof(RxItem)
        );

    xEventQueue =
        xQueueCreate(
            24,
            sizeof(SpEventMsg)
        );

    if (
        !xRxQueue ||
        !xEventQueue
    )
    {
        Serial.println(
            "[NOW] Queue allocation failed"
        );

        if (xRxQueue)
        {
            vQueueDelete(xRxQueue);

            xRxQueue = nullptr;
        }

        if (xEventQueue)
        {
            vQueueDelete(xEventQueue);

            xEventQueue = nullptr;
        }

        vTaskDelete(nullptr);

        return;
    }

    setLinked(false);

    // ===== INITIALIZATION RETRY =====

    while (!initRadio())
    {
        Serial.println(
            "[NOW] Retry initialization in 5s"
        );

        vTaskDelay(
            pdMS_TO_TICKS(5000)
        );
    }

    ready.store(true);

    Serial.println(
        "[NOW] Task ready"
    );

    uint32_t lastHello = 0;
    uint32_t lastState = 0;

    uint8_t tries = 0;

    // =================================================
    // MAIN LOOP
    // =================================================

    for (;;)
    {
        processRx();

        uint32_t now = millis();

        // =============================================
        // LINK TIMEOUT
        // =============================================

        if (
            linked.load() &&
            now - lastGwRx >
            LINK_TIMEOUT_MS
        )
        {
            setLinked(false);

            xQueueReset(
                xEventQueue
            );

            tries = 0;

            Serial.println(
                "[NOW] Gateway lost"
            );

            Serial.println(
                "[NOW] Local functions remain active"
            );
        }

        // =============================================
        // DISCOVERY
        // =============================================

        if (
            !linked.load() &&
            now - lastHello >=
            HELLO_MS
        )
        {
            lastHello = now;

            if (tries >= 2)
            {
                tries = 0;

                setChannel(
                    channel % 13 + 1
                );
            }

            sendHello();

            tries++;
        }

        // =============================================
        // CONNECTED MODE
        // =============================================

        if (linked.load())
        {
            // ===== SEND QUEUED EVENTS =====
            // Gửi tối đa 4 event mỗi vòng (trước: 1 event / 20 ms
            // -> nhiều event liền nhau bị dồn hàng).

            SpEventMsg event;

            for (uint8_t n = 0; n < 4; n++)
            {
                if (
                    xQueueReceive(
                        xEventQueue,
                        &event,
                        0
                    ) != pdTRUE
                )
                {
                    break;
                }

                sendRaw(
                    &event,
                    sizeof(event)
                );
            }

            // ===== HEARTBEAT =====

            bool heartbeatDue =
                now - lastState >=
                HEARTBEAT_MS;

            if (heartbeatDue)
            {
                lastState = now;

                sendHello();
            }

            // ===== STATE SNAPSHOT =====

            bool requested =
                stateRequested.exchange(
                    false
                );

            if (
                heartbeatDue ||
                requested
            )
            {
                sendStateNow();
            }
        }

        // Ngủ tối đa 10 ms nhưng thức dậy NGAY khi gateway gửi gói
        // (lệnh được thực thi tức thì thay vì chờ hết 20 ms).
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