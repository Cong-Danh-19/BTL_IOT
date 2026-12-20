#include "global.h"
#include "door_control.h"
#include "keypad.h"
#include "buzzer.h"
#include "espnow_node.h"
#include "config_store.h"

#include <SPI.h>
#include <MFRC522.h>
#include <cstring>

#include "servo_driver.h"

// =====================================================
// RFID CONFIGURATION
// =====================================================

static const char *VALID_UIDS[] =
{
    "04660207"
};

// =====================================================
// HARDWARE OBJECTS
// =====================================================

static MFRC522 rfid(
    RFID_SS_PIN,
    RFID_RST_PIN
);

static ServoDriver doorServo(
    LEDC_CHANNEL_0
);

// =====================================================
// AUTHENTICATION STATE
// =====================================================

static uint8_t wrongCount = 0;

static uint32_t lockoutUntil = 0;

static uint32_t lockoutDuration = 30000;

static char pinBuf[9] = {0};

static uint8_t pinLen = 0;

static uint32_t pinLastKey = 0;

static bool doorReady = false;

static bool rfidReady = false;

// =====================================================
// CONFIGURATION
// =====================================================

#define ENABLE_KEYPAD 0  // Set to 1 to restore keypad

#define MAX_WRONG_ATTEMPTS 3

#define MAX_LOCKOUT_MS 480000UL

#define PIN_TIMEOUT_MS 15000UL

#define BUTTON_A_ACTIVE LOW

#define BUTTON_DEBOUNCE_MS 30

#define LOCK() \
    xSemaphoreTakeRecursive( \
        xStateMutex, portMAX_DELAY \
    )

#define UNLOCK() \
    xSemaphoreGiveRecursive(xStateMutex)

// =====================================================
// HARDWARE INITIALIZATION
// =====================================================

bool door_hardware_init()
{
    if (doorReady)
    {
        return true;
    }

    Serial.println(
        "[DOOR HW] Setting PWM frequency"
    );

    doorServo.setPeriodHertz(
        DOOR_SERVO_FREQ
    );

    Serial.printf(
        "[DOOR HW] Attaching GPIO%d\n",
        SERVO_DOOR_PIN
    );

    doorServo.attach(
        SERVO_DOOR_PIN,
        DOOR_SERVO_MIN_US,
        DOOR_SERVO_MAX_US
    );

    if (!doorServo.attached())
    {
        Serial.println(
            "[DOOR HW] ERROR: Servo attach failed"
        );

        return false;
    }

    Serial.println(
        "[DOOR HW] Servo attached"
    );

    doorServo.write(
        DOOR_ANGLE_CLOSED
    );

    glob_door_open = false;

    glob_door_close_at = 0;

    doorReady = true;

    Serial.println(
        "[DOOR HW] Initial angle: 0"
    );

    Serial.println(
        "[DOOR HW] READY"
    );

    return true;
}

// =====================================================
// OPEN DOOR
// =====================================================

void door_open(
    SpSource src,
    const char *why
)
{
    LOCK();

    if (!doorReady)
    {
        UNLOCK();

        Serial.println(
            "[DOOR] Cannot open: Servo not ready"
        );

        return;
    }

    // ===== OPEN SERVO =====

    doorServo.write(
        DOOR_ANGLE_OPEN
    );

    glob_door_open = true;

    glob_door_close_at =
        millis() + cfg_door_close_ms();   // cau hinh tu Web (auto_close_seconds)

    UNLOCK();

    Serial.printf(
        "[DOOR] OPEN | %s\n",
        why ? why : ""
    );

    // ===== SELECT BUZZER PATTERN =====

    if (
        why != nullptr &&
        strcmp(
            why,
            "RFID hop le"
        ) == 0
    )
    {
        // RFID feedback is queued by rfidPoll(), independently of servo.
    }
    else if (
        why != nullptr &&
        strcmp(
            why,
            "Button A"
        ) == 0
    )
    {
        // Button A: 4 beeps / 2 seconds

        buzzer_play(BZ_BUTTON_OPEN);
    }
    else
    {
        // Correct PIN: 3 seconds

        buzzer_play(BZ_DOOR_OPEN);
    }

    // ===== EVENT =====

    node_send_event(
        EV_DOOR_OPEN,
        src,
        (int32_t)(cfg_door_close_ms() / 1000UL),
        why ? why : ""
    );

    node_send_state();
}

