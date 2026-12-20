// =====================================================================
// SmartProto.h
// SMART LIVING IoT - YOLOUNO & N16R8
// ESP-NOW Communication Protocol
// Stage 09 & 10
// =====================================================================

#pragma once

#include <stdint.h>
#include <string.h>

// =====================================================================
// PROTOCOL CONFIGURATION
// =====================================================================

#define SP_MAGIC   0x5A4C
#define SP_VERSION 1

// =====================================================================
// MESSAGE TYPE
// =====================================================================

enum SpMsgType : uint8_t {
    SP_HELLO      = 1,
    SP_HELLO_ACK  = 2,
    SP_STATE      = 3,
    SP_EVENT      = 4,
    SP_CMD        = 5,
    SP_ACK        = 6,
    SP_CONFIG     = 7,
    SP_CONFIG_REQ = 8,
    SP_CONFIG_REP = 9,
    SP_TIME       = 10
};

// =====================================================================
// COMMAND / EVENT SOURCE
// =====================================================================

enum SpSource : uint8_t {
    SRC_LOCAL    = 0,
    SRC_TFT      = 1,
    SRC_WEB      = 2,
    SRC_COREIOT  = 3,
    SRC_SCHEDULE = 4,
    SRC_AUTO     = 5
};

// =====================================================================
// COMMAND ACTION
// =====================================================================

enum SpAction : uint8_t {
    ACT_NONE        = 0,
    ACT_LIGHT_SET   = 1,
    ACT_LIGHT_TOGGLE = 2,
    ACT_WATER_NOW   = 3,
    ACT_PUMP_STOP   = 4,
    ACT_FEED_NOW    = 5,
    ACT_WATER_MODE  = 6,
    ACT_FEED_MODE   = 7,
    ACT_DOOR_OPEN   = 8,
    ACT_DOOR_CLOSE  = 9,
    ACT_CLEAR_ALERT = 10,
    ACT_LIGHT_MODE  = 11
};

// =====================================================================
// OPERATING MODE
// =====================================================================

enum SpMode : uint8_t {
    MODE_MANUAL   = 0,
    MODE_AUTO     = 1,
    MODE_SCHEDULE = 2
};

// =====================================================================
// COMMAND RESPONSE
// =====================================================================

enum SpReason : uint8_t {
    RS_OK        = 0,
    RS_BUSY      = 1,
    RS_COOLDOWN  = 2,
    RS_LIMIT     = 3,
    RS_FORBIDDEN = 4,
    RS_BAD_PIN   = 5,
    RS_BAD_ARG   = 6,
    RS_DUPLICATE = 7,
    RS_TIMEOUT   = 8,
    RS_NO_LINK   = 9,
    RS_LOCKED    = 10,
    RS_SOIL_WET  = 11
};

// =====================================================================
// SYSTEM EVENTS
// =====================================================================

enum SpEvent : uint8_t {
    EV_BOOT         = 0,
    EV_VISITOR      = 1,
    EV_VISITOR_GONE = 2,
    EV_RFID_OK      = 3,
    EV_RFID_FAIL    = 4,
    EV_PIN_OK       = 5,
    EV_PIN_FAIL     = 6,
    EV_DOOR_OPEN    = 7,
    EV_DOOR_CLOSED  = 8,
    EV_LOCKOUT      = 9,
    EV_LIGHT        = 10,
    EV_WATER_START  = 11,
    EV_WATER_END    = 12,
    EV_WATER_ERROR  = 13,
    EV_FEED         = 14,
    EV_KEY          = 15
};

// =====================================================================
// DOOR STATE
// =====================================================================

enum DoorState : uint8_t {
    DOOR_CLOSED = 0,
    DOOR_OPEN   = 1
};

// =====================================================================
// PACKED PROTOCOL STRUCTURES
// =====================================================================

#pragma pack(push, 1)

// =====================================================================
// COMMON HEADER
// =====================================================================

