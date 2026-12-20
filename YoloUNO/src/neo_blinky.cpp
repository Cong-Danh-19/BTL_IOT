#include "global.h"
#include "neo_blinky.h"
#include "espnow_node.h"

static Adafruit_NeoPixel strip(
    LED_COUNT,
    NEO_PIN,
    NEO_GRB + NEO_KHZ800
);

void neo_blinky(void *pvParameters)
{
    (void)pvParameters;

    strip.begin();

    strip.setBrightness(40);

    strip.clear();

    strip.show();

    bool blink = false;

    Serial.println(
        "[NEO] Status LED ready"
    );

    for (;;)
    {
        blink = !blink;

        xSemaphoreTakeRecursive(
            xStateMutex,
            portMAX_DELAY
        );

        bool locked = glob_lockout;

        bool visitor = glob_visitor;

        bool pumping = glob_pump_enabled;

        xSemaphoreGiveRecursive(
            xStateMutex
        );

        bool connected =
            node_is_linked();

        uint32_t color = 0;

        // ===== LOCKOUT =====

        if (locked)
        {
            color = strip.Color(
                160, 0, 255
            );
        }

        // ===== VISITOR =====

        else if (visitor)
        {
            color = strip.Color(
                255, 180, 0
            );
        }

        // ===== WATER PUMP =====

        else if (pumping)
        {
            color = strip.Color(
                0, 80, 255
            );
        }

        // ===== GATEWAY LINKED =====

        else if (connected)
        {
            color = strip.Color(
                0, 255, 0
            );
        }

        // ===== GATEWAY OFFLINE =====

        else
        {
            color = blink
                ? strip.Color(255, 0, 0)
                : 0;
        }

        strip.setPixelColor(
            0,
            color
        );

        strip.show();

        vTaskDelay(
            pdMS_TO_TICKS(400)
        );
    }
}