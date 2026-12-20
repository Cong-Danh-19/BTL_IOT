#include "global.h"
#include "config_store.h"
#include "buzzer.h"
#include "door_control.h"
#include "led_blinky.h"
#include "neo_blinky.h"
#include "ultrasonic.h"
#include "temp_humi_monitor.h"
#include "pump_control.h"
#include "feeder_control.h"
#include "schedule_task.h"
#include "espnow_node.h"
#include "task_toogle_boot.h"

#include <math.h>

// =====================================================
// SMART LIVING IoT
// YOLOUNO ESP32-S3
// FINAL DEMO SYSTEM
// =====================================================

static_assert(
    PUMP_GPIO == 43,
    "Expected relay on D1/GPIO43"
);

static_assert(
    RELAY_ON == HIGH && RELAY_OFF == LOW,
    "Set relay Active HIGH in global.h"
);

static_assert(
    SOIL_MOISTURE_PIN == 1,
    "Expected Soil A0/GPIO1"
);

static_assert(
    SOIL_MOISTURE_PIN != TOUCH_PIN,
    "Soil and Touch GPIO conflict"
);

// =====================================================
// SYSTEM CONFIGURATION
// =====================================================

#define ENABLE_ESPNOW       1
#define ENABLE_DOOR_SERVO   1
#define ENABLE_FEED_SERVO   1

#define SERIAL_BAUD_RATE       115200

#define SYSTEM_LOG_INTERVAL_MS 5000UL
#define MAIN_LOOP_DELAY_MS      100UL
#define TASK_INIT_DELAY_MS      300UL

#define USB_BOOT_WAIT_SEC 5

// =====================================================
// SYSTEM STATE
// =====================================================

static bool systemReady = false;

static bool doorHardwareReady = false;

static bool feederHardwareReady = false;

static bool espnowTaskCreated = false;

static uint8_t taskCreatedCount = 0;

static uint8_t taskFailedCount = 0;

static uint32_t lastSystemLog = 0;

// =====================================================
// SYSTEM SNAPSHOT
// =====================================================

struct SystemSnapshot
{
    bool doorOpen;
    bool lightOn;
    bool pumpRunning;

    int relayLevel;

    bool feederRunning;
    bool visitorDetected;
    bool lockout;

    int16_t distanceCm;

    uint8_t lightMode;
    uint8_t waterMode;
    uint8_t feedMode;

    uint16_t waterToday;

    uint8_t feedsToday;
};

// =====================================================
// SERIAL HELPERS
// =====================================================

static void printSeparator()
{
    Serial.println(
        "=================================================="
    );
}

static void printSection(const char *name)
{
    Serial.println();

    printSeparator();

    Serial.println(name);

    printSeparator();
}

static const char *onOff(bool state)
{
    return state ? "ON" : "OFF";
}

static const char *yesNo(bool state)
{
    return state ? "YES" : "NO";
}

static const char *modeToString(uint8_t mode)
{
    switch (mode)
    {
        case MODE_MANUAL:
            return "MANUAL";

        case MODE_AUTO:
            return "AUTO";

        case MODE_SCHEDULE:
            return "SCHEDULE";

        default:
            return "UNKNOWN";
    }
}

// =====================================================
// SAFE HARDWARE INITIALIZATION
// =====================================================

static void initSafeOutputs()
{
    // ================= PUMP OFF ======================

    digitalWrite(PUMP_GPIO, RELAY_OFF);

    pinMode(PUMP_GPIO, OUTPUT);

    digitalWrite(PUMP_GPIO, RELAY_OFF);

    // ================= BUZZER OFF ====================

    digitalWrite(BUZZER_PIN, BUZZER_OFF);

    pinMode(BUZZER_PIN, OUTPUT);

    digitalWrite(BUZZER_PIN, BUZZER_OFF);

    // ================= ULTRASONIC ====================

    pinMode(US_TRIG_PIN, OUTPUT);

    digitalWrite(US_TRIG_PIN, LOW);

    pinMode(US_ECHO_PIN, INPUT);

    // ================= TOUCH =========================

    pinMode(TOUCH_PIN, INPUT);

    // ================= SOIL ==========================

    pinMode(SOIL_MOISTURE_PIN, INPUT);

    analogReadResolution(12);

    analogSetPinAttenuation(
        SOIL_MOISTURE_PIN,
        ADC_11db
    );
}

// =====================================================
// CREATE FREERTOS TASK
// =====================================================

