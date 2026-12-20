#include "global.h"
#include "tft_display.h"
#include "espnow_gateway.h"
#include "coreiot.h"
#include "yolo_profile.h"

#include <WiFi.h>
#include <LittleFS.h>
#include <time.h>
#include <stdlib.h>

// =====================================================
// TFT CONFIGURATION
// =====================================================

static TFT_eSPI tft;
static TFT_eSprite spr(&tft);

static constexpr int W = 320;
static constexpr int H = 240;

static constexpr int HEADER_H = 26;
static constexpr int TAB_H = 34;

static constexpr int BODY_Y = HEADER_H;
static constexpr int BODY_H = H - HEADER_H - TAB_H;

static constexpr uint32_t STATE_MAX_AGE_MS = 6000;
static constexpr uint32_t TFT_TASK_MS = 30;
static constexpr uint32_t HEADER_REFRESH_MS = 1000;
static constexpr uint32_t BODY_REFRESH_MS = 1000;

// =====================================================
// TOUCH CONFIGURATION
// =====================================================

static constexpr uint16_t TOUCH_THRESHOLD = 250;

static constexpr uint32_t TOUCH_RELEASE_MS = 120;
static constexpr uint32_t TOUCH_DEBUG_MS = 1000;

static constexpr uint32_t CAL_TIMEOUT_MS = 20000;

static constexpr int CAL_MARGIN = 20;

static constexpr uint32_t CAL_MAGIC = 0x54435632;

static constexpr const char *CAL_FILE = "/touch_v2.cal";

// Set false after touch validation if desired.
static constexpr bool TOUCH_DEBUG = true;

// =====================================================
// COLORS
// =====================================================

static constexpr uint16_t C_BG     = 0x0862;
static constexpr uint16_t C_PANEL  = 0x1906;
static constexpr uint16_t C_LINE   = 0x3209;

static constexpr uint16_t C_TEXT   = TFT_WHITE;
static constexpr uint16_t C_MUTED  = 0x9CF3;

static constexpr uint16_t C_ACCENT = 0x2E9F;
static constexpr uint16_t C_OK     = 0x2E68;
static constexpr uint16_t C_BAD    = 0xFA8E;
static constexpr uint16_t C_WARN   = 0xFDA0;

// =====================================================
// TABS
// =====================================================

enum Tab : uint8_t
{
    TAB_HOME = 0,
    TAB_DOOR,
    TAB_LIGHT,
    TAB_GARDEN,
    TAB_FISH,
    TAB_SETUP,
    TAB_COUNT
};

static const char *TAB_NAMES[TAB_COUNT] =
{
    "Home",
    "Door",
    "Light",
    "Garden",
    "Fish",
    "Setup"
};

static Tab currentTab = TAB_HOME;

static GwState snap = {};

static bool spriteReady = false;

// =====================================================
// TOUCH DATA
// =====================================================

struct RawTouch
{
    uint16_t x;
    uint16_t y;
    uint16_t z;
};

struct TouchCalibration
{
    uint32_t magic;

    int16_t xLeft;
    int16_t xRight;

    int16_t yTop;
    int16_t yBottom;

    uint8_t swapXY;
    uint8_t rotation;
};

static TouchCalibration touchCal = {};

static bool touchReady = false;

// =====================================================
// RAW TOUCH SERVICE
// =====================================================

static bool readRawTouch(RawTouch &p)
{
    p.x = 0;
    p.y = 0;

    p.z = tft.getTouchRawZ();

    if (p.z < TOUCH_THRESHOLD)
    {
        return false;
    }

    tft.getTouchRaw(&p.x, &p.y);

    // Reject invalid ADC coordinates.
    if (
        p.x == 0 ||
        p.y == 0 ||
        p.x >= 4095 ||
        p.y >= 4095
    )
    {
        return false;
    }

    return true;
}

// =====================================================
// STABLE TOUCH SAMPLE
// =====================================================

static bool readStableTouch(RawTouch &out)
{
    RawTouch a = {};
    RawTouch b = {};

    if (!readRawTouch(a))
    {
        out = a;
        return false;
    }

    delay(8);

    if (!readRawTouch(b))
    {
        out = b;
        return false;
    }

    int dx = abs((int)a.x - (int)b.x);
    int dy = abs((int)a.y - (int)b.y);

    if (dx > 100 || dy > 100)
    {
        out = b;
        return false;
    }

    out.x = ((uint32_t)a.x + b.x) / 2;
    out.y = ((uint32_t)a.y + b.y) / 2;
    out.z = ((uint32_t)a.z + b.z) / 2;

    return true;
}

// =====================================================
// TOUCH CALIBRATION VALIDATION
// =====================================================

static bool validCalibration(
    const TouchCalibration &c
)
{
    if (c.magic != CAL_MAGIC)
        return false;

    if (c.rotation != 1)
        return false;

    if (c.swapXY > 1)
        return false;

    if (
        c.xLeft <= 0 ||
        c.xLeft >= 4095 ||
        c.xRight <= 0 ||
        c.xRight >= 4095 ||
        c.yTop <= 0 ||
        c.yTop >= 4095 ||
        c.yBottom <= 0 ||
        c.yBottom >= 4095
    )
    {
        return false;
    }

    if (
        abs((int)c.xRight - c.xLeft) < 600 ||
        abs((int)c.yBottom - c.yTop) < 600
    )
    {
        return false;
    }

    return true;
}

