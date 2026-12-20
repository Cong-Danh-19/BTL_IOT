#include "global.h"
#include "config_store.h"

#include <Preferences.h>
#include <algorithm>
#include <cstring>

// =====================================================
// NVS STORAGE
// =====================================================

static Preferences prefs;

static bool opened = false;

// =====================================================
// OPEN NVS
// =====================================================

static bool ensureOpen()
{
    if (!opened)
    {
        opened = prefs.begin(
            "btl_iot",
            false
        );
    }

    return opened;
}

// =====================================================
// NORMALIZE CONFIGURATION
// =====================================================

// Khung gio sai -> tat va bo trong (days = 0 nghia la khong dung)
static void normalizeSlot(SpSlot &slot)
{
    slot.enabled = slot.enabled ? 1 : 0;

    slot.days &= 0x7F;

    if (slot.hour > 23 || slot.minute > 59)
    {
        slot = {0, 0, 0, 0};
    }

    if (slot.days == 0)
    {
        slot.enabled = 0;
    }
}

static void normalize()
{
    normalizeSlot(glob_cfg.light_on);
    normalizeSlot(glob_cfg.light_off);

    for (SpSlot &slot : glob_cfg.water_slots)
    {
        normalizeSlot(slot);
    }

    for (SpSlot &slot : glob_cfg.feed_slots)
    {
        normalizeSlot(slot);
    }

    // =================================================
    // FIXED DEMO PASSWORD: 12345
    // =================================================

    memset(
        glob_cfg.pin,
        0,
        sizeof(glob_cfg.pin)
    );

    strcpy(
        glob_cfg.pin,
        "12345"
    );

    glob_cfg.allow_remote_door = CFG_REMOTE_DOOR;

    // =================================================
    // THAM SO CAU HINH TU WEB: giu gia tri neu hop le,
    // ngoai khoang -> ve mac dinh (truoc day bi ep co dinh)
    // =================================================

    if (glob_cfg.pump_burst_s < CFG_PUMP_S_MIN ||
        glob_cfg.pump_burst_s > CFG_PUMP_S_MAX)
    {
        glob_cfg.pump_burst_s = CFG_PUMP_S_DEF;
    }

    if (glob_cfg.auto_close_s < CFG_AUTO_CLOSE_MIN ||
        glob_cfg.auto_close_s > CFG_AUTO_CLOSE_MAX)
    {
        glob_cfg.auto_close_s = CFG_AUTO_CLOSE_DEF;
    }

    if (glob_cfg.feed_min_interval_s < CFG_FEED_GAP_MIN ||
        glob_cfg.feed_min_interval_s > CFG_FEED_GAP_MAX)
    {
        glob_cfg.feed_min_interval_s = CFG_FEED_GAP_DEF;
    }

    // =================================================
    // VALIDATE FEEDING MODE
    // =================================================

    if (
        glob_cfg.feed_mode != MODE_AUTO &&
        glob_cfg.feed_mode != MODE_MANUAL
    )
    {
        glob_cfg.feed_mode = MODE_AUTO;
    }
}

// =====================================================
// SAVE CONFIGURATION
// =====================================================

void config_save()
{
    xSemaphoreTakeRecursive(
        xStateMutex,
        portMAX_DELAY
    );

    normalize();

    if (
        !ensureOpen() ||
        prefs.putBytes(
            "cfg",
            &glob_cfg,
            sizeof(glob_cfg)
        ) != sizeof(glob_cfg)
    )
    {
        Serial.println(
            "[CFG] Save failed"
        );
    }

    xSemaphoreGiveRecursive(
        xStateMutex
    );
}

// =====================================================
// LOAD CONFIGURATION
// =====================================================

