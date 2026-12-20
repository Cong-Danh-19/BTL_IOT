#include "global.h"
#include "temp_humi_monitor.h"
#include "config_store.h"

#include <Wire.h>
#include <math.h>

// =====================================================
// DHT20
// =====================================================

#if USE_DHT20
static DHT20 dht20;
#endif

// =====================================================
// SENSOR SNAPSHOT
// =====================================================

static SensorSnapshot s_sensor =
{
    NAN,
    NAN,
    -1,
    NAN,
    false,
    false,
    0,
    0
};

// =====================================================
// MUTEX
// =====================================================

#define SENSOR_LOCK() \
    xSemaphoreTakeRecursive(xStateMutex, portMAX_DELAY)

#define SENSOR_UNLOCK() \
    xSemaphoreGiveRecursive(xStateMutex)

// =====================================================
// PUBLIC API
// =====================================================

SensorSnapshot sensor_get_snapshot()
{
    SENSOR_LOCK();

    SensorSnapshot snapshot = s_sensor;

    SENSOR_UNLOCK();

    return snapshot;
}

bool sensor_dht_is_valid()
{
    return sensor_get_snapshot().dhtValid;
}

bool sensor_soil_is_valid()
{
    return sensor_get_snapshot().soilValid;
}

// =====================================================
// ADC TO MOISTURE PERCENTAGE
// =====================================================

static float convertSoilMoistureToPercent(int raw)
{
    // Tuyen tinh giua 2 diem hieu chuan, dung cho ca
    // cam bien dien tro (kho = 0) lan dien dung (kho = ADC cao).
    const float dry = SENSOR_SOIL_RAW_DRY;
    const float wet = SENSOR_SOIL_RAW_WET;

    if (dry == wet)
    {
        return NAN;
    }

    float percent =
        (raw - dry) * 100.0f / (wet - dry);

    return constrain(percent, 0.0f, 100.0f);
}

static bool soilRawIsDry(int raw)
{
    return
        convertSoilMoistureToPercent(raw) <
        cfg_soil_dry_percent();
}

// =====================================================
// SOIL SENSOR UPDATE
// =====================================================

