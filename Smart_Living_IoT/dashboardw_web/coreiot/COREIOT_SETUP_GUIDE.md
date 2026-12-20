# SMART LIVING IoT — COREIOT SETUP

## 1. System architecture

YoloUNO
    <-> ESP-NOW
N16R8
    <-> Local MQTT
Mosquitto
    <-> Node.js Backend
CoreIoT Cloud

YoloUNO is the source of truth.

Node.js Backend is the only CoreIoT MQTT gateway.

N16R8 must not create another connection
using the same CoreIoT device access token.

## 2. Gateway Device

Create or select a CoreIoT device:

SmartLiving_Gateway_N16R8

Enable the Gateway option.

Copy the MQTT device access token.

Set COREIOT_ACCESS_TOKEN in the root .env file.

Do not commit the token to Git.

## 3. Child Devices

The Backend uses these child device names:

1. SmartLiving_Door_Security
2. SmartLiving_Lighting
3. SmartLiving_Garden
4. SmartLiving_Fish_Feeder

Devices are registered through Gateway MQTT
after confirmed hardware availability.

## 4. Cloud MQTT

Gateway API:

v1/gateway/connect
v1/gateway/disconnect
v1/gateway/telemetry
v1/gateway/attributes
v1/gateway/rpc

Direct Gateway API:

v1/devices/me/telemetry
v1/devices/me/attributes
v1/devices/me/rpc/request/+
v1/devices/me/rpc/response/{id}

Use the MQTT endpoint and TLS port
provided by the CoreIoT administrator.

Do not disable TLS certificate verification.

## 5. Gateway monitoring keys

gateway_online
wifi_connected
espnow_connected
data_origin
data_stale
telemetry_stale
state_valid
ready_for_commands
system_status
last_state_at
last_telemetry_at

## 6. Door Device

Attributes:

door_state
door_open
visitor_alert
visitor_detected
door_close_in_s
lockout
distance_cm_valid

Telemetry:

distance_cm
security_event
security_event_id
security_severity

Supported RPC:

closeDoor -> {}
clearAlert -> {}
getDoorState -> no parameter

unlockDoor -> {"pin":"<4-8 digits>"}
setDoorLocked -> true (close only)
updateConfig -> {"auto_close_seconds":2..20}

YoloUNO checks the PIN. Three wrong attempts
lock the door temporarily.
RFID authorization belongs to YoloUNO.
Keypad is disabled.

## 7. Lighting Device

Attributes:

light_state
light_on
light_mode

Supported RPC:

setLight -> true or false
toggleLight -> {}
setLightMode -> "MANUAL" or "SCHEDULE"
getLightState -> no parameter
getLightMode -> no parameter

setLightSchedule -> {"enabled":true,"config":{"on_time":"18:00","off_time":"22:30","days":[1,2,3,4,5,6,7]}}

Days: 1 = Monday, 7 = Sunday.

## 8. Garden Device

Attributes:

pump_state
pump_on
water_today_s

Telemetry:

temperature_c
humidity_c

Validity attributes:

temperature_c_valid
humidity_c_valid

Supported RPC:

waterNow -> {} or {"duration_sec":2..15}
setWateringSchedule -> {"enabled":true,"config":{"slots":["07:00"],"days":[1]}} (max 2 slots)
updateConfig -> {"pump_duration_sec":2..15}
stopPump -> {}
getPumpState -> no parameter

Watering runs on demand or by schedule.

Without duration_sec YoloUNO uses pump_duration_sec.

## 9. Fish Feeder Device

Attributes:

feeder_state
feeder_active
feeder_mode
feeder_auto
feed_interval_s
feeds_today
last_feed_at
next_feed_at

Supported RPC:

feedNow -> {"portion":1}
setFeederMode -> "AUTO" or "MANUAL"
setFeedSchedule -> {"enabled":true,"config":{"slots":["08:00"],"days":[1]}} (max 3 slots)
getFeederMode -> no parameter
getFeederState -> no parameter

Automatic feeding interval belongs to YoloUNO.

## 9b. Gateway Device

setPanelSwitch -> {"key":"light_on|pump_on|feeder_auto","value":"true|false"}
triggerScene -> "water_now", "feed_now" or "all_auto"

## 10. RPC Results

ACK:
The command was acknowledged.

NACK:
The command was rejected.

TIMEOUT:
The final command result is unconfirmed.

ACK must not be treated as a replacement
for a new physical state report.

Never automatically retry actuator commands.

Use two-way RPC widgets.
Recommended RPC timeout: at least 15000 ms.

## 11. Command monitoring

last_command_id
last_command_action
last_command_source
last_command_result
last_command_reason
last_command_latency_ms
last_command_at

## 12. Dashboard safety rules

The original bundled dashboard JSON is
a legacy reference only.

Remove widgets for:

- Keypad
- Remote RFID registration
- Shared attribute actuator controls

Configure current device attributes and
two-way RPC methods from sections 6 to 9.

Display current values only when:

state_valid = true
data_stale = false

For sensor values also require:

telemetry_stale = false
the corresponding field_valid = true

If these conditions are not met,
label old values as historical or unavailable.

Do not display historical values as live.

## 13. Dashboard import

Automatic dashboard import is disabled by default.

COREIOT_DASHBOARD_AUTO_IMPORT=false

The old JSON must be reviewed and updated
before automatic import can be enabled.

Use a separate temporary CoreIoT REST credential.
The MQTT gateway token is not a REST admin token.

The bootstrap script never overwrites
an existing dashboard.

## 14. Simulation isolation

SIMULATION mode never connects to CoreIoT.

Simulation results are not hardware test results.

## 15. Verification

Hardware state and telemetry must first be
confirmed on the local Dashboard.

Next verify CoreIoT telemetry.

Then verify two-way RPC, ACK/NACK, physical
actuation, offline handling, and reconnection.

STATUS: NOT EVALUATED