struct SpHeader {
    uint16_t magic;
    uint8_t version;
    uint8_t type;
    uint32_t seq;
};

// =====================================================================
// HELLO / HELLO ACK
// =====================================================================

struct SpHello {
    SpHeader h;
    uint8_t channel;
};

// =====================================================================
// SYSTEM STATE
// =====================================================================

struct SpState {

    SpHeader h;

    // SYSTEM
    uint32_t uptime_s;
    uint32_t epoch;

    // DEVICE STATE
    uint8_t door_state;
    uint8_t light_state;
    uint8_t pump_state;
    uint8_t feeder_state;

    // SECURITY
    uint8_t visitor_alert;
    uint8_t lockout;

    // OPERATING MODE
    uint8_t water_mode;
    uint8_t feed_mode;
    uint8_t light_mode;

    // SYSTEM TIME
    uint8_t time_valid;

    // ENVIRONMENT
    uint16_t soil_raw;
    uint8_t soil_percent;

    int16_t distance_cm;

    int16_t temperature_x10;
    int16_t humidity_x10;

    // SMART AQUARIUM
    uint32_t last_feed_at;
    uint32_t next_feed_at;

    // SMART GARDEN
    uint32_t last_water_at;

    uint16_t water_today_s;
    uint8_t feeds_today;

    // SMART DOOR
    uint8_t door_close_in_s;
};

// =====================================================================
// EVENT MESSAGE
// =====================================================================

struct SpEventMsg {

    SpHeader h;

    uint8_t event;
    uint8_t source;

    int32_t value;

    uint32_t epoch;

    char text[48];
};

// =====================================================================
// COMMAND MESSAGE
// =====================================================================

struct SpCmd {

    SpHeader h;

    uint32_t command_id;

    uint8_t source;
    uint8_t action;

    int32_t arg;

    char pin[9];
};

// =====================================================================
// COMMAND ACK
// =====================================================================

struct SpAck {

    SpHeader h;

    uint32_t command_id;

    uint8_t action;
    uint8_t ok;
    uint8_t reason;
};

// =====================================================================
// SCHEDULE SLOT
// =====================================================================

struct SpSlot {

    uint8_t enabled;

    uint8_t hour;
    uint8_t minute;

    // bit0 = Sunday
    // bit6 = Saturday

    uint8_t days;
};

#define SP_WATER_SLOTS 2
#define SP_FEED_SLOTS  3

// =====================================================================
// SYSTEM CONFIGURATION
// =====================================================================

struct SpConfig {

    // =================================================
    // SMART LIGHTING
    // =================================================

    uint8_t light_mode;

    SpSlot light_on;
    SpSlot light_off;

    // =================================================
    // SMART GARDEN
    // =================================================

    uint8_t water_mode;

    uint8_t soil_threshold;
    uint8_t soil_wet_limit;

    uint16_t soil_raw_dry;
    uint16_t soil_raw_wet;

    uint8_t pump_burst_s;

    uint16_t soak_wait_s;

    uint8_t max_bursts;

    uint16_t max_water_day_s;

    // Legacy schedule fields
    SpSlot water_slots[SP_WATER_SLOTS];

    // =================================================
    // SMART AQUARIUM
    // =================================================

    uint8_t feed_mode;

    uint16_t feed_open_ms;

    uint16_t feed_min_interval_s;

    uint8_t feed_max_day;

    // Legacy schedule fields
    SpSlot feed_slots[SP_FEED_SLOTS];

    // =================================================
    // SMART DOOR
    // =================================================

    uint8_t auto_close_s;

    uint8_t allow_remote_door;

    uint8_t max_wrong;

    uint16_t lockout_s;

    char pin[9];

    // =================================================
    // SMART SECURITY
    // =================================================

    uint16_t visitor_cm;

    uint16_t visitor_cooldown_s;
};

// =====================================================================
// CONFIGURATION MESSAGE
// =====================================================================

struct SpConfigMsg {

    SpHeader h;

    SpConfig cfg;
};