static bool startTask(
    TaskFunction_t task,
    const char *name,
    uint32_t stackSize,
    UBaseType_t priority
)
{
    Serial.printf(
        "[TASK] Starting %-15s ...\n",
        name
    );

    BaseType_t result =
        xTaskCreate(
            task,
            name,
            stackSize,
            nullptr,
            priority,
            nullptr
        );

    if (result != pdPASS)
    {
        taskFailedCount++;

        Serial.printf(
            "[TASK] %-15s : FAIL\n",
            name
        );

        return false;
    }

    taskCreatedCount++;

    Serial.printf(
        "[TASK] %-15s : CREATED"
        " | Stack: %lu"
        " | Priority: %u\n",

        name,
        (unsigned long)stackSize,
        (unsigned int)priority
    );

    delay(TASK_INIT_DELAY_MS);

    return true;
}

// =====================================================
// ESP-NOW STATUS
// =====================================================

static const char *getEspnowStatus()
{
#if ENABLE_ESPNOW

    if (!espnowTaskCreated)
    {
        return "TASK FAILED";
    }

    if (!node_is_ready())
    {
        return "INITIALIZING";
    }

    return "READY";

#else

    return "DISABLED";

#endif
}

// =====================================================
// GATEWAY STATUS
// =====================================================

static const char *getGatewayStatus()
{
#if ENABLE_ESPNOW

    return node_is_linked()
        ? "LINKED"
        : "OFFLINE";

#else

    return "DISABLED";

#endif
}

// =====================================================
// SYSTEM SNAPSHOT
// =====================================================

static SystemSnapshot getSystemSnapshot()
{
    SystemSnapshot data = {};

    xSemaphoreTakeRecursive(
        xStateMutex,
        portMAX_DELAY
    );

    data.doorOpen = glob_door_open;

    data.lightOn = glob_light_on;

    data.pumpRunning = glob_pump_enabled;

    data.relayLevel = digitalRead(PUMP_GPIO);

    data.feederRunning = glob_feeding;

    data.visitorDetected = glob_visitor;

    data.lockout = glob_lockout;

    data.distanceCm = glob_distance_cm;

    data.lightMode = glob_cfg.light_mode;

    data.waterMode = glob_cfg.water_mode;

    data.feedMode = glob_cfg.feed_mode;

    data.waterToday = glob_water_today_s;

    data.feedsToday = glob_feeds_today;

    xSemaphoreGiveRecursive(xStateMutex);

    return data;
}

// =====================================================
// BOOT BANNER
// =====================================================

static void printBootBanner()
{
    Serial.println();

    printSeparator();

    Serial.println("           SMART LIVING IoT");
    Serial.println("          YOLOUNO ESP32-S3");
    Serial.println("          FINAL DEMO SYSTEM");

    printSeparator();

    Serial.println("Smart Living");
    Serial.println("Smart Security");
    Serial.println("Smart Environment");
    Serial.println("Smart Garden");
    Serial.println("Smart Aquarium");
    Serial.println("ESP-NOW Gateway");

    printSeparator();

    Serial.printf(
        "[BOOT] Serial baud : %lu\n",
        (unsigned long)SERIAL_BAUD_RATE
    );

    Serial.printf(
        "[BOOT] Report every: %lu seconds\n",

        (unsigned long)(
            SYSTEM_LOG_INTERVAL_MS / 1000UL
        )
    );

    Serial.println(
        "[BOOT] Pump safety : ACTIVE"
    );

    Serial.println(
        "[BOOT] Relay logic : ACTIVE HIGH"
    );

    printSeparator();
}

// =====================================================
// HARDWARE CONFIGURATION
// =====================================================