static void updateSoilSensor()
{
    int samples[SENSOR_SOIL_SAMPLES];
    int rawSamples[SENSOR_SOIL_SAMPLES];

    int count = 0;
    int zeroCount = 0;
    int saturatedCount = 0;

    int minRaw = 4095;
    int maxRaw = 0;

    // ================= READ ADC ======================
    // Cam bien dien tro: 0 (kho han) va 4095 (ngap nuoc)
    // la gia tri do THAT, khong loai bo.

    for (int i = 0; i < SENSOR_SOIL_SAMPLES; ++i)
    {
        int value = analogRead(SOIL_MOISTURE_PIN);

        rawSamples[i] = value;

        if (value < minRaw)
        {
            minRaw = value;
        }

        if (value > maxRaw)
        {
            maxRaw = value;
        }

        if (value <= 0)
        {
            zeroCount++;
        }
        else if (value >= 4095)
        {
            saturatedCount++;
        }

        if (value >= 0 && value <= 4095)
        {
            samples[count++] = value;
        }

        if (i + 1 < SENSOR_SOIL_SAMPLES)
        {
            delay(2);
        }
    }

    // ================= VALIDATION ====================

    const int minimumValid =
        SENSOR_SOIL_SAMPLES / 2 + 1;

    int raw = -1;

    bool valid =
        count >= minimumValid;

    // ================= MEDIAN FILTER =================

    if (valid)
    {
        for (int i = 1; i < count; ++i)
        {
            int value = samples[i];

            int j = i - 1;

            while (j >= 0 && samples[j] > value)
            {
                samples[j + 1] = samples[j];

                --j;
            }

            samples[j + 1] = value;
        }

        raw = samples[count / 2];
    }

    valid =
        valid &&
        raw >= 0 &&
        raw <= 4095;

    // ================= ANTI-NOISE ====================
    // Do not allow a mixed wet/dry window to start AUTO:
    // a dry median is rejected if any sample is not dry.

    bool mixedWindow = false;

    for (int i = 0; i < count; ++i)
    {
        if (!soilRawIsDry(samples[i]))
        {
            mixedWindow = true;
            break;
        }
    }

    const bool unstableDryWindow =
        valid &&
        soilRawIsDry(raw) &&
        mixedWindow;

    if (unstableDryWindow)
    {
        valid = false;
    }

    // ================= CONVERT PERCENT ===============

    float percent = NAN;

    if (valid)
    {
        percent =
            convertSoilMoistureToPercent(raw);

        if (!isfinite(percent))
        {
            valid = false;
        }
    }

    uint32_t now = millis();

    // ================= SHARED SNAPSHOT ===============

    SENSOR_LOCK();

    s_sensor.soilValid = valid;
    s_sensor.soilUpdatedAt = now;

    if (valid)
    {
        s_sensor.soilRaw = raw;
        s_sensor.soilPercent = percent;

        glob_soil_moisture_raw = raw;
        glob_soil_moisture = percent;
    }
    else
    {
        s_sensor.soilRaw = -1;
        s_sensor.soilPercent = NAN;

        glob_soil_moisture_raw = 0;
        glob_soil_moisture = NAN;
    }

    SENSOR_UNLOCK();

    // ================= DIAGNOSTICS ===================

    static uint32_t lastDiagnosticLog = 0;

    const uint32_t diagnosticInterval =
        valid ? 5000UL : 2000UL;

    if (
        now - lastDiagnosticLog >=
        diagnosticInterval
    )
    {
        lastDiagnosticLog = now;

        if (valid)
        {
            Serial.printf(
                "[SOIL ADC] VALID"
                " | MEDIAN: %d"
                " | MOISTURE: %.1f %%"
                " | SAMPLES: %d/%d\n",

                raw,
                percent,
                count,
                SENSOR_SOIL_SAMPLES
            );
        }
        else
        {
            Serial.printf(
                "[SOIL ERROR] INVALID"
                " | VALID SAMPLES: %d/%d"
                " | REQUIRED: %d"
                " | MIXED_DRY: %s\n",

                count,
                SENSOR_SOIL_SAMPLES,
                minimumValid,

                unstableDryWindow
                ? "YES"
                : "NO"
            );
        }

        Serial.printf(
            "[SOIL ADC] MIN: %d"
            " | MAX: %d"
            " | ZERO: %d"
            " | SATURATED: %d\n",

            minRaw,
            maxRaw,
            zeroCount,
            saturatedCount
        );

        Serial.print("[SOIL ADC RAW] ");

        for (int i = 0; i < SENSOR_SOIL_SAMPLES; ++i)
        {
            Serial.print(rawSamples[i]);

            if (i + 1 < SENSOR_SOIL_SAMPLES)
            {
                Serial.print(", ");
            }
        }

        Serial.println();
    }
}

// =====================================================
// DHT20 UPDATE
// =====================================================

#if USE_DHT20

static void updateDHT20()
{
    int status = dht20.read();

    float temperature = NAN;
    float humidity = NAN;

    bool valid = false;

    if (status == DHT20_OK)
    {
        temperature = dht20.getTemperature();

        humidity = dht20.getHumidity();

        valid =
            isfinite(temperature) &&
            isfinite(humidity) &&

            temperature >= -40.0f &&
            temperature <= 80.0f &&

            humidity >= 0.0f &&
            humidity <= 100.0f;
    }

    SENSOR_LOCK();

    s_sensor.dhtValid = valid;

    if (valid)
    {
        s_sensor.temperature = temperature;
        s_sensor.humidity = humidity;

        s_sensor.dhtUpdatedAt = millis();

        glob_temperature = temperature;
        glob_humidity = humidity;
    }
    else
    {
        glob_temperature = NAN;
        glob_humidity = NAN;
    }

    SENSOR_UNLOCK();
}

#endif

// =====================================================
// SENSOR MONITOR
// =====================================================