// =====================================================
// LOAD CALIBRATION
// =====================================================

static bool loadTouchCalibration()
{
    if (!LittleFS.exists(CAL_FILE))
    {
        return false;
    }

    fs::File file =
        LittleFS.open(CAL_FILE, "r");

    if (!file)
    {
        return false;
    }

    TouchCalibration candidate = {};

    bool ok =
        file.size() == sizeof(candidate) &&
        file.readBytes(
            reinterpret_cast<char *>(&candidate),
            sizeof(candidate)
        ) == sizeof(candidate);

    file.close();

    if (!ok || !validCalibration(candidate))
    {
        Serial.println(
            "[TOUCH] Invalid calibration file"
        );

        return false;
    }

    touchCal = candidate;

    Serial.println(
        "[TOUCH] Calibration loaded"
    );

    return true;
}

// =====================================================
// SAVE CALIBRATION
// =====================================================

static bool saveTouchCalibration()
{
    if (!validCalibration(touchCal))
    {
        return false;
    }

    fs::File file =
        LittleFS.open(CAL_FILE, "w");

    if (!file)
    {
        Serial.println(
            "[TOUCH] Cannot open calibration file"
        );

        return false;
    }

    size_t written = file.write(
        reinterpret_cast<const uint8_t *>(&touchCal),
        sizeof(touchCal)
    );

    file.close();

    return written == sizeof(touchCal);
}

// =====================================================
// WAIT FOR TOUCH RELEASE
// =====================================================

static bool waitTouchRelease(
    uint32_t timeoutMs
)
{
    uint32_t started = millis();
    uint32_t releasedAt = millis();

    while (millis() - started < timeoutMs)
    {
        if (
            tft.getTouchRawZ() >=
            TOUCH_THRESHOLD
        )
        {
            releasedAt = millis();
        }
        else if (
            millis() - releasedAt >=
            TOUCH_RELEASE_MS
        )
        {
            return true;
        }

        delay(20);
    }

    return false;
}

// =====================================================
// DRAW CALIBRATION TARGET
// =====================================================

static void drawCalibrationTarget(
    int x,
    int y,
    int step
)
{
    tft.fillScreen(C_BG);

    tft.setTextDatum(MC_DATUM);

    tft.setTextColor(C_ACCENT, C_BG);

    tft.drawString(
        "TOUCH CALIBRATION",
        W / 2,
        75,
        2
    );

    tft.setTextColor(C_TEXT, C_BG);

    tft.drawString(
        String("Point ") + step + "/4",
        W / 2,
        105,
        2
    );

    tft.drawString(
        "Press and hold the target",
        W / 2,
        130,
        2
    );

    tft.drawString(
        "Then release",
        W / 2,
        150,
        2
    );

    tft.drawCircle(x, y, 10, C_ACCENT);
    tft.drawCircle(x, y, 5, C_TEXT);

    tft.drawFastHLine(
        x - 14,
        y,
        29,
        C_ACCENT
    );

    tft.drawFastVLine(
        x,
        y - 14,
        29,
        C_ACCENT
    );

    tft.setTextDatum(TL_DATUM);
}

// =====================================================
// CAPTURE CALIBRATION POINT
// =====================================================

static bool captureCalibrationPoint(
    RawTouch &point
)
{
    uint32_t started = millis();
    uint32_t lastDebug = millis();

    int count = 0;

    uint32_t sumX = 0;
    uint32_t sumY = 0;
    uint32_t sumZ = 0;

    RawTouch previous = {};

    while (millis() - started < CAL_TIMEOUT_MS)
    {
        RawTouch raw = {};

        bool valid = readStableTouch(raw);

        if (millis() - lastDebug >= 1000)
        {
            lastDebug = millis();

            Serial.printf(
                "[TOUCH CAL] X=%u Y=%u Z=%u valid=%u\n",
                (unsigned)raw.x,
                (unsigned)raw.y,
                (unsigned)raw.z,
                (unsigned)valid
            );
        }

        if (!valid)
        {
            count = 0;

            sumX = 0;
            sumY = 0;
            sumZ = 0;

            delay(25);

            continue;
        }

        if (
            count > 0 &&
            (
                abs((int)raw.x - previous.x) > 100 ||
                abs((int)raw.y - previous.y) > 100
            )
        )
        {
            count = 0;

            sumX = 0;
            sumY = 0;
            sumZ = 0;
        }

        previous = raw;

        sumX += raw.x;
        sumY += raw.y;
        sumZ += raw.z;

        count++;

        if (count >= 4)
        {
            point.x = sumX / count;
            point.y = sumY / count;
            point.z = sumZ / count;

            Serial.printf(
                "[TOUCH CAL] Point accepted: "
                "X=%u Y=%u Z=%u\n",
                (unsigned)point.x,
                (unsigned)point.y,
                (unsigned)point.z
            );

            return true;
        }

        delay(25);
    }

    return false;
}