static void printHardwareConfiguration()
{
    printSection("HARDWARE CONFIGURATION");

    Serial.printf(
        "RFID SS       : GPIO%d\n", RFID_SS_PIN
    );

    Serial.printf(
        "RFID RST      : GPIO%d\n", RFID_RST_PIN
    );

    Serial.printf(
        "RFID SCK      : GPIO%d\n", RFID_SCK_PIN
    );

    Serial.printf(
        "RFID MOSI     : GPIO%d\n", RFID_MOSI_PIN
    );

    Serial.printf(
        "RFID MISO     : GPIO%d\n", RFID_MISO_PIN
    );

    Serial.printf(
        "Keypad SCL    : GPIO%d\n", KEYPAD_SCL_PIN
    );

    Serial.printf(
        "Keypad SDO    : GPIO%d\n", KEYPAD_SDO_PIN
    );

    Serial.printf(
        "Buzzer        : GPIO%d\n", BUZZER_PIN
    );

    Serial.printf(
        "Touch Mini    : GPIO%d\n", TOUCH_PIN
    );

    Serial.printf(
        "Button A      : GPIO%d\n", BUTTON_A_PIN
    );

    Serial.printf(
        "Button B      : GPIO%d\n", BUTTON_B_PIN
    );

    Serial.printf(
        "Grove RGB     : GPIO%d\n", RGB_LED_PIN
    );

    Serial.printf(
        "Door Servo    : GPIO%d\n", SERVO_DOOR_PIN
    );

    Serial.printf(
        "Ultrasonic TR : GPIO%d\n", US_TRIG_PIN
    );

    Serial.printf(
        "Ultrasonic EC : GPIO%d\n", US_ECHO_PIN
    );

    Serial.printf(
        "DHT20 SDA     : GPIO%d\n", I2C_SDA_PIN
    );

    Serial.printf(
        "DHT20 SCL     : GPIO%d\n", I2C_SCL_PIN
    );

    Serial.printf(
        "Soil ADC      : GPIO%d\n", SOIL_MOISTURE_PIN
    );

    Serial.printf(
        "Pump Relay    : GPIO%d\n", PUMP_GPIO
    );

    Serial.printf(
        "Feeder Servo  : GPIO%d\n", SERVO_FEED_PIN
    );

    printSeparator();
}

// =====================================================
// FINAL BOOT REPORT
// =====================================================

static void printBootReport()
{
    printSection(
        "FINAL SYSTEM INITIALIZATION REPORT"
    );

    Serial.printf(
        "Tasks created     : %u\n",
        taskCreatedCount
    );

    Serial.printf(
        "Tasks failed      : %u\n",
        taskFailedCount
    );

    Serial.printf(
        "Door Servo        : %s\n",

        doorHardwareReady
        ? "READY"
        : "NOT READY"
    );

    Serial.printf(
        "Feeder Servo      : %s\n",

        feederHardwareReady
        ? "READY"
        : "NOT READY"
    );

    Serial.printf(
        "ESP-NOW           : %s\n",
        getEspnowStatus()
    );

    Serial.printf(
        "Gateway           : %s\n",
        getGatewayStatus()
    );

    Serial.printf(
        "Free heap         : %lu bytes\n",
        (unsigned long)ESP.getFreeHeap()
    );

    Serial.printf(
        "Minimum free heap : %lu bytes\n",
        (unsigned long)ESP.getMinFreeHeap()
    );

    Serial.printf(
        "Initialization    : %s\n",

        systemReady
        ? "PASS"
        : "DEGRADED"
    );

    Serial.println(
        "Sensor validation : Runtime monitoring"
    );

    printSeparator();

    Serial.println("[SYSTEM] SETUP COMPLETE");

    Serial.println("[SYSTEM] LOCAL CONTROL ACTIVE");

    Serial.println("[SYSTEM] PERIODIC REPORT: 5 SECONDS");

    printSeparator();
}

// =====================================================
// PERIODIC SYSTEM MONITOR
// =====================================================

