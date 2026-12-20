#include "global.h"
#include "task_toogle_boot.h"
#include "config_store.h"

// =====================================================
// FACTORY RESET CONFIGURATION
// =====================================================

#define BOOT_BUTTON_PIN 0

#define HOLD_TIME_MS 5000UL

#define BOOT_POLL_MS 50UL

// =====================================================
// FACTORY RESET
// =====================================================

static void factoryReset()
{
    Serial.println();
    Serial.println("========================================");
    Serial.println("[SYSTEM] FACTORY RESET REQUESTED");
    Serial.println("========================================");

    // =================================================
    // LOCK SYSTEM STATE
    // =================================================

    xSemaphoreTakeRecursive(
        xStateMutex,
        portMAX_DELAY
    );

    // =================================================
    // FORCE PUMP OFF
    // =================================================

    digitalWrite(
        PUMP_GPIO,
        RELAY_OFF
    );

    glob_pump_enabled = false;

    Serial.println("[RESET] Pump: OFF");

    // =================================================
    // TURN OFF BUZZER
    // =================================================

    digitalWrite(
        BUZZER_PIN,
        BUZZER_OFF
    );

    Serial.println("[RESET] Buzzer: OFF");

    // =================================================
    // RESET NVS CONFIGURATION
    // =================================================

    config_reset_default();

    Serial.println(
        "[RESET] NVS reset requested"
    );

    // Do not modify Grove RGB.
    // Do not release the state mutex before restart.
    // Prevent Pump Task from starting again.

    Serial.println(
        "[RESET] Restarting YoloUNO..."
    );

    Serial.flush();

    ESP.restart();

    for (;;)
    {
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
}

// =====================================================
// BOOT BUTTON TASK
// =====================================================

void Task_Toogle_BOOT(void *pvParameters)
{
    (void)pvParameters;

    pinMode(
        BOOT_BUTTON_PIN,
        INPUT_PULLUP
    );

    bool pressed = false;

    // Require button release after startup.
    // Prevent accidental repeated factory reset.

    bool armed = false;

    uint32_t pressedAt = 0;

    Serial.println(
        "[BOOT] Task ready"
    );

    Serial.println(
        "[BOOT] Hold 5 seconds for Factory Reset"
    );

    for (;;)
    {
        bool buttonDown =
            digitalRead(BOOT_BUTTON_PIN) == LOW;

        // =============================================
        // WAIT FOR INITIAL RELEASE
        // =============================================

        if (!armed)
        {
            if (!buttonDown)
            {
                armed = true;
            }

            vTaskDelay(
                pdMS_TO_TICKS(BOOT_POLL_MS)
            );

            continue;
        }

        // =============================================
        // BUTTON PRESSED
        // =============================================

        if (buttonDown)
        {
            if (!pressed)
            {
                pressed = true;

                pressedAt = millis();

                Serial.println(
                    "[BOOT] Button pressed"
                );
            }

            else if (
                millis() - pressedAt
                >= HOLD_TIME_MS
            )
            {
                factoryReset();
            }
        }

        // =============================================
        // BUTTON RELEASED
        // =============================================

        else if (pressed)
        {
            pressed = false;

            Serial.println(
                "[BOOT] Button released"
            );
        }

        vTaskDelay(
            pdMS_TO_TICKS(BOOT_POLL_MS)
        );
    }
}