// =====================================================
// FOUR-POINT CALIBRATION
// =====================================================

static bool performTouchCalibration()
{
    RawTouch points[4] = {};

    const int targetX[4] =
    {
        CAL_MARGIN,
        W - 1 - CAL_MARGIN,
        W - 1 - CAL_MARGIN,
        CAL_MARGIN
    };

    const int targetY[4] =
    {
        CAL_MARGIN,
        CAL_MARGIN,
        H - 1 - CAL_MARGIN,
        H - 1 - CAL_MARGIN
    };

    Serial.println(
        "[TOUCH] Starting four-point calibration"
    );

    // Require release before the first point.
    tft.fillScreen(C_BG);

    tft.setTextDatum(MC_DATUM);
    tft.setTextColor(C_TEXT, C_BG);

    tft.drawString(
        "Release the touchscreen",
        W / 2,
        H / 2,
        2
    );

    if (!waitTouchRelease(5000))
    {
        Serial.println(
            "[TOUCH] Release timeout"
        );

        return false;
    }

    for (int i = 0; i < 4; i++)
    {
        drawCalibrationTarget(
            targetX[i],
            targetY[i],
            i + 1
        );

        if (!captureCalibrationPoint(points[i]))
        {
            Serial.println(
                "[TOUCH] Calibration point timeout"
            );

            return false;
        }

        if (!waitTouchRelease(5000))
        {
            Serial.println(
                "[TOUCH] Release timeout"
            );

            return false;
        }
    }

    // Determine whether raw axes are swapped.
    int horizontalRawX =
        (
            (int)points[1].x +
            points[2].x -
            points[0].x -
            points[3].x
        ) / 2;

    int horizontalRawY =
        (
            (int)points[1].y +
            points[2].y -
            points[0].y -
            points[3].y
        ) / 2;

    bool swapped =
        abs(horizontalRawY) >
        abs(horizontalRawX);

    int logicalX[4];
    int logicalY[4];

    for (int i = 0; i < 4; i++)
    {
        logicalX[i] =
            swapped
                ? points[i].y
                : points[i].x;

        logicalY[i] =
            swapped
                ? points[i].x
                : points[i].y;
    }

    TouchCalibration candidate = {};

    candidate.magic = CAL_MAGIC;

    candidate.rotation = 1;
    candidate.swapXY = swapped ? 1 : 0;

    candidate.xLeft =
        (logicalX[0] + logicalX[3]) / 2;

    candidate.xRight =
        (logicalX[1] + logicalX[2]) / 2;

    candidate.yTop =
        (logicalY[0] + logicalY[1]) / 2;

    candidate.yBottom =
        (logicalY[2] + logicalY[3]) / 2;

    // Reject incorrectly selected corners.
    int dxTop = logicalX[1] - logicalX[0];
    int dxBottom = logicalX[2] - logicalX[3];

    int dyLeft = logicalY[3] - logicalY[0];
    int dyRight = logicalY[2] - logicalY[1];

    if (
        abs(dxTop) < 600 ||
        abs(dxBottom) < 600 ||
        abs(dyLeft) < 600 ||
        abs(dyRight) < 600 ||
        (dxTop > 0) != (dxBottom > 0) ||
        (dyLeft > 0) != (dyRight > 0)
    )
    {
        Serial.println(
            "[TOUCH] Invalid corner measurements"
        );

        return false;
    }

    if (!validCalibration(candidate))
    {
        Serial.println(
            "[TOUCH] Calibration validation failed"
        );

        return false;
    }

    touchCal = candidate;

    Serial.printf(
        "[TOUCH] Calibration: "
        "XL=%d XR=%d YT=%d YB=%d SWAP=%u\n",
        touchCal.xLeft,
        touchCal.xRight,
        touchCal.yTop,
        touchCal.yBottom,
        (unsigned)touchCal.swapXY
    );

    if (saveTouchCalibration())
    {
        Serial.println(
            "[TOUCH] Calibration saved"
        );
    }
    else
    {
        Serial.println(
            "[TOUCH] Calibration active in RAM only"
        );
    }

    return true;
}

// =====================================================
// CHECK HOLD AT STARTUP
// =====================================================

static bool bootTouchHeld()
{
    uint32_t started = millis();
    uint32_t holdStarted = 0;

    while (millis() - started < 1400)
    {
        RawTouch raw = {};

        if (readStableTouch(raw))
        {
            if (holdStarted == 0)
            {
                holdStarted = millis();
            }

            if (millis() - holdStarted >= 600)
            {
                return true;
            }
        }
        else
        {
            holdStarted = 0;
        }

        delay(30);
    }

    return false;
}

// =====================================================
// INITIALIZE TOUCH
// =====================================================