static void printSystemMonitor()
{
    SystemSnapshot system =
        getSystemSnapshot();

    SensorSnapshot sensor =
        sensor_get_snapshot();

    FeederSnapshot feeder =
        feeder_get_snapshot();

    uint32_t now = millis();

    bool soilValid =
        sensor.soilValid &&

        sensor.soilRaw >= 0 &&

        sensor.soilRaw <= 4095 &&

        isfinite(sensor.soilPercent) &&

        now - sensor.soilUpdatedAt <=
        PUMP_SENSOR_MAX_AGE_MS;

    bool dhtValid =
        sensor.dhtValid &&

        now - sensor.dhtUpdatedAt <=
        5000UL;

    uint32_t uptime = now / 1000UL;

    uint32_t hours = uptime / 3600UL;

    uint32_t minutes = (uptime % 3600UL) / 60UL;

    uint32_t seconds = uptime % 60UL;

    Serial.println();

    printSeparator();

    Serial.println(
        "          SMART LIVING SYSTEM MONITOR"
    );

    printSeparator();

    // =================================================
    // 01 - SYSTEM HEALTH
    // =================================================

    Serial.println("[01] SYSTEM HEALTH");

    Serial.printf(
        "  Uptime       : %02lu:%02lu:%02lu\n",

        (unsigned long)hours,
        (unsigned long)minutes,
        (unsigned long)seconds
    );

    Serial.printf(
        "  Init status  : %s\n",

        systemReady
        ? "READY"
        : "DEGRADED"
    );

    Serial.printf(
        "  Free heap    : %lu bytes\n",
        (unsigned long)ESP.getFreeHeap()
    );

    Serial.printf(
        "  Min heap     : %lu bytes\n",
        (unsigned long)ESP.getMinFreeHeap()
    );

    Serial.printf(
        "  Tasks        : %u created / %u failed\n",

        taskCreatedCount,
        taskFailedCount
    );

    // =================================================
    // 02 - COMMUNICATION
    // =================================================

    Serial.println();

    Serial.println("[02] COMMUNICATION");

    Serial.printf(
        "  ESP-NOW      : %s\n",
        getEspnowStatus()
    );

    Serial.printf(
        "  N16R8 Gateway: %s\n",
        getGatewayStatus()
    );

    // =================================================
    // 03 - SMART LIVING
    // =================================================

    Serial.println();

    Serial.println("[03] SMART LIVING");

    Serial.printf(
        "  RGB Lighting : %s\n",
        onOff(system.lightOn)
    );

    Serial.printf(
        "  Light mode   : %s\n",
        modeToString(system.lightMode)
    );

    Serial.printf(
        "  Touch Mini   : %s\n",

        digitalRead(TOUCH_PIN) == TOUCH_ACTIVE
        ? "TOUCHED"
        : "IDLE"
    );

    // =================================================
    // 04 - SMART SECURITY
    // =================================================

    Serial.println();

    Serial.println("[04] SMART SECURITY");

    Serial.printf(
        "  Door         : %s\n",

        system.doorOpen
        ? "OPEN"
        : "CLOSED"
    );

    Serial.printf(
        "  Door Servo   : %s\n",

        doorHardwareReady
        ? "READY"
        : "ERROR"
    );

    Serial.printf(
        "  Keypad lock  : %s\n",

        system.lockout
        ? "LOCKED"
        : "NORMAL"
    );

    if (system.distanceCm >= 0)
    {
        Serial.printf(
            "  Distance     : %d cm\n",
            system.distanceCm
        );

        Serial.printf(
            "  Visitor      : %s\n",
            yesNo(system.visitorDetected)
        );
    }
    else
    {
        Serial.println(
            "  Distance     : INVALID / NO ECHO"
        );

        Serial.println(
            "  Visitor      : UNKNOWN"
        );
    }

    // =================================================
    // 05 - SMART ENVIRONMENT
    // =================================================

    Serial.println();

    Serial.println("[05] SMART ENVIRONMENT");

    if (dhtValid)
    {
        Serial.printf(
            "  Temperature  : %.2f C\n",
            sensor.temperature
        );

        Serial.printf(
            "  Humidity     : %.2f %%\n",
            sensor.humidity
        );

        Serial.println(
            "  DHT20        : VALID"
        );
    }
    else
    {
        Serial.println(
            "  Temperature  : INVALID"
        );

        Serial.println(
            "  Humidity     : INVALID"
        );

        Serial.println(
            "  DHT20        : CHECK SENSOR"
        );
    }

    // =================================================
    // 06 - SMART GARDEN
    // =================================================

    Serial.println();

    Serial.println("[06] SMART GARDEN");

    Serial.printf(
        "  Water mode   : %s\n",
        modeToString(system.waterMode)
    );

    if (soilValid)
    {
        const char *soilState = "MID";

        if (
            sensor.soilPercent <
            cfg_soil_dry_percent()
        )
        {
            soilState = "DRY";
        }
        else if (
            sensor.soilPercent >=
            cfg_soil_wet_percent()
        )
        {
            soilState = "WET";
        }

        Serial.printf(
            "  Soil ADC     : %d / 4095\n",
            sensor.soilRaw
        );

        Serial.printf(
            "  Soil moisture: %.1f %%\n",
            sensor.soilPercent
        );

        Serial.printf(
            "  Soil state   : %s\n",
            soilState
        );

        Serial.printf(
            "  ADC age      : %lu ms\n",

            (unsigned long)(
                now - sensor.soilUpdatedAt
            )
        );
    }
    else
    {
        Serial.println(
            "  Soil ADC     : INVALID"
        );

        Serial.println(
            "  Soil moisture: UNKNOWN"
        );

        Serial.println(
            "  Soil state   : SENSOR ERROR"
        );

        Serial.println(
            "  AUTO watering: BLOCKED"
        );
    }

    Serial.printf(
        "  Dry threshold: ADC < %d (%d %%)\n",
        SOIL_RAW_AT_PERCENT((int)cfg_soil_dry_percent()),
        (int)cfg_soil_dry_percent()
    );

    Serial.printf(
        "  Wet threshold: ADC >= %d (%d %%)\n",
        SOIL_RAW_AT_PERCENT((int)cfg_soil_wet_percent()),
        (int)cfg_soil_wet_percent()
    );

    Serial.printf(
        "  Pump command : %s\n",
        onOff(system.pumpRunning)
    );

    Serial.printf(
        "  Relay GPIO43 : %s\n",

        system.relayLevel == HIGH
        ? "HIGH"
        : "LOW"
    );

    Serial.printf(
        "  Relay command : %s"
        " (GPIO only, not physical feedback)\n",

        system.relayLevel ==
        (system.pumpRunning ? RELAY_ON : RELAY_OFF)

        ? "MATCH"
        : "MISMATCH"
    );

    Serial.printf(
        "  Water today  : %u seconds\n",
        system.waterToday
    );

    // =================================================
    // 07 - SMART AQUARIUM
    // =================================================

    Serial.println();

    Serial.println("[07] SMART AQUARIUM");

    Serial.printf(
        "  Feeder Servo : %s\n",

        feeder.ready
        ? "READY"
        : "NOT READY"
    );

    Serial.printf(
        "  Feed mode    : %s\n",
        modeToString(system.feedMode)
    );

    Serial.printf(
        "  Feeder state : %s\n",

        system.feederRunning
        ? "FEEDING"
        : "IDLE"
    );

    if (
        feeder.ready &&

        system.feedMode == MODE_AUTO
    )
    {
        Serial.printf(
            "  Next feeding : %lu seconds\n",

            (unsigned long)(
                (feeder.countdownMs + 999UL)
                / 1000UL
            )
        );
    }
    else
    {
        Serial.println(
            "  Next feeding : --"
        );
    }

    Serial.printf(
        "  Feeds today  : %u\n",
        system.feedsToday
    );

    // =================================================
    // 08 - RUNTIME SUMMARY
    // =================================================

    Serial.println();

    Serial.println("[08] RUNTIME SUMMARY");

    Serial.printf(
        "  Initialization : %s\n",

        systemReady
        ? "PASS"
        : "DEGRADED"
    );

    Serial.printf(
        "  Soil ADC       : %s\n",

        soilValid
        ? "VALID"
        : "CHECK"
    );

    Serial.printf(
        "  DHT20          : %s\n",

        dhtValid
        ? "VALID"
        : "CHECK"
    );

    Serial.printf(
        "  Ultrasonic     : %s\n",

        system.distanceCm >= 0
        ? "VALID"
        : "NO VALID ECHO"
    );

    Serial.printf(
        "  Pump command   : %s\n",

        onOff(system.pumpRunning)
    );

    Serial.printf(
        "  Gateway        : %s\n",

        getGatewayStatus()
    );

    printSeparator();

    Serial.println(
        "       NEXT SYSTEM REPORT IN 5 SECONDS"
    );

    printSeparator();

    Serial.println();
}

