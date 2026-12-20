#include "global.h"
#include "schedule_task.h"
#include "config_store.h"
#include "led_blinky.h"
#include "pump_control.h"
#include "feeder_control.h"

#include <esp_timer.h>
#include <time.h>

// =====================================================
// SYSTEM TIME
// =====================================================

static uint32_t epochBase = 0;

static int64_t baseUs = 0;

// Vietnam UTC+7.

static int32_t tz = 7 * 3600;

// =====================================================
// MUTEX
// =====================================================

#define LOCK() \
    xSemaphoreTakeRecursive(xStateMutex, portMAX_DELAY)

#define UNLOCK() \
    xSemaphoreGiveRecursive(xStateMutex)

// =====================================================
// SET SYSTEM TIME
// Called when Gateway sends valid NTP time.
// =====================================================

void time_set(
    uint32_t epochUtc,
    int32_t tzOffset
)
{
    if (
        epochUtc < 1700000000UL ||
        tzOffset < -43200 ||
        tzOffset > 50400
    )
    {
        Serial.println(
            "[TIME] Invalid synchronization data"
        );

        return;
    }

    LOCK();

    epochBase = epochUtc;

    baseUs = esp_timer_get_time();

    tz = tzOffset;

    UNLOCK();

    Serial.printf(
        "[TIME] Synchronized | Epoch: %lu | TZ: %ld\n",
        (unsigned long)epochUtc,
        (long)tzOffset
    );
}

// =====================================================
// TIME VALIDATION
// =====================================================

bool time_valid()
{
    LOCK();

    bool valid =
        epochBase != 0;

    UNLOCK();

    return valid;
}

// =====================================================
// TIMEZONE API
// =====================================================

int32_t time_tz()
{
    LOCK();

    int32_t value = tz;

    UNLOCK();

    return value;
}

// =====================================================
// CURRENT UNIX TIME
// =====================================================

uint32_t time_now()
{
    LOCK();

    uint32_t value = 0;

    if (epochBase != 0)
    {
        int64_t elapsedUs =
            esp_timer_get_time() - baseUs;

        value =
            epochBase +
            elapsedUs / 1000000LL;
    }

    UNLOCK();

    return value;
}

// =====================================================
// LOCAL TIME API
// =====================================================

bool time_local(struct tm &t)
{
    LOCK();

    uint32_t now = time_now();

    int32_t offset = tz;

    UNLOCK();

    if (now == 0)
    {
        return false;
    }

    time_t local =
        (time_t)(
            (int64_t)now + offset
        );

    return
        gmtime_r(
            &local,
            &t
        ) != nullptr;
}

// =====================================================
// VALIDATE SCHEDULE SLOT
// =====================================================

static bool slotValid(
    const SpSlot &slot
)
{
    return
        slot.enabled &&
        slot.hour < 24 &&
        slot.minute < 60 &&
        (slot.days & 0x7F) != 0;
}

// =====================================================
// CHECK SCHEDULE MATCH
// =====================================================

static bool slotHit(
    const SpSlot &slot,
    const tm &localTime
)
{
    if (!slotValid(slot))
    {
        return false;
    }

    bool correctDay =
        (
            slot.days &
            (1U << localTime.tm_wday)
        ) != 0;

    return
        correctDay &&
        slot.hour == localTime.tm_hour &&
        slot.minute == localTime.tm_min;
}

// =====================================================
// PREVENT DUPLICATE EXECUTION
// =====================================================

static bool claim(
    const char *key,
    uint32_t minute
)
{
    uint32_t previous =
        store_get_u32(
            key,
            0
        );

    if (previous >= minute)
    {
        return false;
    }

    store_put_u32(
        key,
        minute
    );

    return
        store_get_u32(
            key,
            0
        ) == minute;
}

// =====================================================
// DAILY COUNTER MANAGEMENT
// Called with mutex held.
// =====================================================

static void updateDailyCounters(
    uint32_t day,
    uint32_t &today
)
{
    if (day <= today)
    {
        return;
    }

    // First valid time synchronization:
    // Preserve existing counters.

    if (today == 0)
    {
        today = day;

        store_put_u32(
            "dayKey",
            today
        );

        Serial.println(
            "[SCHEDULE] Initial day synchronized"
        );

        return;
    }

    // ===== NEW DAY =====

    glob_feeds_today = 0;

    glob_water_today_s = 0;

    today = day;

    store_put_u32(
        "feedsDay",
        0
    );

    store_put_u32(
        "waterDay",
        0
    );

    store_put_u32(
        "dayKey",
        today
    );

    Serial.println(
        "[SCHEDULE] Daily counters reset"
    );
}

// =====================================================
// DUE SLOT CHECK
// Called with mutex held.
// =====================================================

template <size_t N>
static bool slotsDue(
    const SpSlot (&slots)[N],
    const tm &localTime,
    const char *key,
    uint32_t minute
)
{
    for (const SpSlot &slot : slots)
    {
        if (slotHit(slot, localTime))
        {
            return claim(key, minute);
        }
    }

    return false;
}

