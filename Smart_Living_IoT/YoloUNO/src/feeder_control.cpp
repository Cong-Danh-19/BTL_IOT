#include "global.h"
#include "feeder_control.h"
#include "servo_driver.h"
#include "buzzer.h"
#include "espnow_node.h"
#include "config_store.h"
#include "schedule_task.h"

// =====================================================
// MUTEX
// =====================================================

#define LOCK() \
    xSemaphoreTakeRecursive(xStateMutex, portMAX_DELAY)

#define UNLOCK() \
    xSemaphoreGiveRecursive(xStateMutex)

// =====================================================
// HARDWARE
// =====================================================

static ServoDriver feedServo(LEDC_CHANNEL_1);

// =====================================================
// INTERNAL STATE
// =====================================================

static bool hardwareReady = false;
static bool ready = false;

static bool hasFed = false;
static bool startRequested = false;

static uint32_t lastFeedMs = 0;
static uint32_t feedStartMs = 0;
static uint32_t nextAutoMs = 0;

static SpSource requestSource = SRC_LOCAL;
static SpSource activeSource = SRC_AUTO;

// =====================================================
// HARDWARE INITIALIZATION
// =====================================================

bool feeder_hardware_init()
{
    if (hardwareReady)
    {
        return true;
    }

    Serial.println(
        "[FEEDER HW] Setting PWM frequency"
    );

    feedServo.setPeriodHertz(
        FEED_SERVO_FREQ
    );

    Serial.printf(
        "[FEEDER HW] Attaching GPIO%d\n",
        SERVO_FEED_PIN
    );

    feedServo.attach(
        SERVO_FEED_PIN,
        FEED_SERVO_MIN_US,
        FEED_SERVO_MAX_US
    );

    if (!feedServo.attached())
    {
        Serial.println(
            "[FEEDER HW] ERROR: Servo attach failed"
        );

        return false;
    }

    // ===== SAFE INITIAL POSITION =====

    feedServo.write(
        FEED_REST_ANGLE
    );

    glob_feeding = false;

    hardwareReady = true;

    Serial.println(
        "[FEEDER HW] Initial angle: 0"
    );

    Serial.println(
        "[FEEDER HW] READY"
    );

    return true;
}

// =====================================================
// INTERNAL COUNTDOWN
// Must be called with mutex held.
// =====================================================

static uint32_t countdownInternal()
{
    if (!ready)
    {
        return 0;
    }

    if (glob_cfg.feed_mode != MODE_AUTO)
    {
        return 0;
    }

    int32_t remaining =
        (int32_t)(
            nextAutoMs - millis()
        );

    return remaining > 0
        ? (uint32_t)remaining
        : 0;
}

// =====================================================
// PUBLIC COUNTDOWN API
// =====================================================

uint32_t feeder_countdown_ms()
{
    LOCK();

    uint32_t remaining =
        countdownInternal();

    UNLOCK();

    return remaining;
}

// =====================================================
// SNAPSHOT API
// =====================================================

FeederSnapshot feeder_get_snapshot()
{
    LOCK();

    FeederSnapshot data = {};

    data.ready = ready;

    data.feeding = glob_feeding;

    data.hasFed = hasFed;

    data.source = activeSource;

    data.lastFeedMs = lastFeedMs;

    data.nextAutoMs = nextAutoMs;

    data.countdownMs =
        countdownInternal();

    UNLOCK();

    return data;
}

// =====================================================
// NEXT AUTOMATIC FEEDING UNIX TIMESTAMP
// =====================================================

uint32_t feeder_next_at()
{
    LOCK();

    uint32_t result = 0;

    if (
        ready &&
        glob_cfg.feed_mode == MODE_AUTO &&
        time_valid()
    )
    {
        uint32_t remaining =
            countdownInternal();

        result =
            time_now() +
            (remaining + 999UL) / 1000UL;
    }

    UNLOCK();

    return result;
}

// =====================================================
// PUBLIC ON-DEMAND REQUEST
// =====================================================

