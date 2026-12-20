#include "global.h"
#include "pump_control.h"
#include "temp_humi_monitor.h"
#include "buzzer.h"
#include "espnow_node.h"
#include "config_store.h"
#include "schedule_task.h"

#include <math.h>

// =====================================================
// CONFIGURATION
// =====================================================

static constexpr uint8_t AUTO_DRY_CONFIRM =
    PUMP_AUTO_DRY_CONFIRM;

// =====================================================
// MUTEX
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

static bool safetyLatched = false;

// =====================================================
// SOIL CONFIRMATION
// =====================================================

static uint8_t dryCount = 0;
static uint8_t wetCount = 0;

static bool sampleSeen = false;

static uint32_t lastSampleAt = 0;

// =====================================================
// PUMP TIMING
// =====================================================

static uint32_t pumpStartMs = 0;

static uint32_t pumpDurationMs = 0;

static uint32_t lastStopMs = 0;

static bool hasStopped = false;

// =====================================================
// COMMAND SOURCE
// =====================================================

static SpSource requestSource = SRC_LOCAL;

// So giay cua lenh Tuoi ngay (0 = dung pump_burst_s da cau hinh)
static uint16_t requestSeconds = 0;
static uint32_t activeDurationS = 0;

static SpSource activeSource = SRC_AUTO;

static char stopReason[48] = "Dung bom";

// =====================================================
// RELAY DRIVER
// =====================================================

static void applyPumpState(bool enabled)
{
    digitalWrite(
        PUMP_GPIO,

        enabled
        ? RELAY_ON
        : RELAY_OFF
    );

    glob_pump_enabled = enabled;
}

// =====================================================
// SENSOR VALIDATION
// =====================================================

static bool soilDataUsable(
    const SensorSnapshot &data,
    uint32_t now
)
{
    return
        data.soilValid &&

        isfinite(data.soilPercent) &&

        data.soilPercent >= 0.0f &&
        data.soilPercent <= 100.0f &&

        data.soilRaw >= 0 &&
        data.soilRaw <= 4095 &&

        now - data.soilUpdatedAt <=
        PUMP_SENSOR_MAX_AGE_MS;
}

// =====================================================
// RELAY REST TIME
// =====================================================

static bool restCompleted(uint32_t now)
{
    return
        !hasStopped ||

        now - lastStopMs >=
        PUMP_REST_MS;
}

// =====================================================
// SOIL STATE CONFIRMATION
// =====================================================

static void updateSoilState(
    const SensorSnapshot &data,
    bool valid
)
{
    // INVALID ADC

    if (!valid)
    {
        dryCount = 0;
        wetCount = 0;

        sampleSeen = false;

        return;
    }

    // Do not count the same ADC snapshot twice.

    if (
        sampleSeen &&
        data.soilUpdatedAt == lastSampleAt
    )
    {
        return;
    }

    // Reset counts when samples are too far apart.

    if (
        sampleSeen &&

        data.soilUpdatedAt - lastSampleAt >
        PUMP_CONFIRM_MAX_GAP_MS
    )
    {
        dryCount = 0;

        wetCount = 0;
    }

    sampleSeen = true;

    lastSampleAt = data.soilUpdatedAt;

    // ================= DRY ===========================

    if (data.soilPercent < cfg_soil_dry_percent())
    {
        wetCount = 0;

        if (dryCount < AUTO_DRY_CONFIRM)
        {
            dryCount++;
        }
    }

    // ================= WET ===========================

    else if (
        data.soilPercent >=
        cfg_soil_wet_percent()
    )
    {
        dryCount = 0;

        if (
            wetCount <
            PUMP_AUTO_REARM_WET_CONFIRM
        )
        {
            wetCount++;
        }
    }

    // ================= MID ===========================

    else
    {
        dryCount = 0;

        wetCount = 0;
    }
}

// =====================================================
// PUBLIC START REQUEST
// =====================================================