static void touchCalibrate()
{
    bool savedCalibration = loadTouchCalibration();

    touchReady = savedCalibration;

    bool forceCalibration = false;

    if (savedCalibration)
    {
        tft.fillScreen(C_BG);

        tft.setTextDatum(MC_DATUM);
        tft.setTextColor(C_MUTED, C_BG);

        tft.drawString(
            "Hold touch to recalibrate",
            W / 2,
            H / 2,
            2
        );

        forceCalibration = bootTouchHeld();
    }

    if (!savedCalibration || forceCalibration)
    {
        if (performTouchCalibration())
        {
            touchReady = true;
        }
        else
        {
            // Retain previously valid calibration.
            touchReady = savedCalibration;

            Serial.println(
                "[TOUCH] Calibration not completed"
            );

            tft.fillScreen(C_BG);

            tft.setTextDatum(MC_DATUM);
            tft.setTextColor(C_WARN, C_BG);

            tft.drawString(
                "Touch calibration failed",
                W / 2,
                100,
                2
            );

            tft.drawString(
                "Check wiring and restart",
                W / 2,
                128,
                2
            );

            delay(1500);
        }
    }

    tft.setTextDatum(TL_DATUM);

    Serial.printf(
        "[TOUCH] Ready=%u\n",
        (unsigned)touchReady
    );
}

// =====================================================
// CONVERT RAW TOUCH TO SCREEN POSITION
// =====================================================

static bool convertTouch(
    const RawTouch &raw,
    int &x,
    int &y
)
{
    if (!touchReady)
    {
        return false;
    }

    int32_t rx =
        touchCal.swapXY
            ? raw.y
            : raw.x;

    int32_t ry =
        touchCal.swapXY
            ? raw.x
            : raw.y;

    int32_t spanX =
        (int32_t)touchCal.xRight -
        touchCal.xLeft;

    int32_t spanY =
        (int32_t)touchCal.yBottom -
        touchCal.yTop;

    if (
        abs(spanX) < 600 ||
        abs(spanY) < 600
    )
    {
        return false;
    }

    int32_t sx =
        CAL_MARGIN +
        (
            (rx - touchCal.xLeft) *
            (W - 1 - 2 * CAL_MARGIN)
        ) / spanX;

    int32_t sy =
        CAL_MARGIN +
        (
            (ry - touchCal.yTop) *
            (H - 1 - 2 * CAL_MARGIN)
        ) / spanY;

    // Allow small extrapolation near screen edges.
    if (
        sx < -25 ||
        sy < -25 ||
        sx > W + 25 ||
        sy > H + 25
    )
    {
        return false;
    }

    if (sx < 0)
        sx = 0;

    if (sx >= W)
        sx = W - 1;

    if (sy < 0)
        sy = 0;

    if (sy >= H)
        sy = H - 1;

    x = (int)sx;
    y = (int)sy;

    return true;
}

// =====================================================
// DATA HELPERS
// =====================================================

static bool stateFresh()
{
    return
        snap.linked &&
        snap.hasState &&
        millis() - snap.lastStateRx <=
            STATE_MAX_AGE_MS;
}

static String onOff(bool value)
{
    return value ? "ON" : "OFF";
}

static String modeText(uint8_t mode)
{
    switch (mode)
    {
        case MODE_AUTO:
            return "AUTO";

        case MODE_MANUAL:
            return "MANUAL";

        case MODE_SCHEDULE:
            return "SCHEDULE";

        default:
            return "UNKNOWN";
    }
}

static bool soilValid()
{
    return
        snap.st.soil_raw != UINT16_MAX &&
        snap.st.soil_percent <= 100;
}

static String soilZone()
{
    if (!soilValid())
        return "INVALID";

    if (YP_SOIL_IS_DRY(snap.st.soil_percent))
        return "DRY";

    if (YP_SOIL_IS_WET(snap.st.soil_percent))
        return "WET";

    return "MID";
}

static uint16_t soilColor()
{
    if (!soilValid())
        return C_BAD;

    if (YP_SOIL_IS_DRY(snap.st.soil_percent))
        return C_BAD;

    if (YP_SOIL_IS_WET(snap.st.soil_percent))
        return C_OK;

    return C_WARN;
}

static String temperatureText()
{
    if (snap.st.temperature_x10 == INT16_MIN)
        return "--";

    return
        String(
            snap.st.temperature_x10 / 10.0,
            1
        ) + " C";
}

static String humidityText()
{
    if (snap.st.humidity_x10 == INT16_MIN)
        return "--";

    return
        String(
            snap.st.humidity_x10 / 10.0,
            1
        ) + "%";
}

static String soilPercentText()
{
    if (!soilValid())
        return "INVALID";

    return String(snap.st.soil_percent) + "%";
}

static String deviceTime(uint32_t epoch)
{
    if (!snap.st.time_valid || epoch == 0)
        return "--";

    return gateway_fmt_time(epoch);
}

static String slotText(const SpSlot &slot)
{
    if (!slot.enabled || slot.days == 0)
        return "DISABLED";

    char buf[12];

    snprintf(
        buf,
        sizeof(buf),
        "%02u:%02u",
        slot.hour,
        slot.minute
    );

    return String(buf);
}

// =====================================================
// TEXT FITTING
// =====================================================

static String fitText(
    String value,
    int maxWidth,
    uint8_t font = 2
)
{
    if (spr.textWidth(value, font) <= maxWidth)
        return value;

    while (
        value.length() > 0 &&
        spr.textWidth(
            value + "...",
            font
        ) > maxWidth
    )
    {
        value.remove(value.length() - 1);
    }

    return value + "...";
}

