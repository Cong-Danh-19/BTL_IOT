#include "global.h"
#include "temp_humi_monitor.h"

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

    false,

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

    uint32_t lastDht = now;

    uint32_t lastLog = now;

    // ================= STARTUP LOG ===================

    Serial.println("[SENSOR] Task ready");

    // ================= TASK LOOP =====================

    for (;;)
    {
        now = millis();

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