// =====================================================
// RUN A DUE ACTION
// Busy / cooldown: retry every second until the limit.
// =====================================================

#define SCHEDULE_RETRY_S 60

static void serviceDue(
    uint8_t &triesLeft,
    const char *name,
    uint8_t (*start)()
)
{
    if (triesLeft == 0)
    {
        return;
    }

    uint8_t reason = start();

    if (reason == RS_OK)
    {
        triesLeft = 0;

        Serial.printf(
            "[SCHEDULE] %s START\n",
            name
        );

        return;
    }

    if (--triesLeft == 0)
    {
        Serial.printf(
            "[SCHEDULE] %s SKIPPED: %s\n",
            name,
            spReasonText(reason)
        );
    }
}

static uint8_t startWatering()
{
    return pump_start(SRC_SCHEDULE, 0);
}

static uint8_t startFeeding()
{
    return feeder_start(SRC_SCHEDULE, true);
}

// =====================================================
// SCHEDULER TASK
// =====================================================

void schedule_task(void *pvParameters)
{
    (void)pvParameters;

    uint32_t today =
        store_get_u32(
            "dayKey",
            0
        );

    uint32_t lastMinute = 0;

    bool waitingLogged = false;

    uint8_t waterTries = 0;

    uint8_t feedTries = 0;

    Serial.println(
        "[SCHEDULE] Task ready"
    );

    Serial.println(
        "[SCHEDULE] Lighting, watering, feeding slots"
    );

    for (;;)
    {
        // ===== CHECK EVERY SECOND =====

        vTaskDelay(
            pdMS_TO_TICKS(1000)
        );

        serviceDue(
            waterTries,
            "WATERING",
            startWatering
        );

        serviceDue(
            feedTries,
            "FEEDING",
            startFeeding
        );

        LOCK();

        uint32_t now = time_now();

        // =============================================
        // WAIT FOR GATEWAY TIME
        // =============================================

        if (now == 0)
        {
            UNLOCK();

            if (!waitingLogged)
            {
                Serial.println(
                    "[SCHEDULE] Waiting for Gateway time"
                );

                waitingLogged = true;
            }

            continue;
        }

        waitingLogged = false;

        // =============================================
        // CONVERT TO LOCAL TIME
        // =============================================

        time_t local =
            (time_t)(
                (int64_t)now + tz
            );

        tm t = {};

        if (
            gmtime_r(
                &local,
                &t
            ) == nullptr
        )
        {
            UNLOCK();

            continue;
        }

        uint32_t day =
            (uint32_t)(
                local / 86400
            );

        uint32_t minute =
            (uint32_t)(
                local / 60
            );

        // =============================================
        // DAILY COUNTERS
        // =============================================

        updateDailyCounters(
            day,
            today
        );

        // =============================================
        // CHECK ONLY ONCE PER MINUTE
        // =============================================

        if (minute == lastMinute)
        {
            UNLOCK();

            continue;
        }

        lastMinute = minute;

        SpConfig cfg = glob_cfg;

        bool turnOn = false;

        bool turnOff = false;

        // =============================================
        // LIGHTING SCHEDULE
        // =============================================

        if (
            cfg.light_mode ==
            MODE_SCHEDULE
        )
        {
            // ON and OFF are independent.
            // OFF takes priority if both match.

            if (
                slotHit(
                    cfg.light_off,
                    t
                )
            )
            {
                turnOff =
                    claim(
                        "lightOff",
                        minute
                    );
            }

            else if (
                slotHit(
                    cfg.light_on,
                    t
                )
            )
            {
                turnOn =
                    claim(
                        "lightOn",
                        minute
                    );
            }
        }

        // =============================================
        // WATERING / FEEDING SCHEDULE
        // Independent of AUTO / MANUAL mode.
        // =============================================

        if (
            slotsDue(
                cfg.water_slots,
                t,
                "waterSlot",
                minute
            )
        )
        {
            waterTries = SCHEDULE_RETRY_S;
        }

        if (
            slotsDue(
                cfg.feed_slots,
                t,
                "feedSlot",
                minute
            )
        )
        {
            feedTries = SCHEDULE_RETRY_S;
        }

        UNLOCK();

        // =============================================
        // EXECUTE LIGHTING COMMAND
        // =============================================

        if (turnOn)
        {
            Serial.printf(
                "[SCHEDULE] LIGHT ON | %02d:%02d\n",
                t.tm_hour,
                t.tm_min
            );

            light_set(
                true,
                SRC_SCHEDULE
            );
        }

        if (turnOff)
        {
            Serial.printf(
                "[SCHEDULE] LIGHT OFF | %02d:%02d\n",
                t.tm_hour,
                t.tm_min
            );

            light_set(
                false,
                SRC_SCHEDULE
            );
        }
    }
}