// =====================================================
// DRAWING HELPERS
// =====================================================

static void sectionTitle(const char *title)
{
    spr.setTextDatum(TL_DATUM);
    spr.setTextColor(C_ACCENT, C_BG);

    spr.drawString(title, 8, 4, 2);

    spr.drawFastHLine(
        8,
        23,
        W - 16,
        C_LINE
    );
}

static void drawLabel(
    int y,
    const char *key,
    const String &value,
    uint16_t color = C_TEXT
)
{
    spr.setTextDatum(TL_DATUM);

    spr.setTextColor(C_MUTED, C_BG);

    spr.drawString(key, 8, y, 2);

    spr.setTextColor(color, C_BG);

    spr.drawString(
        fitText(value, 165),
        146,
        y,
        2
    );
}

static void drawCard(
    int x,
    int y,
    int w,
    int h,
    const char *title,
    const String &value,
    uint16_t color = C_TEXT
)
{
    spr.fillRoundRect(
        x, y, w, h,
        6,
        C_PANEL
    );

    spr.setTextDatum(TL_DATUM);
    spr.setTextColor(C_MUTED, C_PANEL);

    spr.drawString(
        title,
        x + 6,
        y + 4,
        1
    );

    uint8_t font = 4;

    if (spr.textWidth(value, font) > w - 12)
    {
        font = 2;
    }

    spr.setTextColor(color, C_PANEL);

    spr.drawString(
        fitText(value, w - 12, font),
        x + 6,
        y + 17,
        font
    );
}

static void drawNotice(
    int y,
    const String &message,
    uint16_t color
)
{
    spr.fillRoundRect(
        6,
        y,
        W - 12,
        22,
        5,
        C_PANEL
    );

    spr.setTextDatum(TL_DATUM);
    spr.setTextColor(color, C_PANEL);

    spr.drawString(
        fitText(message, W - 24),
        12,
        y + 3,
        2
    );
}

// =====================================================
// HEADER
// =====================================================

static void drawStatusDot(
    int x,
    const char *name,
    bool connected
)
{
    tft.fillCircle(
        x,
        13,
        4,
        connected ? C_OK : C_BAD
    );

    tft.setTextColor(C_MUTED, C_PANEL);

    tft.drawString(name, x + 7, 6, 2);
}

static void drawHeader()
{
    tft.fillRect(
        0, 0,
        W,
        HEADER_H,
        C_PANEL
    );

    tft.setTextDatum(TL_DATUM);
    tft.setTextColor(C_ACCENT, C_PANEL);

    tft.drawString("SMART HOME", 6, 6, 2);

    char timeBuf[8] = "--:--";

    time_t now = time(nullptr);

    if (now > 1700000000)
    {
        time_t localTime =
            now + TZ_OFFSET_S;

        struct tm t;

        gmtime_r(&localTime, &t);

        snprintf(
            timeBuf,
            sizeof(timeBuf),
            "%02d:%02d",
            t.tm_hour,
            t.tm_min
        );
    }

    tft.setTextColor(C_TEXT, C_PANEL);

    tft.drawString(timeBuf, 155, 6, 2);

    drawStatusDot(
        244,
        "N",
        snap.linked
    );

    drawStatusDot(
        270,
        "W",
        WiFi.status() == WL_CONNECTED
    );

    drawStatusDot(
        296,
        "C",
        coreiot_connected()
    );
}

// =====================================================
// TAB BAR
// =====================================================

static void drawTabs()
{
    for (uint8_t i = 0; i < TAB_COUNT; i++)
    {
        int x = i * W / TAB_COUNT;

        int next = (i + 1) * W / TAB_COUNT;

        int width = next - x;

        bool selected = currentTab == i;

        tft.fillRect(
            x,
            H - TAB_H,
            width,
            TAB_H,
            selected ? C_ACCENT : C_PANEL
        );

        tft.drawFastVLine(
            x,
            H - TAB_H,
            TAB_H,
            C_LINE
        );

        tft.setTextColor(
            selected ? TFT_BLACK : C_TEXT,
            selected ? C_ACCENT : C_PANEL
        );

        tft.setTextDatum(MC_DATUM);

        tft.drawString(
            TAB_NAMES[i],
            x + width / 2,
            H - TAB_H / 2,
            2
        );
    }

    tft.setTextDatum(TL_DATUM);
}

// =====================================================
// WAITING / OFFLINE SCREEN
// =====================================================

