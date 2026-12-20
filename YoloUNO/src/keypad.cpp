#include "keypad.h"

// ===== KEY MAPPING =====
static const char KEYMAP[KEYPAD_KEYS] =
    {
        '1', '2', '3', '4',
        '5', '6', 'C', 'E'};

// ===== DEBOUNCE STATE =====
static uint8_t previous = 0;
static uint8_t count = 0;

// ===== INITIALIZATION =====
void keypad_init()
{
    pinMode(KEYPAD_SCL_PIN, OUTPUT);

    digitalWrite(
        KEYPAD_SCL_PIN,
        HIGH);

    pinMode(KEYPAD_SDO_PIN, INPUT);

    Serial.println("[KEYPAD] Ready");
}

// ===== READ RAW KEY DATA =====
uint8_t keypad_read()
{
    uint8_t keys = 0;

    for (
        uint8_t i = 0;
        i < KEYPAD_KEYS;
        i++)
    {
        digitalWrite(
            KEYPAD_SCL_PIN,
            LOW);

        delayMicroseconds(2);

        if (
            digitalRead(KEYPAD_SDO_PIN) == LOW)
        {
            keys |= (1U << i);
        }

        digitalWrite(
            KEYPAD_SCL_PIN,
            HIGH);

        delayMicroseconds(2);
    }

    return keys;
}

// ===== DETECT NEW KEY PRESS =====
char keypad_get_key()
{
    uint8_t keys = keypad_read();

    // ===== IMMEDIATE PRESS DETECTION =====
    uint8_t pressed = keys & ~previous;

    // ===== RELEASE DEBOUNCE =====
    if (keys == 0)
    {
        if (count < 2)
        {
            count++;
        }

        if (count >= 2)
        {
            previous = 0;
        }

        return '\0';
    }

    count = 0;

    // Prevent repeated keys while holding.
    previous |= keys;

    // ===== RETURN NEW KEY =====
    for (
        uint8_t i = 0;
        i < KEYPAD_KEYS;
        i++)
    {
        if (pressed & (1U << i))
        {
            return KEYMAP[i];
        }
    }

    return '\0';
}