// =====================================================
// SYSTEM SETUP
// =====================================================

void setup()
{
    // STEP 01 - SAFE OUTPUTS

    initSafeOutputs();

    // STEP 02 - SERIAL

    Serial.begin(SERIAL_BAUD_RATE);

    for (int i = 1; i <= USB_BOOT_WAIT_SEC; i++)
    {
        Serial.printf(
            "[BOOT] USB CDC: %d/%d\n",

            i,
            USB_BOOT_WAIT_SEC
        );

        delay(1000);
    }

    printBootBanner();

    printHardwareConfiguration();

    Serial.println(
        "[SOIL] Grove A1-A0: signal A0/GPIO1;"
        " Touch A1/GPIO2"
    );

    Serial.println(
        "[SOIL] ADC 0..4095;"
        " invalid data blocks AUTO"
    );

    // STEP 03 - GLOBAL RESOURCES

    printSection(
        "INITIALIZING GLOBAL RESOURCES"
    );

    if (!global_init())
    {
        digitalWrite(PUMP_GPIO, RELAY_OFF);

        digitalWrite(BUZZER_PIN, BUZZER_OFF);

        while (true)
        {
            Serial.println(
                "[FATAL] GLOBAL INIT FAILED"
            );

            Serial.println(
                "[SAFETY] PUMP OFF"
            );

            delay(5000);
        }
    }

    Serial.println(
        "[GLOBAL] Mutex ready"
    );

    // STEP 04 - CONFIGURATION

    config_load();

    Serial.println(
        "[CONFIG] NVS configuration loaded"
    );

    Serial.printf(
        "[CONFIG] Water mode: %s\n",

        modeToString(glob_cfg.water_mode)
    );

    Serial.printf(
        "[CONFIG] Feed mode : %s\n",

        modeToString(glob_cfg.feed_mode)
    );

    // STEP 05 - SERVO HARDWARE

    printSection(
        "INITIALIZING SERVO HARDWARE"
    );

    Serial.println(
        "[PWM] Native ESP32-S3 LEDC"
    );

#if ENABLE_DOOR_SERVO

    doorHardwareReady =
        door_hardware_init();

    Serial.printf(
        "[SERVO] Door   : %s\n",

        doorHardwareReady
        ? "PASS"
        : "FAIL"
    );

#else

    doorHardwareReady = false;

    Serial.println(
        "[SERVO] Door   : DISABLED"
    );

#endif

#if ENABLE_FEED_SERVO

    feederHardwareReady =
        feeder_hardware_init();

    Serial.printf(
        "[SERVO] Feeder : %s\n",

        feederHardwareReady
        ? "PASS"
        : "FAIL"
    );

#else

    feederHardwareReady = false;

    Serial.println(
        "[SERVO] Feeder : DISABLED"
    );

#endif

    // NEVER START THE PUMP DURING BOOT.

    digitalWrite(PUMP_GPIO, RELAY_OFF);

    Serial.println(
        "[BOOT] Pump held OFF; no startup pulse"
    );

    // STEP 06 - FREERTOS TASKS

    printSection(
        "STARTING FREERTOS SERVICES"
    );

    // TASK 01 - BUZZER

    startTask(
        buzzer_task,
        "Buzzer",
        2048,
        4
    );

    // TASK 02 - ONBOARD LED

    startTask(
        neo_blinky,
        "Neo Status",
        2048,
        1
    );

    // TASK 03 - SMART LIGHTING

    startTask(
        led_blinky,
        "Lighting",
        3072,
        2
    );

    // TASK 04 - ULTRASONIC

    startTask(
        ultrasonic_task,
        "Ultrasonic",
        3072,
        2
    );

    // TASK 05 - ENVIRONMENT

    startTask(
        temp_humi_monitor,
        "Environment",
        4096,
        2
    );

    // TASK 06 - SMART DOOR

    startTask(
        door_control_task,
        "Smart Door",
        4096,
        3
    );

    // TASK 07 - SMART GARDEN

    startTask(
        pump_control_task,
        "Smart Garden",
        3072,
        2
    );

    // TASK 08 - AQUARIUM

    if (feederHardwareReady)
    {
        startTask(
            feeder_control_task,
            "Aquarium",
            3072,
            2
        );
    }
    else
    {
        Serial.println(
            "[TASK] Aquarium: BYPASSED"
        );
    }

    // TASK 09 - SCHEDULER

    startTask(
        schedule_task,
        "Scheduler",
        4096,
        2
    );

    // TASK 10 - BOOT BUTTON

    startTask(
        Task_Toogle_BOOT,
        "Boot Button",
        3072,
        1
    );

    // TASK 11 - ESP-NOW

    printSection(
        "STARTING ESP-NOW GATEWAY SERVICE"
    );

#if ENABLE_ESPNOW

    espnowTaskCreated =
        startTask(
            espnow_node_task,
            "ESP-NOW",
            8192,
            2
        );

    Serial.printf(
        "[ESP-NOW] Task: %s\n",

        espnowTaskCreated
        ? "CREATED"
        : "FAILED"
    );

#else

    Serial.println(
        "[ESP-NOW] DISABLED"
    );

#endif

    // FINAL SYSTEM STATUS

    systemReady =
        doorHardwareReady &&

        feederHardwareReady &&

        taskFailedCount == 0;

    printBootReport();

    lastSystemLog =
        millis() - SYSTEM_LOG_INTERVAL_MS;
}

// =====================================================
// MAIN LOOP
// =====================================================

void loop()
{
    uint32_t now = millis();

    if (
        now - lastSystemLog >=
        SYSTEM_LOG_INTERVAL_MS
    )
    {
        lastSystemLog = now;

        printSystemMonitor();
    }

    vTaskDelay(
        pdMS_TO_TICKS(MAIN_LOOP_DELAY_MS)
    );
}