static void drawOffline()
{
    // Show active tab even when ESP-NOW is offline.
    sectionTitle(TAB_NAMES[currentTab]);

    spr.setTextDatum(MC_DATUM);

    spr.setTextColor(C_BAD, C_BG);

    const char *status;

    if (!snap.linked)
    {
        status = "ESP-NOW OFFLINE";
    }
    else if (snap.everHadState)
    {
        status = "STATE DATA STALE";
    }
    else
    {
        status = "WAITING FOR STATE";
    }

    spr.drawString(
        status,
        W / 2,
        55,
        4
    );

    spr.setTextColor(C_MUTED, C_BG);

    spr.drawString(
        "Dang cho du lieu YoloUNO",
        W / 2,
        87,
        2
    );

    if (snap.everHadState)
    {
        uint32_t age =
            (millis() - snap.lastStateRx) /
            1000UL;

        spr.drawString(
            String("Last state: ") +
            age + " s ago",
            W / 2,
            110,
            2
        );
    }

    spr.drawString(
        "Khong hien thi du lieu cu",
        W / 2,
        143,
        2
    );

    if (!touchReady)
    {
        spr.setTextColor(C_WARN, C_BG);

        spr.drawString(
            "Touch not calibrated",
            W / 2,
            163,
            2
        );
    }

    spr.setTextDatum(TL_DATUM);
}

// =====================================================
// PAGE 1 - HOME
// =====================================================

static void drawHome()
{
    const SpState &s = snap.st;

    drawCard(
        4, 4, 102, 50,
        "TEMPERATURE",
        temperatureText(),
        s.temperature_x10 == INT16_MIN
            ? C_BAD : C_WARN
    );

    drawCard(
        109, 4, 102, 50,
        "HUMIDITY",
        humidityText(),
        s.humidity_x10 == INT16_MIN
            ? C_BAD : C_ACCENT
    );

    drawCard(
        214, 4, 102, 50,
        "SOIL",
        soilPercentText(),
        soilColor()
    );

    drawCard(
        4, 59, 102, 50,
        "LIGHT / 4 RGB",
        onOff(s.light_state),
        s.light_state ? C_WARN : C_MUTED
    );

    drawCard(
        109, 59, 102, 50,
        "DOOR",
        s.door_state == DOOR_OPEN
            ? "OPEN" : "CLOSED",
        s.door_state == DOOR_OPEN
            ? C_WARN : C_OK
    );

    drawCard(
        214, 59, 102, 50,
        "PUMP",
        onOff(s.pump_state),
        s.pump_state ? C_ACCENT : C_MUTED
    );

    drawLabel(
        119,
        "Fish feeder",
        s.feeder_state
            ? String("FEEDING")
            : modeText(s.feed_mode),
        s.feeder_state ? C_WARN : C_TEXT
    );

    drawLabel(
        140,
        "System",
        "YOLOUNO ONLINE",
        C_OK
    );

    if (s.visitor_alert)
    {
        drawNotice(
            158,
            "Visitor detected",
            C_WARN
        );
    }
    else if (snap.lastAlert[0])
    {
        drawNotice(
            158,
            String("Last: ") + snap.lastAlert,
            C_WARN
        );
    }
    else
    {
        drawNotice(
            158,
            "No recorded alert",
            C_OK
        );
    }
}

// =====================================================
// PAGE 2 - SMART SECURITY
// =====================================================

static void drawDoor()
{
    const SpState &s = snap.st;

    sectionTitle("SMART SECURITY");

    drawLabel(
        29,
        "Door",
        s.door_state == DOOR_OPEN
            ? "OPEN" : "CLOSED",
        s.door_state == DOOR_OPEN
            ? C_WARN : C_OK
    );

    drawLabel(
        49,
        "Auto close",
        s.door_state == DOOR_OPEN
            ? String(s.door_close_in_s) + " s"
            : String(snap.hasCfg ? snap.cfg.auto_close_s : YP_DOOR_AUTO_CLOSE_S) + " s"
    );

    drawLabel(
        69,
        "Visitor",
        s.visitor_alert
            ? "DETECTED" : "NONE",
        s.visitor_alert
            ? C_BAD : C_OK
    );

    drawLabel(
        89,
        "Distance",
        s.distance_cm >= 0
            ? String(s.distance_cm) + " cm"
            : String("INVALID")
    );

    drawLabel(
        109,
        "Detect threshold",
        String(YP_VISITOR_CM) + " cm"
    );

    drawLabel(
        129,
        "Remote unlock",
        "DISABLED",
        C_WARN
    );

    drawNotice(
        154,
        snap.lastAuth[0]
            ? String(snap.lastAuth)
            : String("RFID: No event"),
        C_ACCENT
    );
}

// =====================================================
// PAGE 3 - SMART LIVING
// =====================================================

static void drawLight()
{
    const SpState &s = snap.st;

    sectionTitle("SMART LIVING");

    uint16_t bg =
        s.light_state
            ? C_WARN
            : C_PANEL;

    spr.fillRoundRect(
        6,
        29,
        W - 12,
        47,
        7,
        bg
    );

    spr.setTextDatum(MC_DATUM);

    spr.setTextColor(
        s.light_state ? TFT_BLACK : C_TEXT,
        bg
    );

    spr.drawString(
        s.light_state ? "LIGHT ON" : "LIGHT OFF",
        W / 2,
        52,
        4
    );

    spr.setTextDatum(TL_DATUM);

    drawLabel(
        83,
        "RGB LEDs",
        String(YP_RGB_LED_COUNT)
    );

    drawLabel(
        103,
        "Mode",
        modeText(s.light_mode)
    );

    drawLabel(
        123,
        "Schedule ON",
        snap.hasCfg
            ? slotText(snap.cfg.light_on)
            : String("--")
    );

    drawLabel(
        143,
        "Schedule OFF",
        snap.hasCfg
            ? slotText(snap.cfg.light_off)
            : String("--")
    );

    spr.setTextColor(C_MUTED, C_BG);

    spr.drawString(
        "Color: local Button B",
        8,
        162,
        2
    );
}