// =====================================================
// CLOSE DOOR
// =====================================================

void door_close(SpSource src)
{
    LOCK();

    if (!doorReady)
    {
        UNLOCK();

        return;
    }

    bool wasOpen = glob_door_open;

    // ===== CLOSE SERVO =====

    doorServo.write(
        DOOR_ANGLE_CLOSED
    );

    glob_door_open = false;

    glob_door_close_at = 0;

    UNLOCK();

    if (wasOpen)
    {
        Serial.println(
            "[DOOR] CLOSED"
        );

        // ===== CLOSE SOUND: 2 SECONDS =====

        buzzer_play(BZ_DOOR_CLOSE);

        // ===== EVENT =====

        node_send_event(
            EV_DOOR_CLOSED,
            src,
            0,
            "Cua da dong"
        );

        node_send_state();
    }
}

// =====================================================
// PIN AUTHENTICATION FAILURE
// =====================================================

static void authFail(SpSource src)
{
    buzzer_play(BZ_ERROR);

    LOCK();

    wrongCount++;

    uint8_t attempts = wrongCount;

    bool locked = false;

    uint32_t duration = 0;

    // ===== LOCKOUT =====

    if (wrongCount >= MAX_WRONG_ATTEMPTS)
    {
        duration = lockoutDuration;

        glob_lockout = true;

        lockoutUntil =
            millis() + duration;

        wrongCount = 0;

        pinLen = 0;

        memset(
            pinBuf,
            0,
            sizeof(pinBuf)
        );

        // ===== INCREASE LOCKOUT DURATION =====

        if (lockoutDuration < MAX_LOCKOUT_MS)
        {
            lockoutDuration *= 2;

            if (
                lockoutDuration >
                MAX_LOCKOUT_MS
            )
            {
                lockoutDuration =
                    MAX_LOCKOUT_MS;
            }
        }

        locked = true;
    }

    UNLOCK();

    Serial.printf(
        "[DOOR] WRONG PIN | SOURCE: %s | Attempts: %u\n",
        spSourceName(src),
        attempts
    );

    node_send_event(
        EV_PIN_FAIL,
        src,
        attempts,
        "Sai mat khau"
    );

    if (locked)
    {
        Serial.printf(
            "[DOOR] PIN LOCKOUT: %lu seconds\n",
            (unsigned long)(duration / 1000)
        );

        node_send_event(
            EV_LOCKOUT,
            src,
            duration / 1000,
            "Nhap PIN bi khoa tam"
        );
    }

    node_send_state();
}

// =====================================================
// REMOTE OPEN (WEB) WITH PIN
// =====================================================

uint8_t door_open_remote(SpSource src, const char *pin)
{
    char given[sizeof(glob_cfg.pin)] = {0};

    if (pin != nullptr)
    {
        strncpy(given, pin, sizeof(given) - 1);
    }

    LOCK();

    bool servoReady = doorReady;
    bool allowed = glob_cfg.allow_remote_door;
    bool locked = glob_lockout;

    bool valid =
        given[0] != '\0' &&
        strncmp(given, glob_cfg.pin, sizeof(given)) == 0;

    if (servoReady && allowed && !locked && valid)
    {
        wrongCount = 0;

        lockoutDuration = 30000;
    }

    UNLOCK();

    if (!allowed)
    {
        return RS_FORBIDDEN;
    }

    if (locked)
    {
        return RS_LOCKED;
    }

    if (!servoReady)
    {
        return RS_BUSY;
    }

    if (!valid)
    {
        authFail(src);

        return RS_BAD_PIN;
    }

    door_open(
        src,
        src == SRC_COREIOT
            ? "Mo cua tu CoreIoT"
            : "Mo cua tu Web"
    );

    return RS_OK;
}

// =====================================================
// RFID POLLING
// =====================================================