static void printSensorData()
{
    SensorSnapshot data =
        sensor_get_snapshot();

    Serial.println(
        "\n========== SENSOR MONITOR =========="
    );

    // ================= DHT20 =========================

    if (data.dhtValid)
    {
        Serial.printf(
            "[DHT20] TEMP: %.2f C"
            " | HUMI: %.2f %%\n",

            data.temperature,
            data.humidity
        );

        Serial.printf(
            "[DHT20] UPDATED: %lu ms\n",

            (unsigned long)data.dhtUpdatedAt
        );
    }
    else
    {
        Serial.println(
            "[DHT20] INVALID DATA"
        );
    }

    // ================= SOIL ==========================

    if (data.soilValid)
    {
        const char *state = "MID";

        if (data.soilPercent < cfg_soil_dry_percent())
        {
            state = "DRY";
        }
        else if (data.soilPercent >= cfg_soil_wet_percent())
        {
            state = "WET";
        }

        Serial.printf(
            "[SOIL] ADC: %d"
            " | MOISTURE: %.1f %%"
            " | STATE: %s\n",

            data.soilRaw,
            data.soilPercent,
            state
        );

        Serial.printf(
            "[SOIL] UPDATED: %lu ms\n",

            (unsigned long)data.soilUpdatedAt
        );
    }
    else
    {
        Serial.println(
            "[SOIL] INVALID DATA"
        );

        Serial.println(
            "[SOIL] AUTO WATERING BLOCKED"
        );
    }

    // ================= ULTRASONIC ====================

    SENSOR_LOCK();

    int distance = glob_distance_cm;

    SENSOR_UNLOCK();

    Serial.printf(
        "[ULTRASONIC] DISTANCE: %d cm\n",
        distance
    );

    Serial.println(
        "===================================="
    );
}

// =====================================================
// SENSOR TASK
// =====================================================

void temp_humi_monitor(void *pvParameters)
{
    (void)pvParameters;

    // ================= ADC INITIALIZATION ============

    pinMode(SOIL_MOISTURE_PIN, INPUT);

    analogReadResolution(12);

    analogSetPinAttenuation(
        SOIL_MOISTURE_PIN,
        ADC_11db
    );

    // ================= DHT20 INITIALIZATION ==========

#if USE_DHT20

    Wire.begin(
        I2C_SDA_PIN,
        I2C_SCL_PIN
    );

    Wire.setClock(SENSOR_I2C_FREQ);

    Wire.setTimeOut(100);

    dht20.begin();

#endif

    uint32_t now = millis();

    uint32_t lastSoil =
        now - SENSOR_SOIL_INTERVAL_MS;

    uint32_t lastDht = now;

    uint32_t lastLog = now;

    // ================= STARTUP LOG ===================

    Serial.println("[SENSOR] Task ready");

    Serial.printf(
        "[SOIL] GPIO%d | 12-bit | 11dB\n",
        SOIL_MOISTURE_PIN
    );

    Serial.printf(
        "[SOIL] Median filter: %d samples\n",
        SENSOR_SOIL_SAMPLES
    );

    Serial.printf(
        "[SOIL] DRY < %d (%d %%)\n",
        SOIL_RAW_AT_PERCENT((int)cfg_soil_dry_percent()),
        (int)cfg_soil_dry_percent()
    );

    Serial.printf(
        "[SOIL] WET >= %d (%d %%)\n",
        SOIL_RAW_AT_PERCENT((int)cfg_soil_wet_percent()),
        (int)cfg_soil_wet_percent()
    );

    Serial.println(
        "[SOIL] Invalid ADC protection: ACTIVE"
    );

    // ================= TASK LOOP =====================

    for (;;)
    {
        now = millis();

        // SOIL UPDATE

        if (
            now - lastSoil >=
            SENSOR_SOIL_INTERVAL_MS
        )
        {
            lastSoil = now;

            updateSoilSensor();
        }

        // DHT20 UPDATE

#if USE_DHT20

        if (
            now - lastDht >=
            SENSOR_DHT_INTERVAL_MS
        )
        {
            lastDht = now;

            updateDHT20();
        }

#endif

        // SERIAL UPDATE

        if (
            millis() - lastLog >=
            SENSOR_LOG_INTERVAL_MS
        )
        {
            lastLog = millis();

            printSensorData();
        }

        vTaskDelay(
            pdMS_TO_TICKS(SENSOR_TASK_DELAY_MS)
        );
    }
}