void config_load()
{
    xSemaphoreTakeRecursive(
        xStateMutex,
        portMAX_DELAY
    );

    // ===== LOAD DEFAULT CONFIGURATION =====

    spDefaultConfig(
        glob_cfg
    );

    // ===== RESTORE SAVED CONFIGURATION =====

    if (
        ensureOpen() &&
        prefs.isKey("cfg") &&
        prefs.getBytesLength("cfg") ==
        sizeof(glob_cfg)
    )
    {
        if (
            prefs.getBytes(
                "cfg",
                &glob_cfg,
                sizeof(glob_cfg)
            ) != sizeof(glob_cfg)
        )
        {
            spDefaultConfig(
                glob_cfg
            );
        }
    }

    // ===== APPLY FIXED SETTINGS =====

    normalize();

    // Firmware truoc khong chay lich tuoi / cho an. Lan dau len ban nay
    // tat cac khung gio cu con trong NVS de bom khong tu chay bat ngo.

    if (store_get_u32("schedVer", 0) < 1)
    {
        for (SpSlot &slot : glob_cfg.water_slots)
        {
            slot.enabled = 0;
        }

        for (SpSlot &slot : glob_cfg.feed_slots)
        {
            slot.enabled = 0;
        }

        config_save();

        store_put_u32("schedVer", 1);
    }

    // ===== RESTORE LAST FEEDING TIME =====

    glob_last_feed_at = store_get_u32(
        "lastFeed",
        0
    );

    // ===== RESTORE DAILY FEEDING COUNTER =====

    glob_feeds_today =
        std::min<uint32_t>(
            store_get_u32(
                "feedsDay",
                0
            ),
            255
        );

    // ===== RESTORE DAILY WATERING COUNTER =====

    glob_water_today_s =
        std::min<uint32_t>(
            store_get_u32(
                "waterDay",
                0
            ),
            65535
        );

    xSemaphoreGiveRecursive(
        xStateMutex
    );

    // ===== CONFIGURATION LOG =====

    Serial.println(
        "[CFG] Configuration ready"
    );

    Serial.println(
        "[CFG] Keypad PIN length: 5"
    );

    Serial.printf(
        "[CFG] Auto door close: %u seconds\n",
        (unsigned)glob_cfg.auto_close_s
    );

    Serial.printf(
        "[CFG] Watering burst: %u seconds\n",
        (unsigned)glob_cfg.pump_burst_s
    );

    Serial.printf(
        "[CFG] Remote door (PIN): %s\n",
        glob_cfg.allow_remote_door ? "ENABLED" : "DISABLED"
    );
}

// =====================================================
// FACTORY RESET CONFIGURATION
// =====================================================

void config_reset_default()
{
    xSemaphoreTakeRecursive(
        xStateMutex,
        portMAX_DELAY
    );

    if (ensureOpen())
    {
        prefs.clear();
    }

    spDefaultConfig(
        glob_cfg
    );

    normalize();

    config_save();

    xSemaphoreGiveRecursive(
        xStateMutex
    );

    Serial.println(
        "[CFG] Factory defaults restored"
    );
}

// =====================================================
// UPDATE CONFIGURATION
// =====================================================

void config_set(const SpConfig &cfg)
{
    xSemaphoreTakeRecursive(
        xStateMutex,
        portMAX_DELAY
    );

    glob_cfg = cfg;

    config_save();

    xSemaphoreGiveRecursive(
        xStateMutex
    );
}

// =====================================================
// READ UINT32 FROM NVS
// =====================================================

uint32_t store_get_u32(
    const char *key,
    uint32_t def
)
{
    xSemaphoreTakeRecursive(
        xStateMutex,
        portMAX_DELAY
    );

    uint32_t v =
        ensureOpen()
            ? prefs.getUInt(
                key,
                def
            )
            : def;

    xSemaphoreGiveRecursive(
        xStateMutex
    );

    return v;
}

// =====================================================
// WRITE UINT32 TO NVS
// =====================================================

void store_put_u32(
    const char *key,
    uint32_t value
)
{
    xSemaphoreTakeRecursive(
        xStateMutex,
        portMAX_DELAY
    );

    if (
        !ensureOpen() ||
        prefs.putUInt(
            key,
            value
        ) != sizeof(uint32_t)
    )
    {
        Serial.printf(
            "[NVS] Write failed: %s\n",
            key
        );
    }

    xSemaphoreGiveRecursive(
        xStateMutex
    );
}
// =====================================================
// CONFIG ACCESSORS (doc glob_cfg co khoa)
// =====================================================

uint32_t cfg_door_close_ms()
{
    xSemaphoreTakeRecursive(xStateMutex, portMAX_DELAY);
    uint32_t v = (uint32_t)glob_cfg.auto_close_s * 1000UL;
    xSemaphoreGiveRecursive(xStateMutex);
    return v;
}

uint32_t cfg_pump_ms()
{
    xSemaphoreTakeRecursive(xStateMutex, portMAX_DELAY);
    uint32_t v = (uint32_t)glob_cfg.pump_burst_s * 1000UL;
    xSemaphoreGiveRecursive(xStateMutex);
    return v;
}

uint32_t cfg_feed_interval_ms()
{
    xSemaphoreTakeRecursive(xStateMutex, portMAX_DELAY);
    uint32_t v = (uint32_t)glob_cfg.feed_min_interval_s * 1000UL;
    xSemaphoreGiveRecursive(xStateMutex);
    return v;
}