uint8_t feeder_start(
    SpSource src,
    bool fromSchedule
)
{
    // AUTO feeding is owned by Feeder Task.
    // Wall-clock slots come from schedule_task (SRC_SCHEDULE).

    if (
        src == SRC_AUTO ||
        fromSchedule != (src == SRC_SCHEDULE)
    )
    {
        return RS_BAD_ARG;
    }

    LOCK();

    if (
        !ready ||
        glob_feeding ||
        startRequested
    )
    {
        UNLOCK();

        return RS_BUSY;
    }

    // MANUAL: nghỉ theo feed_cooldown_sec từ Web.
    // AUTO: feed_cooldown_sec cũng là chu kỳ AUTO, nếu dùng làm thời gian
    // nghỉ thì lệnh tay luôn bị từ chối -> chỉ chặn FEED_MANUAL_GAP_MS.
    uint32_t gapMs = cfg_feed_interval_ms();

    if (
        glob_cfg.feed_mode == MODE_AUTO &&
        gapMs > FEED_MANUAL_GAP_MS
    )
    {
        gapMs = FEED_MANUAL_GAP_MS;
    }

    if (
        hasFed &&
        millis() - lastFeedMs < gapMs
    )
    {
        UNLOCK();

        return RS_COOLDOWN;
    }

    requestSource = src;

    startRequested = true;

    UNLOCK();

    Serial.println(
        "[FEEDER] On-demand request accepted"
    );

    return RS_OK;
}

// =====================================================
// BEGIN FEEDING
// Called with state mutex held.
// =====================================================

static void beginFeeding(SpSource src)
{
    activeSource = src;

    feedStartMs = millis();

    glob_feeding = true;
}

// =====================================================
// FEEDER TASK
// =====================================================

