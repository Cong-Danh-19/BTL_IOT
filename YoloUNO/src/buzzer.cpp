#include "global.h"
#include "buzzer.h"

// =====================================================
// FREERTOS QUEUES
// =====================================================

static QueueHandle_t xBuzzQueue = nullptr;
static QueueHandle_t urgentQueue = nullptr;
static QueueHandle_t rfidQueue = nullptr;

static bool isRFID(BuzzPattern p)
{
    return p == BZ_RFID || p == BZ_RFID_DENIED;
}

// =====================================================
// GPIO CONTROL
// =====================================================

static void buzzWrite(bool on)
{
    digitalWrite(
        BUZZER_PIN,
        on ? BUZZER_ON : BUZZER_OFF
    );
}

// =====================================================
// BUZZER PATTERNS
// =====================================================

static void shape(
    BuzzPattern p,
    uint8_t &n,
    uint16_t &on,
    uint16_t &off
)
{
    switch (p)
    {
        // ===== KEYPAD =====
        case BZ_KEY:
            n = 1;
            on = BUZZER_KEY_MS;
            off = 0;
            break;

        // ===== RFID: 2 BEEPS / 1 SECOND =====
        case BZ_RFID:
            n = 2;
            on = 200;
            off = 300;
            break;

        // ===== CORRECT PIN: 3 SECONDS =====
        case BZ_DOOR_OPEN:
            n = 1;
            on = 3000;
            off = 0;
            break;

        // ===== BUTTON A: 4 BEEPS / 2 SECONDS =====
        case BZ_BUTTON_OPEN:
            n = 4;
            on = 350;
            off = 150;
            break;

        // ===== DOOR CLOSE: 2 SECONDS =====
        case BZ_DOOR_CLOSE:
            n = 1;
            on = 2000;
            off = 0;
            break;

        // ===== ULTRASONIC: 3 BEEPS / 1 SECOND =====
        case BZ_VISITOR:
            n = 3;
            on = 200;
            off = 100;
            break;

        // ===== AUTO WATERING START =====
        case BZ_WATER_START:
            n = 3;
            on = 200;
            off = 200;
            break;

        // ===== WATERING COMPLETE =====
        case BZ_WATER_END:
            n = 2;
            on = 200;
            off = 200;
            break;

        // ===== FISH FEEDER =====
        case BZ_FEED:
            n = 4;
            on = 150;
            off = 150;
            break;

        // ===== MANUAL WATERING =====
        case BZ_WATER_MANUAL:
            n = 2;
            on = 300;
            off = 400;
            break;

        // ===== ERROR =====
        case BZ_RFID_DENIED:
        case BZ_ERROR:
        default:
            n = 2;
            on = 80;
            off = 80;
            break;
    }
}

// =====================================================
// URGENT ALERT
// =====================================================

static bool isUrgent(BuzzPattern p)
{
    return p == BZ_VISITOR;
}

// =====================================================
// PUBLIC API
// =====================================================

void buzzer_play(BuzzPattern p)
{
    if (!xBuzzQueue || !urgentQueue || !rfidQueue)
    {
        return;
    }

    if (isUrgent(p))
    {
        xQueueOverwrite(
            urgentQueue,
            &p
        );
    }
    else if (isRFID(p))
    {
        if (xQueueSend(rfidQueue, &p, 0) == pdPASS)
            Serial.println("[BUZZER] RFID queued");
        else
            Serial.println("[BUZZER] RFID queue full");
    }
    else if (
        xQueueSend(
            xBuzzQueue,
            &p,
            0
        ) != pdPASS
    )
    {
        Serial.println(
            "[BUZZER] Queue full"
        );
    }
}

// =====================================================
// INTERRUPTIBLE SOUND TIMING
// =====================================================

static bool waitSound(
    uint32_t ms,
    bool interruptible,
    BuzzPattern &next
)
{
    uint32_t start = millis();

    while (millis() - start < ms)
    {
        if (
            interruptible &&
            xQueueReceive(
                urgentQueue,
                &next,
                0
            ) == pdTRUE
        )
        {
            return false;
        }

        vTaskDelay(1);
    }

    return true;
}

// =====================================================
// BUZZER TASK
// =====================================================

void buzzer_task(void *pvParameters)
{
    (void)pvParameters;

    // ===== SAFE OUTPUT =====

    digitalWrite(
        BUZZER_PIN,
        BUZZER_OFF
    );

    pinMode(
        BUZZER_PIN,
        OUTPUT
    );

    buzzWrite(false);

    // ===== CREATE QUEUES =====

    xBuzzQueue = xQueueCreate(
        BUZZER_QUEUE_LENGTH,
        sizeof(BuzzPattern)
    );

    urgentQueue = xQueueCreate(
        1,
        sizeof(BuzzPattern)
    );

    rfidQueue = xQueueCreate(8, sizeof(BuzzPattern));

    if (!xBuzzQueue || !urgentQueue || !rfidQueue)
    {
        Serial.println(
            "[BUZZER] Queue init failed"
        );

        buzzWrite(false);

        vTaskDelete(nullptr);

        return;
    }

    Serial.println("[BUZZER] Task ready");

    BuzzPattern p, next;

    bool pending = false;

    // ===== MAIN LOOP =====

    for (;;)
    {
        if (
            !pending &&
            xQueueReceive(
                urgentQueue,
                &p,
                0
            ) != pdTRUE &&
            xQueueReceive(rfidQueue, &p, 0) != pdTRUE &&
            xQueueReceive(
                xBuzzQueue,
                &p,
                1
            ) != pdTRUE
        )
        {
            continue;
        }

        pending = false;

        uint8_t n;

        uint16_t on;
        uint16_t off;

        shape(
            p,
            n,
            on,
            off
        );

        if (isRFID(p))
            Serial.println("[BUZZER] RFID playing");

        // ===== PLAY PATTERN =====

        for (uint8_t i = 0; i < n; ++i)
        {
            buzzWrite(true);

            bool complete = waitSound(
                on,
                !isUrgent(p),
                next
            );

            buzzWrite(false);

            if (
                !complete ||
                (
                    i + 1 < n &&
                    !waitSound(
                        off,
                        !isUrgent(p),
                        next
                    )
                )
            )
            {
                // Visitor retains priority; replay interrupted RFID afterwards.
                if (isRFID(p))
                {
                    if (xQueueSendToFront(rfidQueue, &p, 0) != pdPASS)
                        Serial.println("[BUZZER] RFID replay queue full");
                }
                p = next;

                pending = true;

                break;
            }
        }

        // ===== PATTERN SEPARATION =====

        if (
            !pending &&
            !waitSound(
                30,
                true,
                next
            )
        )
        {
            p = next;

            pending = true;
        }
    }
}