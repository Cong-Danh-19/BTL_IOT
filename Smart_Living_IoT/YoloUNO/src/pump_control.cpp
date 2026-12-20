#include "global.h"
#include "pump_control.h"
#include "buzzer.h"
#include "espnow_node.h"
#include "config_store.h"
#include "schedule_task.h"

// =====================================================
// Bom chi chay khi co lenh (Web / CoreIoT), moi dot co gioi han
// thoi gian: duration_sec trong lenh hoac pump_duration_sec da luu.
// =====================================================

#define LOCK() \
    xSemaphoreTakeRecursive(xStateMutex, portMAX_DELAY)

#define UNLOCK() \
    xSemaphoreGiveRecursive(xStateMutex)

// =====================================================
// INTERNAL STATE
// =====================================================

static bool ready = false;

static bool startRequested = false;
static bool stopRequested = false;

static uint32_t pumpStartMs = 0;
static uint32_t pumpDurationMs = 0;
static uint32_t lastStopMs = 0;

static bool hasStopped = false;

static SpSource requestSource = SRC_LOCAL;

// 0 = dung pump_duration_sec da cau hinh
static uint16_t requestSeconds = 0;

static SpSource activeSource = SRC_LOCAL;

static char stopReason[48] = "Dung bom";

// =====================================================
// HELPERS
// =====================================================

static void applyPumpState(bool enabled)
{
    digitalWrite(
        PUMP_GPIO,
        enabled ? RELAY_ON : RELAY_OFF
    );

    glob_pump_enabled = enabled;
}

static bool restCompleted(uint32_t now)
{
    return
        !hasStopped ||
        now - lastStopMs >= PUMP_REST_MS;
}

// =====================================================
// PUBLIC START REQUEST
// =====================================================

uint8_t pump_start(
    SpSource src,
    uint16_t seconds
)
{
    if (src == SRC_AUTO)
    {
        return RS_BAD_ARG;
    }

    if (
        seconds != 0 &&
        (
            seconds < CFG_PUMP_S_MIN ||
            seconds > CFG_PUMP_S_MAX
        )
    )
    {
        return RS_BAD_ARG;
    }

    LOCK();

    if (
        !ready ||
        glob_pump_enabled ||
        startRequested ||
        stopRequested
    )
    {
        UNLOCK();

        return RS_BUSY;
    }

    if (!restCompleted(millis()))
    {
        UNLOCK();

        return RS_COOLDOWN;
    }

    requestSource = src;
    requestSeconds = seconds;
    startRequested = true;

    UNLOCK();

    return RS_OK;
}

// =====================================================
// PUBLIC STOP REQUEST
// =====================================================

void pump_stop(const char *why)
{
    LOCK();

    startRequested = false;
    stopRequested = true;

    snprintf(
        stopReason,
        sizeof(stopReason),
        "%s",
        why ? why : "Dung bom"
    );

    UNLOCK();
}

// =====================================================
// PUMP TASK
// =====================================================

void pump_control_task(void *pvParameters)
{
    (void)pvParameters;

    digitalWrite(PUMP_GPIO, RELAY_OFF);
    pinMode(PUMP_GPIO, OUTPUT);

    LOCK();

    applyPumpState(false);
    ready = true;

    UNLOCK();

    Serial.println("[PUMP] Task ready");
    Serial.println("[PUMP] GPIO43 | ACTIVE HIGH");
    Serial.println("[PUMP] ON-DEMAND + SCHEDULE, time limited");

    uint32_t lastLog = millis();

    for (;;)
    {
        bool started = false;
        bool stopped = false;

        uint32_t elapsed = 0;
        uint32_t durationS = 0;
        uint16_t ranSeconds = 0;
        uint16_t waterToday = 0;

        SpSource eventSource = SRC_LOCAL;

        char reason[48] = "";

        LOCK();

        uint32_t now = millis();

        bool shouldStop = false;

        // ===== EXPLICIT STOP =====

        if (stopRequested)
        {
            stopRequested = false;
            startRequested = false;

            if (glob_pump_enabled)
            {
                shouldStop = true;

                snprintf(
                    reason,
                    sizeof(reason),
                    "%s",
                    stopReason
                );
            }
        }

        // ===== TIME LIMIT =====

        else if (glob_pump_enabled)
        {
            if (now - pumpStartMs >= pumpDurationMs)
            {
                shouldStop = true;

                snprintf(
                    reason,
                    sizeof(reason),
                    "Hoan tat dot tuoi"
                );
            }
        }

        // ===== START =====

        else if (startRequested)
        {
            startRequested = false;

            activeSource = requestSource;

            pumpDurationMs =
                requestSeconds != 0
                ? (uint32_t)requestSeconds * 1000UL
                : cfg_pump_ms();

            requestSeconds = 0;

            pumpStartMs = millis();

            applyPumpState(true);

            started = true;
            eventSource = activeSource;
            durationS = pumpDurationMs / 1000UL;
        }

        if (shouldStop)
        {
            // Stop relay before logging or communication.

            applyPumpState(false);

            lastStopMs = millis();
            hasStopped = true;

            elapsed = lastStopMs - pumpStartMs;

            ranSeconds =
                (elapsed + 500UL) / 1000UL;

            uint32_t total =
                (uint32_t)glob_water_today_s +
                ranSeconds;

            glob_water_today_s =
                total > 65535UL
                ? 65535U
                : total;

            waterToday = glob_water_today_s;

            glob_last_water_at = time_now();

            stopped = true;
            eventSource = activeSource;
        }

        bool running = glob_pump_enabled;

        UNLOCK();

        // ===== NOTIFY =====

        if (started)
        {
            Serial.printf(
                "[PUMP] START | SOURCE: %s | %lu s\n",
                spSourceName(eventSource),
                (unsigned long)durationS
            );

            buzzer_play(BZ_WATER_MANUAL);

            node_send_event(
                EV_WATER_START,
                eventSource,
                (int32_t)durationS,
                eventSource == SRC_SCHEDULE
                    ? "Tuoi theo lich"
                    : "Tuoi theo yeu cau"
            );

            node_send_state();
        }

        if (stopped)
        {
            Serial.printf(
                "[PUMP] STOP | TIME: %lu ms | REASON: %s\n",
                (unsigned long)elapsed,
                reason
            );

            store_put_u32(
                "waterDay",
                waterToday
            );

            node_send_event(
                EV_WATER_END,
                eventSource,
                ranSeconds,
                reason
            );

            node_send_state();
        }

        if (now - lastLog >= 5000UL)
        {
            lastLog = now;

            Serial.printf(
                "[PUMP] RELAY: %s\n",
                running ? "ON" : "OFF"
            );
        }

        vTaskDelay(
            pdMS_TO_TICKS(PUMP_TASK_MS)
        );
    }
}