void feeder_control_task(void *pvParameters)
{
    (void)pvParameters;

    if (!hardwareReady)
    {
        Serial.println(
            "[FEEDER] ERROR: Hardware not ready"
        );

        vTaskDelete(nullptr);

        return;
    }

    // ===== INITIAL STATE =====

    LOCK();

    glob_feeding = false;

    nextAutoMs =
        millis() + cfg_feed_interval_ms();

    ready = true;

    UNLOCK();

    Serial.println(
        "[FEEDER] Task ready"
    );

    Serial.printf(
        "[FEEDER] AUTO interval / cooldown: %lu seconds\n",
        (unsigned long)(
            cfg_feed_interval_ms() / 1000UL
        )
    );

    Serial.printf(
        "[FEEDER] Duration: %lu seconds\n",
        (unsigned long)(
            FEED_DURATION_MS / 1000UL
        )
    );

    uint32_t lastLog = millis();

    // =================================================
    // MAIN LOOP
    // =================================================

    for (;;)
    {
        uint32_t now = millis();

        bool started = false;

        bool completed = false;

        bool autoSkipped = false;

        SpSource startedSource = SRC_AUTO;

        // =============================================
        // UPDATE STATE
        // =============================================

        LOCK();

        bool autoDue =
            (int32_t)(
                now - nextAutoMs
            ) >= 0;

        // ===== INDEPENDENT AUTO TIMELINE =====

        if (autoDue)
        {
            uint32_t late =
                now - nextAutoMs;

            // Chu kỳ AUTO = feed_cooldown_sec cấu hình từ Web
            uint32_t intervalMs =
                cfg_feed_interval_ms();

            uint32_t periods =
                late / intervalMs + 1;

            nextAutoMs +=
                periods * intervalMs;
        }

        // =============================================
        // FEEDING IN PROGRESS
        // =============================================

        if (glob_feeding)
        {
            if (
                autoDue &&
                glob_cfg.feed_mode == MODE_AUTO
            )
            {
                autoSkipped = true;
            }

            if (
                now - feedStartMs >=
                FEED_DURATION_MS
            )
            {
                completed = true;
            }
        }

        // =============================================
        // ON-DEMAND FEEDING
        // =============================================

        else if (startRequested)
        {
            SpSource source =
                requestSource;

            startRequested = false;

            beginFeeding(source);

            started = true;

            startedSource = source;

            if (
                autoDue &&
                glob_cfg.feed_mode == MODE_AUTO
            )
            {
                autoSkipped = true;
            }
        }

        // =============================================
        // AUTOMATIC FEEDING
        // =============================================

        else if (
            autoDue &&
            glob_cfg.feed_mode == MODE_AUTO
        )
        {
            beginFeeding(SRC_AUTO);

            started = true;

            startedSource = SRC_AUTO;
        }

        UNLOCK();

        // =============================================
        // SERVO START
        // =============================================

        if (started)
        {
            feedServo.write(
                FEED_WORK_ANGLE
            );

            LOCK();

            feedStartMs = millis();

            lastFeedMs = feedStartMs;

            hasFed = true;

            uint32_t epoch = time_now();

            if (epoch != 0)
            {
                glob_last_feed_at = epoch;
            }

            // Current protocol uses uint8_t.
            // Saturate instead of overflowing.

            if (glob_feeds_today < 255)
            {
                glob_feeds_today++;
            }

            uint8_t feedsToday =
                glob_feeds_today;

            UNLOCK();

            Serial.printf(
                "[FEEDER] START | SOURCE: %s\n",
                startedSource == SRC_AUTO
                    ? "AUTO"
                    : startedSource == SRC_SCHEDULE
                        ? "SCHEDULE"
                        : "ON-DEMAND"
            );

            Serial.printf(
                "[FEEDER] ANGLE: %d\n",
                FEED_WORK_ANGLE
            );

            Serial.printf(
                "[FEEDER] FEEDS TODAY: %u\n",
                feedsToday
            );

            buzzer_play(BZ_FEED);

            node_send_event(
                EV_FEED,
                startedSource,
                feedsToday,
                "Bat dau cho ca an"
            );

            node_send_state();
        }

        // =============================================
        // SERVO RETURN
        // =============================================

        if (completed)
        {
            // Return servo before writing NVS.

            feedServo.write(
                FEED_REST_ANGLE
            );

            LOCK();

            glob_feeding = false;

            // Persist current counters under the
            // same mutex used by Scheduler.

            if (glob_last_feed_at != 0)
            {
                store_put_u32(
                    "lastFeed",
                    glob_last_feed_at
                );
            }

            store_put_u32(
                "feedsDay",
                glob_feeds_today
            );

            UNLOCK();

            Serial.printf(
                "[FEEDER] ANGLE: %d\n",
                FEED_REST_ANGLE
            );

            Serial.println(
                "[FEEDER] COMPLETE"
            );

            node_send_state();
        }

        // =============================================
        // OVERLAPPING AUTO REQUEST
        // =============================================

        if (autoSkipped)
        {
            Serial.println(
                "[FEEDER] AUTO SKIPPED: overlapping request"
            );
        }

        // =============================================
        // PERIODIC LOG
        // =============================================

        if (millis() - lastLog >= 5000UL)
        {
            lastLog = millis();

            FeederSnapshot data =
                feeder_get_snapshot();

            LOCK();

            bool autoMode =
                glob_cfg.feed_mode == MODE_AUTO;

            UNLOCK();

            if (autoMode)
            {
                Serial.printf(
                    "[FEEDER] STATE: %s | NEXT AUTO: %lu s\n",
                    data.feeding
                        ? "FEEDING"
                        : "IDLE",
                    (unsigned long)(
                        (data.countdownMs + 999UL)
                        / 1000UL
                    )
                );
            }
            else
            {
                Serial.printf(
                    "[FEEDER] STATE: %s | MODE: MANUAL\n",
                    data.feeding
                        ? "FEEDING"
                        : "IDLE"
                );
            }
        }

        vTaskDelay(
            pdMS_TO_TICKS(FEED_TASK_MS)
        );
    }
}