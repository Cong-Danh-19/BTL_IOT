#include "global.h"
#include "led_blinky.h"
#include "espnow_node.h"
#include <Adafruit_NeoPixel.h>

// ===== GROVE RGB LED =====
static Adafruit_NeoPixel rgb(
    RGB_LED_COUNT,
    RGB_LED_PIN,
    NEO_GRB + NEO_KHZ800
);

// ===== COLOR TABLE =====
static const uint8_t colors[8][3] =
{
    {255, 180, 100},  // Warm White
    {255,   0,   0},  // Red
    {  0, 255,   0},  // Green
    {  0,   0, 255},  // Blue
    {255, 255,   0},  // Yellow
    {160,   0, 255},  // Purple
    {  0, 255, 255},  // Cyan
    {255, 255, 255}   // White
};

static const char *colorNames[] =
{
    "Warm White",
    "Red",
    "Green",
    "Blue",
    "Yellow",
    "Purple",
    "Cyan",
    "White"
};

// ===== LOCAL STATE =====
static uint8_t colorIndex = 0;
static bool rgbReady = false;

#define BUTTON_B_ACTIVE HIGH
#define BUTTON_DEBOUNCE_MS 30
#define TOUCH_RELEASE_MS 30

// ===== UPDATE PHYSICAL LED =====
static void applyLight()
{
    if (!rgbReady)
        return;

    if (glob_light_on)
    {
        uint32_t color = rgb.Color(
            colors[colorIndex][0],
            colors[colorIndex][1],
            colors[colorIndex][2]
        );

        for (
            uint8_t i = 0;
            i < RGB_LED_COUNT;
            i++
        )
        {
            rgb.setPixelColor(i, color);
        }
    }
    else
    {
        rgb.clear();
    }

    rgb.show();
}

// ===== LIGHT ON / OFF =====
void light_set(bool on, SpSource src)
{
    xSemaphoreTakeRecursive(
        xStateMutex,
        portMAX_DELAY
    );

    bool changed = (on != glob_light_on);

    glob_light_on = on;

    applyLight();

    xSemaphoreGiveRecursive(xStateMutex);

    if (changed)
    {
        node_send_event(
            EV_LIGHT,
            src,
            on,
            on ? "Den ON" : "Den OFF"
        );

        node_send_state();
    }
}

// ===== CHANGE COLOR =====
void light_next_color()
{
    xSemaphoreTakeRecursive(
        xStateMutex,
        portMAX_DELAY
    );

    colorIndex =
        (colorIndex + 1) % RGB_COLOR_COUNT;

    applyLight();

    Serial.printf(
        "[LIGHT] COLOR: %s | STATE: %s\n",
        colorNames[colorIndex],
        glob_light_on ? "ON" : "OFF"
    );

    xSemaphoreGiveRecursive(xStateMutex);
}

// ===== LIGHTING TASK =====
void led_blinky(void *pvParameters)
{
    (void)pvParameters;

    pinMode(TOUCH_PIN, INPUT);
    pinMode(BUTTON_B_PIN, INPUT);

    xSemaphoreTakeRecursive(
        xStateMutex,
        portMAX_DELAY
    );

    rgb.begin();
    rgb.setBrightness(GROVE_RGB_BRIGHTNESS);

    rgbReady = true;

    applyLight();

    xSemaphoreGiveRecursive(xStateMutex);

    bool touchLatched =
        digitalRead(TOUCH_PIN) == TOUCH_ACTIVE;

    bool releasePending = false;

    uint32_t releaseStart = 0;

    bool buttonCandidate =
        digitalRead(BUTTON_B_PIN) ==
        BUTTON_B_ACTIVE;

    bool buttonStable = buttonCandidate;

    uint32_t buttonChangedAt = millis();

    Serial.println("[LIGHT] Task ready");

    for (;;)
    {
        uint32_t now = millis();

        // ===== TOUCH MINI =====
        bool touch =
            digitalRead(TOUCH_PIN) ==
            TOUCH_ACTIVE;

        if (touch)
        {
            releasePending = false;

            if (!touchLatched)
            {
                touchLatched = true;

                xSemaphoreTakeRecursive(
                    xStateMutex,
                    portMAX_DELAY
                );

                light_set(
                    !glob_light_on,
                    SRC_LOCAL
                );

                xSemaphoreGiveRecursive(
                    xStateMutex
                );
            }
        }
        else if (touchLatched)
        {
            if (!releasePending)
            {
                releasePending = true;
                releaseStart = now;
            }
            else if (
                now - releaseStart >=
                TOUCH_RELEASE_MS
            )
            {
                touchLatched = false;
                releasePending = false;
            }
        }

        // ===== BUTTON B =====
        bool button =
            digitalRead(BUTTON_B_PIN) ==
            BUTTON_B_ACTIVE;

        if (button != buttonCandidate)
        {
            buttonCandidate = button;
            buttonChangedAt = now;
        }

        if (
            buttonCandidate != buttonStable &&
            now - buttonChangedAt >=
            BUTTON_DEBOUNCE_MS
        )
        {
            buttonStable = buttonCandidate;

            if (buttonStable)
            {
                light_next_color();
            }
        }

        vTaskDelay(
            pdMS_TO_TICKS(5)
                ? pdMS_TO_TICKS(5)
                : 1
        );
    }
}