// =====================================================================
// TIME SYNCHRONIZATION
// =====================================================================

struct SpTime {

    SpHeader h;

    uint32_t epoch;

    int32_t tz_offset_s;
};

#pragma pack(pop)

// =====================================================================
// COMPILE-TIME SIZE VALIDATION
// =====================================================================

static_assert(
    sizeof(SpState) <= 250,
    "SpState too large"
);

static_assert(
    sizeof(SpConfigMsg) <= 250,
    "SpConfigMsg too large"
);

static_assert(
    sizeof(SpEventMsg) <= 250,
    "SpEventMsg too large"
);

static_assert(
    sizeof(SpCmd) <= 250,
    "SpCmd too large"
);

static_assert(
    sizeof(SpAck) <= 250,
    "SpAck too large"
);

// =====================================================================
// INITIALIZE MESSAGE HEADER
// =====================================================================

inline void spInitHeader(
    SpHeader &h,
    SpMsgType t,
    uint32_t seq
) {

    h.magic = SP_MAGIC;

    h.version = SP_VERSION;

    h.type = t;

    h.seq = seq;
}

// =====================================================================
// VALIDATE RECEIVED PACKET
// =====================================================================

inline bool spValid(
    const uint8_t *data,
    int len
) {

    if (data == nullptr) {
        return false;
    }

    if (len < (int)sizeof(SpHeader) ||
        len > 250) {

        return false;
    }

    const SpHeader *h =
        (const SpHeader *)data;

    if (h->magic != SP_MAGIC) {
        return false;
    }

    if (h->version != SP_VERSION) {
        return false;
    }

    if (h->type < SP_HELLO ||
        h->type > SP_TIME) {

        return false;
    }

    return true;
}

// =====================================================================
// DEFAULT SYSTEM CONFIGURATION
// =====================================================================

inline void spDefaultConfig(SpConfig &c) {

    memset(&c, 0, sizeof(c));

    // =================================================
    // SMART LIGHTING
    // =================================================

    c.light_mode = MODE_MANUAL;

    c.light_on = {
        1, 18, 0, 0x7F
    };

    c.light_off = {
        1, 22, 30, 0x7F
    };

    // =================================================
    // SMART GARDEN
    // =================================================

    c.water_mode = MODE_AUTO;

    c.soil_threshold = 35;

    c.soil_wet_limit = 70;

    // Legacy calibration.
    // Actual sensor calibration is handled
    // by the sensor module.

    c.soil_raw_dry = 3000;

    c.soil_raw_wet = 1300;

    // AUTO watering duration: 3 seconds

    c.pump_burst_s = 3;

    c.soak_wait_s = 30;

    c.max_bursts = 3;

    // Preserve legacy daily safety limit

    c.max_water_day_s = 60;

    // Legacy watering schedules disabled.
    // AUTO watering is handled by pump_control.

    c.water_slots[0] = {
        0, 6, 30, 0x7F
    };

    c.water_slots[1] = {
        0, 17, 30, 0x7F
    };

    // =================================================
    // SMART AQUARIUM
    // =================================================

    c.feed_mode = MODE_AUTO;

    // Servo feeding duration: 3 seconds

    c.feed_open_ms = 3000;

    // AUTO feeding interval: 30 seconds

    c.feed_min_interval_s = 30;

    // Preserve legacy limit until demo policy
    // is explicitly finalized.

    c.feed_max_day = 6;

    // Legacy feeding schedules disabled.
    // AUTO feeding is handled by feeder_control.

    c.feed_slots[0] = {
        0, 7, 0, 0x7F
    };

    c.feed_slots[1] = {
        0, 18, 0, 0x7F
    };

    c.feed_slots[2] = {
        0, 12, 0, 0x7F
    };

    // =================================================
    // SMART DOOR
    // =================================================

    c.auto_close_s = 5;

    // Remote door opening disabled by default

    c.allow_remote_door = 0;

    // Maximum incorrect PIN attempts

    c.max_wrong = 3;

    // PIN lockout duration: 30 seconds

    c.lockout_s = 30;

    strncpy(
        c.pin,
        "12345",
        sizeof(c.pin) - 1
    );

    c.pin[sizeof(c.pin) - 1] = '\0';

    // =================================================
    // SMART SECURITY
    // =================================================

    // Visitor detection threshold: 10 cm

    c.visitor_cm = 10;

    c.visitor_cooldown_s = 10;
}