static void rfidPoll()
{
    if (!rfidReady)
    {
        return;
    }

    if (
        !rfid.PICC_IsNewCardPresent() ||
        !rfid.PICC_ReadCardSerial()
    )
    {
        return;
    }

    char uid[21] = {0};

    // ===== READ UID =====

    for (
        byte i = 0;
        i < rfid.uid.size && i < 10;
        i++
    )
    {
        sprintf(
            uid + i * 2,
            "%02X",
            rfid.uid.uidByte[i]
        );
    }

    rfid.PICC_HaltA();

    rfid.PCD_StopCrypto1();

    Serial.printf(
        "[RFID] UID %s\n",
        uid
    );

    // ===== VALIDATE UID =====

    bool valid = false;

    for (auto u : VALID_UIDS)
    {
        if (strcmp(u, uid) == 0)
        {
            valid = true;

            break;
        }
    }

    char text[48];

    snprintf(
        text,
        sizeof(text),
        "UID %s",
        uid
    );

    // ===== ACCESS GRANTED =====

    if (valid)
    {
        Serial.println(
            "[RFID] ACCESS GRANTED"
        );

        buzzer_play(BZ_RFID);

        node_send_event(
            EV_RFID_OK,
            SRC_LOCAL,
            0,
            text
        );

        door_open(
            SRC_LOCAL,
            "RFID hop le"
        );
    }

    // ===== ACCESS DENIED =====

    else
    {
        Serial.println(
            "[RFID] ACCESS DENIED"
        );

        buzzer_play(BZ_RFID_DENIED);

        node_send_event(
            EV_RFID_FAIL,
            SRC_LOCAL,
            0,
            text
        );
    }
}

// =====================================================
// PROCESS KEYPAD
// =====================================================

static void handleKey(char key)
{
    // ===== IMMEDIATE KEY SOUND =====

    buzzer_play(BZ_KEY);

    pinLastKey = millis();

    LOCK();

    bool locked = glob_lockout;

    UNLOCK();

    // ===== LOCKOUT CHECK =====

    if (locked)
    {
        Serial.println(
            "[KEYPAD] Locked"
        );

        return;
    }

    // ===== CLEAR =====

    if (key == 'C')
    {
        pinLen = 0;

        memset(
            pinBuf,
            0,
            sizeof(pinBuf)
        );

        Serial.println(
            "[KEYPAD] CLEAR"
        );

        return;
    }

    // ===== ENTER =====

    if (key == 'E')
    {
        pinBuf[pinLen] = '\0';

        LOCK();

        bool valid =
            pinLen > 0 &&
            strcmp(
                pinBuf,
                glob_cfg.pin
            ) == 0;

        pinLen = 0;

        memset(
            pinBuf,
            0,
            sizeof(pinBuf)
        );

        if (valid)
        {
            wrongCount = 0;

            lockoutDuration = 30000;
        }

        UNLOCK();

        // ===== CORRECT PASSWORD =====

        if (valid)
        {
            Serial.println(
                "[KEYPAD] PIN OK"
            );

            node_send_event(
                EV_PIN_OK,
                SRC_LOCAL,
                0,
                "Mat khau dung"
            );

            door_open(
                SRC_LOCAL,
                "Keypad dung mat khau"
            );
        }

        // ===== WRONG PASSWORD =====

        else
        {
            authFail(SRC_LOCAL);
        }

        return;
    }

    // ===== STORE DIGIT =====

    if (
        key >= '0' &&
        key <= '9'
    )
    {
        if (pinLen >= sizeof(pinBuf) - 1)
        {
            pinLen = 0;

            memset(
                pinBuf,
                0,
                sizeof(pinBuf)
            );

            Serial.println(
                "[KEYPAD] PIN too long"
            );

            authFail(SRC_LOCAL);

            return;
        }

        pinBuf[pinLen++] = key;

        pinBuf[pinLen] = '\0';

        Serial.printf(
            "[KEYPAD] KEY ACCEPTED | Length: %u\n",
            pinLen
        );

        node_send_event(
            EV_KEY,
            SRC_LOCAL,
            pinLen,
            "*"
        );
    }
}

// =====================================================
// RFID INITIALIZATION
// =====================================================