// =====================================================
// PAGE 4 - SMART GARDEN
// =====================================================

static void drawGarden()
{
    const SpState &s = snap.st;

    sectionTitle("SMART GARDEN");

    drawLabel(
        28,
        "Soil moisture",
        soilPercentText(),
        soilColor()
    );

    drawLabel(
        47,
        "Soil ADC",
        soilValid()
            ? String(s.soil_raw)
            : String("INVALID"),
        soilColor()
    );

    drawLabel(
        66,
        "Soil zone",
        soilZone(),
        soilColor()
    );

    drawLabel(
        85,
        "Pump",
        onOff(s.pump_state),
        s.pump_state ? C_ACCENT : C_MUTED
    );

    drawLabel(
        104,
        "Water mode",
        modeText(s.water_mode)
    );

    drawLabel(
        123,
        "Water today",
        String(s.water_today_s) + " s"
    );

    drawLabel(
        142,
        "Last water",
        deviceTime(s.last_water_at)
    );

    spr.setTextColor(C_MUTED, C_BG);

    spr.drawString(
        "AUTO: soil control | Manual: 5s",
        8,
        162,
        2
    );
}

// =====================================================
// PAGE 5 - SMART AQUARIUM
// =====================================================

static void drawFish()
{
    const SpState &s = snap.st;

    sectionTitle("SMART AQUARIUM");

    drawLabel(
        29,
        "Feeder",
        s.feeder_state ? "FEEDING" : "IDLE",
        s.feeder_state ? C_WARN : C_OK
    );

    drawLabel(
        50,
        "Feed mode",
        modeText(s.feed_mode)
    );

    drawLabel(
        71,
        "Interval",
        String(snap.hasCfg ? snap.cfg.feed_min_interval_s : YP_FEED_INTERVAL_S) + " s"
    );

    drawLabel(
        92,
        "Duration",
        String(YP_FEED_DURATION_S) + " s"
    );

    drawLabel(
        113,
        "Feed today",
        String(s.feeds_today)
    );

    drawLabel(
        134,
        "Last feed",
        deviceTime(s.last_feed_at)
    );

    drawLabel(
        155,
        "Next feed",
        s.feed_mode == MODE_AUTO
            ? deviceTime(s.next_feed_at)
            : String("--")
    );
}

// =====================================================
// PAGE 6 - SYSTEM STATUS
// =====================================================

static void drawSetup()
{
    sectionTitle("SYSTEM STATUS");

    drawLabel(
        28,
        "ESP-NOW",
        snap.linked ? "CONNECTED" : "OFFLINE",
        snap.linked ? C_OK : C_BAD
    );

    drawLabel(
        47,
        "State data",
        stateFresh()
            ? "LIVE"
            : snap.everHadState
                ? "STALE"
                : "WAITING",
        stateFresh() ? C_OK : C_WARN
    );

    drawLabel(
        66,
        "Wi-Fi",
        WiFi.status() == WL_CONNECTED
            ? "CONNECTED" : "OFFLINE",
        WiFi.status() == WL_CONNECTED
            ? C_OK : C_BAD
    );

    drawLabel(
        85,
        "CoreIoT",
        coreiot_connected()
            ? "CONNECTED" : "OFFLINE",
        coreiot_connected() ? C_OK : C_BAD
    );

    drawLabel(
        104,
        "AP IP",
        WiFi.softAPIP().toString()
    );

    drawLabel(
        123,
        "Radio channel",
        String(WiFi.channel())
    );

    drawLabel(
        142,
        "YoloUNO config",
        snap.hasCfg ? "SYNCED" : "WAITING",
        snap.hasCfg ? C_OK : C_WARN
    );

    if (
        snap.toast[0] &&
        millis() - snap.toastAt < 6000
    )
    {
        uint16_t color =
            snap.toastKind == 2
                ? C_OK
                : snap.toastKind == 3
                    ? C_BAD
                    : C_WARN;

        spr.setTextColor(color, C_BG);

        spr.drawString(
            fitText(snap.toast, W - 16),
            8,
            162,
            2
        );
    }
    else
    {
        drawLabel(
            162,
            "Touch",
            touchReady
                ? "CALIBRATED"
                : "NOT READY",
            touchReady ? C_OK : C_WARN
        );
    }
}

// =====================================================
// DRAW ACTIVE PAGE
// =====================================================

static void drawBody()
{
    if (!spriteReady)
        return;

    spr.fillSprite(C_BG);

    spr.setTextDatum(TL_DATUM);

    if (
        currentTab != TAB_SETUP &&
        !stateFresh()
    )
    {
        drawOffline();
    }
    else
    {
        switch (currentTab)
        {
            case TAB_HOME:
                drawHome();
                break;

            case TAB_DOOR:
                drawDoor();
                break;

            case TAB_LIGHT:
                drawLight();
                break;

            case TAB_GARDEN:
                drawGarden();
                break;

            case TAB_FISH:
                drawFish();
                break;

            case TAB_SETUP:
                drawSetup();
                break;

            default:
                break;
        }
    }

    spr.pushSprite(0, BODY_Y);
}