// =====================================================================
// COMMAND RESPONSE TEXT
// =====================================================================

inline const char *spReasonText(uint8_t r) {

    switch (r) {

        case RS_OK:
            return "OK";

        case RS_BUSY:
            return "Thiet bi dang ban";

        case RS_COOLDOWN:
            return "Chua het thoi gian nghi";

        case RS_LIMIT:
            return "Vuot gioi han";

        case RS_FORBIDDEN:
            return "Khong cho phep";

        case RS_BAD_PIN:
            return "Sai mat khau";

        case RS_BAD_ARG:
            return "Tham so sai";

        case RS_DUPLICATE:
            return "Lenh trung";

        case RS_TIMEOUT:
            return "Qua han (timeout)";

        case RS_NO_LINK:
            return "Mat ket noi ESP-NOW";

        case RS_LOCKED:
            return "Dang khoa tam";

        case RS_SOIL_WET:
            return "Dat con du am";

        default:
            return "Loi";
    }
}

// =====================================================================
// EVENT NAME
// =====================================================================

inline const char *spEventName(uint8_t e) {

    switch (e) {

        case EV_BOOT:
            return "boot";

        case EV_VISITOR:
            return "visitor";

        case EV_VISITOR_GONE:
            return "visitor_gone";

        case EV_RFID_OK:
            return "rfid_ok";

        case EV_RFID_FAIL:
            return "rfid_fail";

        case EV_PIN_OK:
            return "pin_ok";

        case EV_PIN_FAIL:
            return "pin_fail";

        case EV_DOOR_OPEN:
            return "door_open";

        case EV_DOOR_CLOSED:
            return "door_closed";

        case EV_LOCKOUT:
            return "lockout";

        case EV_LIGHT:
            return "light";

        case EV_WATER_START:
            return "water_start";

        case EV_WATER_END:
            return "water_end";

        case EV_WATER_ERROR:
            return "water_error";

        case EV_FEED:
            return "feed";

        case EV_KEY:
            return "key";

        default:
            return "unknown";
    }
}

// =====================================================================
// SOURCE NAME
// =====================================================================

inline const char *spSourceName(uint8_t s) {

    switch (s) {

        case SRC_LOCAL:
            return "local";

        case SRC_TFT:
            return "tft";

        case SRC_WEB:
            return "web";

        case SRC_COREIOT:
            return "coreiot";

        case SRC_SCHEDULE:
            return "schedule";

        case SRC_AUTO:
            return "auto";

        default:
            return "?";
    }
}

// =====================================================================
// ACTION NAME
// =====================================================================

inline const char *spActionName(uint8_t a) {

    switch (a) {

        case ACT_LIGHT_SET:
            return "light_set";

        case ACT_LIGHT_TOGGLE:
            return "light_toggle";

        case ACT_WATER_NOW:
            return "water_now";

        case ACT_PUMP_STOP:
            return "pump_stop";

        case ACT_FEED_NOW:
            return "feed_now";

        case ACT_WATER_MODE:
            return "water_mode";

        case ACT_FEED_MODE:
            return "feed_mode";

        case ACT_DOOR_OPEN:
            return "door_open";

        case ACT_DOOR_CLOSE:
            return "door_close";

        case ACT_CLEAR_ALERT:
            return "clear_alert";

        case ACT_LIGHT_MODE:
            return "light_mode";

        default:
            return "none";
    }
}

// =====================================================================
// END OF SMART PROTOCOL
// =====================================================================