static void initRFID()
{
    Serial.println(
        "[RFID] SPI initialization"
    );

    SPI.begin(
        RFID_SCK_PIN,
        RFID_MISO_PIN,
        RFID_MOSI_PIN,
        RFID_SS_PIN
    );

    rfid.PCD_Init();

    delay(50);

    byte version = rfid.PCD_ReadRegister(
        MFRC522::VersionReg
    );

    Serial.printf(
        "[RFID] Version: 0x%02X\n",
        version
    );

    rfidReady =
        version != 0x00 &&
        version != 0xFF;

    if (rfidReady)
    {
        Serial.println(
            "[RFID] READY"
        );
    }
    else
    {
        Serial.println(
            "[RFID] ERROR: Check wiring"
        );
    }
}

// =====================================================
// DOOR CONTROL TASK
// =====================================================

void door_control_task(void *pvParameters)
{
    (void)pvParameters;

    Serial.printf(
        "[DOOR] Servo status: %s\n",
        doorReady ? "READY" : "ERROR"
    );

    // ===== KEYPAD =====

#if ENABLE_KEYPAD
    keypad_init();

    Serial.println(
        "[DOOR] Keypad initialized"
    );
#else
    Serial.println("[DOOR] Keypad disabled");
#endif

    // ===== BUTTON A =====

    pinMode(
        BUTTON_A_PIN,
        INPUT_PULLUP
    );

    bool buttonCandidate =
        digitalRead(BUTTON_A_PIN) ==
        BUTTON_A_ACTIVE;

    bool buttonStable =
        buttonCandidate;

    uint32_t buttonChangedAt =
        millis();

    // ===== RFID =====

    initRFID();

    uint32_t lastRfid = 0;

    Serial.println(
        "[DOOR] Task ready"
    );

    // =================================================
    // MAIN LOOP
    // =================================================

    for (;;)
    {
        uint32_t now = millis();

        // =============================================
        // KEYPAD
        // =============================================

#if ENABLE_KEYPAD
        char key = keypad_get_key();

        if (key != '\0')
        {
            handleKey(key);
        }

        // ===== PIN TIMEOUT =====

        if (
            pinLen &&
            millis() - pinLastKey >
            PIN_TIMEOUT_MS
        )
        {
            pinLen = 0;

            memset(
                pinBuf,
                0,
                sizeof(pinBuf)
            );

            Serial.println(
                "[KEYPAD] Input timeout"
            );
        }

#endif

        // =============================================
        // BUTTON A
        // =============================================

        bool button =
            digitalRead(BUTTON_A_PIN) ==
            BUTTON_A_ACTIVE;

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
            buttonStable =
                buttonCandidate;

            if (buttonStable)
            {
                LOCK();

                bool isOpen =
                    glob_door_open;

                UNLOCK();

                Serial.println(
                    "[BUTTON A] PRESSED"
                );

                if (isOpen)
                {
                    door_close(
                        SRC_LOCAL
                    );
                }
                else
                {
                    door_open(
                        SRC_LOCAL,
                        "Button A"
                    );
                }
            }
        }

        // =============================================
        // RFID POLLING
        // =============================================

        if (now - lastRfid >= 80)
        {
            lastRfid = now;

            rfidPoll();
        }

        // =============================================
        // AUTO CLOSE + LOCKOUT
        // =============================================

        bool shouldClose = false;

        bool unlocked = false;

        LOCK();

        if (
            glob_door_open &&
            (int32_t)(
                millis() -
                glob_door_close_at
            ) >= 0
        )
        {
            shouldClose = true;
        }

        if (
            glob_lockout &&
            (int32_t)(
                millis() -
                lockoutUntil
            ) >= 0
        )
        {
            glob_lockout = false;

            unlocked = true;
        }

        UNLOCK();

        // ===== AUTO CLOSE =====

        if (shouldClose)
        {
            door_close(
                SRC_AUTO
            );
        }

        // ===== LOCKOUT EXPIRED =====

        if (unlocked)
        {
            Serial.println(
                "[KEYPAD] Unlocked"
            );

            node_send_state();
        }

        // ===== FAST KEYPAD POLLING =====

        vTaskDelay(1);
    }
}