// =====================================================
// TOUCH SERVICE
// =====================================================

static bool handleTouch()
{
    static bool pressed = false;

    static uint32_t releaseStarted = 0;
    static uint32_t lastDebug = 0;

    RawTouch raw = {};

    bool valid = readStableTouch(raw);

    uint32_t now = millis();

    int x = -1;
    int y = -1;

    bool mapped =
        valid &&
        convertTouch(raw, x, y);

    // Periodic diagnostic log.
    if (
        TOUCH_DEBUG &&
        now - lastDebug >= TOUCH_DEBUG_MS
    )
    {
        lastDebug = now;

        Serial.printf(
            "[TOUCH] RAW X=%u Y=%u Z=%u "
            "| SCREEN X=%d Y=%d | READY=%u\n",
            (unsigned)raw.x,
            (unsigned)raw.y,
            (unsigned)raw.z,
            x,
            y,
            (unsigned)touchReady
        );
    }

    // Release debounce.
    if (raw.z < TOUCH_THRESHOLD)
    {
        if (releaseStarted == 0)
        {
            releaseStarted = now;
        }

        if (
            now - releaseStarted >=
            TOUCH_RELEASE_MS
        )
        {
            pressed = false;
        }

        return false;
    }

    releaseStarted = 0;

    if (!mapped)
        return false;

    if (pressed)
        return false;

    // Accept one event for each press.
    pressed = true;

    Serial.printf(
        "[TOUCH] PRESS X=%d Y=%d Z=%u\n",
        x,
        y,
        (unsigned)raw.z
    );

    // Only bottom navigation bar is interactive.
    // Extra 6 pixels improve usability near the edge.
    if (y < H - TAB_H - 6)
    {
        return false;
    }

    uint8_t next = x * TAB_COUNT / W;

    if (next >= TAB_COUNT)
    {
        return false;
    }

    if (currentTab == next)
    {
        return false;
    }

    currentTab =
        static_cast<Tab>(next);

    Serial.printf(
        "[TOUCH] TAB -> %s\n",
        TAB_NAMES[currentTab]
    );

    drawTabs();

    return true;
}

// =====================================================
// SPRITE INITIALIZATION
// =====================================================

static bool initSprite()
{
    spr.setColorDepth(16);

    if (spr.createSprite(W, BODY_H))
    {
        Serial.println(
            "[TFT] Sprite 16-bit READY"
        );

        return true;
    }

    spr.deleteSprite();

    spr.setColorDepth(8);

    if (spr.createSprite(W, BODY_H))
    {
        Serial.println(
            "[TFT] Sprite 8-bit READY"
        );

        return true;
    }

    Serial.println(
        "[TFT] Sprite allocation FAILED"
    );

    return false;
}

// =====================================================
// TFT FREERTOS TASK
// =====================================================

void tft_display_task(void *pvParameters)
{
    (void)pvParameters;

    Serial.println(
        "[TFT] Starting TFT Touch Recovery V2"
    );

    tft.init();

    tft.setRotation(1);

#ifdef TFT_BL

    pinMode(TFT_BL, OUTPUT);

    digitalWrite(
        TFT_BL,
        TFT_BACKLIGHT_ON
    );

#endif

    tft.fillScreen(C_BG);

    // Automatic first-boot calibration.
    touchCalibrate();

    tft.fillScreen(C_BG);

    spriteReady = initSprite();

    Serial.printf(
        "[TFT] Heap: %u | PSRAM: %u\n",
        (unsigned)ESP.getFreeHeap(),
        (unsigned)ESP.getFreePsram()
    );

    if (!spriteReady)
    {
        tft.setTextColor(C_BAD, C_BG);

        tft.drawCentreString(
            "TFT memory error",
            W / 2,
            H / 2,
            2
        );

        vTaskDelete(nullptr);

        return;
    }

    snap = gateway_get_snapshot();

    drawHeader();
    drawTabs();
    drawBody();

    Serial.println(
        "[TFT] Display task READY"
    );

    uint32_t lastVersion = snap.version;

    uint32_t lastHeader = millis();

    uint32_t lastBody = millis();

    bool lastFresh = stateFresh();

    for (;;)
    {
        snap = gateway_get_snapshot();

        bool touched = handleTouch();

        uint32_t now = millis();

        bool fresh = stateFresh();

        if (
            now - lastHeader >=
            HEADER_REFRESH_MS
        )
        {
            lastHeader = now;

            drawHeader();
        }

        if (
            touched ||
            lastVersion != snap.version ||
            lastFresh != fresh ||
            now - lastBody >= BODY_REFRESH_MS
        )
        {
            lastVersion = snap.version;

            lastFresh = fresh;

            lastBody = now;

            drawBody();
        }

        vTaskDelay(
            pdMS_TO_TICKS(TFT_TASK_MS)
        );
    }
}