uint8_t pump_start(
    SpSource src,
    uint16_t seconds
)
{
    if (
        src == SRC_AUTO ||
        src == SRC_SCHEDULE
    )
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
// START PUMP
// Called with state mutex held.
// =====================================================

static void beginPump(
    SpSource src,
    const SensorSnapshot &data
)
{
    (void)data;

    activeSource = src;

    // AUTO va Tuoi ngay deu dung pump_duration_sec cau hinh tu Web;
    // Tuoi ngay co the chi dinh so giay rieng (duration_sec).
    pumpDurationMs =
        (src != SRC_AUTO && requestSeconds != 0)
        ? (uint32_t)requestSeconds * 1000UL
        : cfg_pump_ms();

    requestSeconds = 0;

    activeDurationS = pumpDurationMs / 1000UL;

    pumpStartMs = millis();

    applyPumpState(true);
}

// =====================================================
// PUMP CONTROL TASK
// =====================================================

void pump_control_task(void *pvParameters)
{
    (void)pvParameters;

    // ================= SAFE BOOT =====================

    digitalWrite(PUMP_GPIO, RELAY_OFF);

    pinMode(PUMP_GPIO, OUTPUT);

    digitalWrite(PUMP_GPIO, RELAY_OFF);

    LOCK();

    applyPumpState(false);

    ready = true;

    UNLOCK();

    // ================= STARTUP LOG ===================

    Serial.println("[PUMP] Task ready");

    Serial.println(
        "[PUMP] GPIO43 | ACTIVE HIGH"
    );

    Serial.println(
        "[PUMP] AUTO: moisture control, burst = pump_duration_sec"
    );

    Serial.println(
        "[PUMP] ON-DEMAND: pump_duration_sec (or duration_sec)"
    );

    Serial.println(
        "[PUMP] DRY: moisture < soil_threshold"
    );

    Serial.println(
        "[PUMP] WET: moisture >= soil_threshold + 10%"
    );

    uint32_t lastLog = millis();

    // =================================================
    // MAIN LOOP
    // =================================================

    for (;;)
    {
        LOCK();

        SensorSnapshot data =
            sensor_get_snapshot();

        uint32_t now = millis();

        bool valid =
            soilDataUsable(data, now);

        bool started = false;
        bool stopped = false;

        bool stopError = false;
        bool shouldStop = false;

        bool rearmed = false;

        uint32_t elapsed = 0;

        uint16_t ranSeconds = 0;

        uint16_t waterToday = 0;

        SpSource eventSource = SRC_AUTO;

        char reason[48] = "";

        updateSoilState(data, valid);

        // =============================================
        // RE-ARM AFTER STABLE WET DATA
        // =============================================

        if (
            !glob_pump_enabled &&
            !stopRequested &&

            valid &&

            wetCount >=
            PUMP_AUTO_REARM_WET_CONFIRM
        )
        {
            if (safetyLatched)
            {
                safetyLatched = false;

                rearmed = true;
            }
        }

        // =============================================
        // EXPLICIT STOP REQUEST
        // =============================================

        if (stopRequested)
        {
            stopRequested = false;

            startRequested = false;

            safetyLatched = true;

            dryCount = 0;
            wetCount = 0;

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

        // =============================================
        // PUMP RUNNING
        // =============================================

        else if (glob_pump_enabled)
        {
            // ===== TIME LIMIT =====

            if (
                pumpDurationMs != 0 &&

                now - pumpStartMs >=
                pumpDurationMs
            )
            {
                shouldStop = true;

                if (activeSource == SRC_AUTO)
                {
                    safetyLatched = true;

                    stopError = true;
                }

                snprintf(
                    reason,
                    sizeof(reason),

                    activeSource == SRC_AUTO
                    ? "AUTO safety timeout"
                    : "Hoan tat dot tuoi"
                );
            }

            // ===== INVALID SOIL SENSOR =====

            else if (
                activeSource == SRC_AUTO &&
                !valid
            )
            {
                shouldStop = true;

                stopError = true;

                snprintf(
                    reason,
                    sizeof(reason),
                    "Loi cam bien do am dat"
                );
            }

            // ===== WET: STOP IMMEDIATELY =====

            else if (
                activeSource == SRC_AUTO &&

                valid &&

                wetCount >= PUMP_WET_SAMPLES
            )
            {
                shouldStop = true;

                snprintf(
                    reason,
                    sizeof(reason),
                    "Dat da du am"
                );
            }

            // ===== AUTO DISABLED =====

            else if (
                activeSource == SRC_AUTO &&

                glob_cfg.water_mode != MODE_AUTO
            )
            {
                shouldStop = true;

                snprintf(
                    reason,
                    sizeof(reason),
                    "Da tat che do AUTO"
                );
            }
        }

        // =============================================
        // ON-DEMAND WATERING
        // =============================================

        else if (startRequested)
        {
            SpSource src = requestSource;

            startRequested = false;

            if (restCompleted(now))
            {
                beginPump(src, data);

                started = true;

                eventSource = src;
            }
        }

        // =============================================
        // AUTO WATERING
        // =============================================

        else if (
            glob_cfg.water_mode == MODE_AUTO &&

            valid &&

            dryCount >= AUTO_DRY_CONFIRM &&

            !safetyLatched &&

            restCompleted(now)
        )
        {
            beginPump(
                SRC_AUTO,
                data
            );

            started = true;

            eventSource = SRC_AUTO;
        }

        // =============================================
        // STOP PUMP
        // =============================================

        if (
            shouldStop &&
            glob_pump_enabled
        )
        {
            // Stop relay before logging or communication.

            applyPumpState(false);

            uint32_t stoppedAt = millis();

            elapsed =
                stoppedAt - pumpStartMs;

            lastStopMs = stoppedAt;

            hasStopped = true;

            dryCount = 0;
            wetCount = 0;

            eventSource = activeSource;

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
        }

        // =============================================
        // DEBUG SNAPSHOT
        // =============================================

        bool running = glob_pump_enabled;

        bool latched = safetyLatched;

        const int relayLevel =
            digitalRead(PUMP_GPIO);

        uint8_t currentDryCount = dryCount;

        uint8_t currentWetCount = wetCount;

        bool autoMode =
            glob_cfg.water_mode == MODE_AUTO;

        UNLOCK();

        // =============================================
        // RE-ARM EVENT
        // =============================================

        if (rearmed)
        {
            Serial.println(
                "[PUMP] READY FOR NEW DRY CYCLE"
            );
        }

        // =============================================
        // START EVENT
        // =============================================

        if (started)
        {
            bool isAuto =
                eventSource == SRC_AUTO;

            Serial.printf(
                "[PUMP] START | SOURCE: %s"
                " | ADC: %d\n",

                isAuto
                ? "AUTO"
                : "ON-DEMAND",

                valid
                ? data.soilRaw
                : -1
            );

            if (!isAuto)
            {
                buzzer_play(BZ_WATER_MANUAL);
            }

            node_send_event(
                EV_WATER_START,

                eventSource,

                (int32_t)activeDurationS,

                isAuto
                ? "Bat dau tuoi tu dong"
                : "Tuoi theo yeu cau"
            );

            node_send_state();
        }

        // =============================================
        // STOP EVENT
        // =============================================

        if (stopped)
        {
            Serial.printf(
                "[PUMP] STOP | TIME: %lu ms"
                " | REASON: %s\n",

                (unsigned long)elapsed,
                reason
            );

            store_put_u32(
                "waterDay",
                waterToday
            );

            if (
                stopError &&
                eventSource != SRC_AUTO
            )
            {
                buzzer_play(BZ_ERROR);
            }

            node_send_event(
                stopError
                ? EV_WATER_ERROR
                : EV_WATER_END,

                eventSource,

                ranSeconds,

                reason
            );

            node_send_state();
        }

        // =============================================
        // SERIAL MONITOR
        // =============================================

        if (now - lastLog >= 500UL)
        {
            lastLog = now;

            const char *soilState = "INVALID";

            if (valid)
            {
                if (
                    data.soilPercent <
                    cfg_soil_dry_percent()
                )
                {
                    soilState = "DRY";
                }
                else if (
                    data.soilPercent >=
                    cfg_soil_wet_percent()
                )
                {
                    soilState = "WET";
                }
                else
                {
                    soilState = "MID";
                }
            }

            Serial.printf(
                "[PUMP] MODE: %s"
                " | ADC: %d"
                " | MOISTURE: %.1f %%"
                " | SOIL: %s"
                " | DRY: %u/%u"
                " | WET: %u/%u"
                " | REARM: %u/%u"
                " | SAFETY_LOCK: %d"
                " | RELAY: %s"
                " | GPIO43: %s\n",

                autoMode
                ? "AUTO"
                : "MANUAL",

                valid
                ? data.soilRaw
                : -1,

                valid
                ? data.soilPercent
                : NAN,

                soilState,

                (unsigned)currentDryCount,

                (unsigned)AUTO_DRY_CONFIRM,

                (unsigned)(
                    currentWetCount >= PUMP_WET_SAMPLES
                    ? PUMP_WET_SAMPLES
                    : currentWetCount
                ),

                (unsigned)PUMP_WET_SAMPLES,

                (unsigned)currentWetCount,

                (unsigned)PUMP_AUTO_REARM_WET_CONFIRM,

                latched ? 1 : 0,

                running
                ? "ON"
                : "OFF",

                relayLevel == HIGH
                ? "HIGH"
                : "LOW"
            );
        }

        vTaskDelay(
            pdMS_TO_TICKS(PUMP_TASK_MS)
        );
    }
}