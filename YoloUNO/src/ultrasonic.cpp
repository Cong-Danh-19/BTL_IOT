#include "global.h"
#include "ultrasonic.h"
#include "buzzer.h"
#include "espnow_node.h"

#include <atomic>

// =====================================================
// INTERNAL STATE
// =====================================================

enum class UltrasonicState : uint8_t
{
    CLEAR = 0,
    DETECTED,
    UNKNOWN
};

static std::atomic<bool> s_clear(false);

// =====================================================
// PUBLIC API
// =====================================================

void ultrasonic_clear_alert()
{
    s_clear.store(true);
}

// =====================================================
// DISTANCE MEASUREMENT
// =====================================================

static int16_t readDistanceCm()
{
    // Ensure trigger starts LOW.

    digitalWrite(US_TRIG_PIN, LOW);

    delayMicroseconds(3);

    // Send 10 us trigger pulse.

    digitalWrite(US_TRIG_PIN, HIGH);

    delayMicroseconds(10);

    digitalWrite(US_TRIG_PIN, LOW);

    uint32_t duration =
        pulseIn(
            US_ECHO_PIN,
            HIGH,
            US_TIMEOUT_US
        );

    // ===== TIMEOUT =====

    if (duration == 0)
    {
        return -1;
    }

    // ===== VALID RANGE =====

    if (duration < US_MIN_CM * 58UL ||
        duration > US_MAX_CM * 58UL)
    {
        return -1;
    }

    // Round upward to avoid classifying
    // a distance above 10 cm as 10 cm.

    return static_cast<int16_t>(
        (duration + 57UL) / 58UL
    );
}

// =====================================================
// STATE NAME
// =====================================================

static const char *stateName(
    UltrasonicState state
)
{
    switch (state)
    {
        case UltrasonicState::CLEAR:
            return "CLEAR";

        case UltrasonicState::DETECTED:
            return "DETECTED";

        default:
            return "UNKNOWN";
    }
}

// =====================================================
// ULTRASONIC TASK
// =====================================================

void ultrasonic_task(void *pvParameters)
{
    (void)pvParameters;

    // ===== GPIO INITIALIZATION =====

    digitalWrite(US_TRIG_PIN, LOW);

    pinMode(US_TRIG_PIN, OUTPUT);

    pinMode(US_ECHO_PIN, INPUT);

    digitalWrite(US_TRIG_PIN, LOW);

    // ===== INTERNAL STATE =====

    UltrasonicState state =
        UltrasonicState::UNKNOWN;

    uint8_t farCount = 0;

    bool invalidTracking = false;

    uint32_t invalidSince = 0;

    uint32_t lastLog = 0;

    TickType_t lastWake =
        xTaskGetTickCount();

    glob_distance_cm = -1;
    glob_visitor = false;

    Serial.println(
        "[ULTRASONIC] Task ready"
    );

    Serial.println(
        "[ULTRASONIC] Sample: 60 ms"
    );

    Serial.println(
        "[ULTRASONIC] Detect: <= 10 cm"
    );

    Serial.println(
        "[ULTRASONIC] Invalid recovery: 600 ms"
    );

    for (;;)
    {
        // =============================================
        // READ SENSOR
        // =============================================

        int16_t distance =
            readDistanceCm();

        uint32_t now = millis();

        glob_distance_cm = distance;

        // =============================================
        // CLEAR ALERT REQUEST
        // =============================================

        if (s_clear.exchange(false))
        {
            glob_visitor = false;

            // Keep physical detection state.
            // Avoid triggering repeatedly while
            // the same object remains present.

            Serial.println(
                "[ULTRASONIC] Alert cleared"
            );

            node_send_state();
        }

        // =============================================
        // INVALID MEASUREMENT
        // =============================================

        if (distance < 0)
        {
            farCount = 0;

            if (!invalidTracking)
            {
                invalidTracking = true;
                invalidSince = now;
            }

            if (
                now - invalidSince >=
                US_INVALID_RELEASE_MS
            )
            {
                if (
                    state !=
                    UltrasonicState::UNKNOWN
                )
                {
                    state =
                        UltrasonicState::UNKNOWN;

                    glob_visitor = false;

                    Serial.println(
                        "[ULTRASONIC] ECHO LOST"
                        " | STATE: UNKNOWN"
                    );

                    node_send_state();
                }
            }
        }

        // =============================================
        // VALID MEASUREMENT
        // =============================================

        else
        {
            invalidTracking = false;

            // =========================================
            // NEAR OBJECT
            // =========================================

            if (distance <= US_DETECT_CM)
            {
                farCount = 0;

                if (
                    state !=
                    UltrasonicState::DETECTED
                )
                {
                    state =
                        UltrasonicState::DETECTED;

                    glob_visitor = true;

                    Serial.printf(
                        "[ULTRASONIC]"
                        " OBJECT DETECTED: %d cm\n",

                        distance
                    );

                    // Urgent three-beep pattern.

                    buzzer_play(BZ_VISITOR);

                    char message[48];

                    snprintf(
                        message,
                        sizeof(message),

                        "Co vat the truoc cua (%d cm)",

                        distance
                    );

                    node_send_event(
                        EV_VISITOR,
                        SRC_LOCAL,
                        distance,
                        message
                    );

                    node_send_state();
                }
            }

            // =========================================
            // FAR OBJECT
            // =========================================

            else if (distance > US_RELEASE_CM)
            {
                if (
                    farCount <
                    US_CONFIRM_SAMPLES
                )
                {
                    farCount++;
                }

                if (
                    farCount >=
                    US_CONFIRM_SAMPLES
                )
                {
                    bool wasDetected =
                        state ==
                        UltrasonicState::DETECTED;

                    bool stateChanged =
                        state !=
                        UltrasonicState::CLEAR;

                    state =
                        UltrasonicState::CLEAR;

                    glob_visitor = false;

                    if (wasDetected)
                    {
                        Serial.println(
                            "[ULTRASONIC] OBJECT LEFT"
                        );

                        node_send_event(
                            EV_VISITOR_GONE,
                            SRC_LOCAL,
                            0,
                            "Vat the da roi di"
                        );
                    }

                    if (stateChanged)
                    {
                        node_send_state();
                    }
                }
            }

            // =========================================
            // HYSTERESIS REGION: 11 - 12 CM
            // =========================================

            else
            {
                farCount = 0;
            }
        }

        // =============================================
        // SERIAL MONITOR
        // =============================================

        if (now - lastLog >= 1000UL)
        {
            lastLog = now;

            if (distance < 0)
            {
                Serial.printf(
                    "[ULTRASONIC] INVALID"
                    " | STATE: %s\n",

                    stateName(state)
                );
            }
            else
            {
                Serial.printf(
                    "[ULTRASONIC] DIST: %d cm"
                    " | STATE: %s\n",

                    distance,
                    stateName(state)
                );
            }
        }

        // =============================================
        // PERIODIC TASK
        // =============================================

        vTaskDelayUntil(
            &lastWake,
            pdMS_TO_TICKS(US_SAMPLE_MS)
        );
    }
}