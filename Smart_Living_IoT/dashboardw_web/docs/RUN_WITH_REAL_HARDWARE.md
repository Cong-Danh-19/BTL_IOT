# RUN SMART LIVING IoT WITH REAL HARDWARE

## 1. Prepare the system

Required:

- YoloUNO ESP32-S3
- ESP32-S3 N16R8
- Tested sensors and actuators
- USB data cables
- Safe hardware power supply
- Windows PC with Docker Desktop
- Shared local Wi-Fi network

Do not power a board that exhibits
overheating, unstable power or damaged wiring.

## 2. Configure backend mode

In the root .env file:

IOT_MODE=HARDWARE
SIMULATOR_ENABLED=false
COREIOT_ENABLED=false

Start local hardware verification first.

## 3. Configure API authentication

Set a random API_ACCESS_TOKEN
with at least 32 characters.

The frontend reads this token from
the login form.

Do not embed the token in React source.

## 4. Configure local MQTT

Backend account:

LOCAL_MQTT_USERNAME=smartliving_backend

N16R8 account:

N16R8_MQTT_USERNAME=smartliving_n16r8

Use separate random passwords.

The N16R8 firmware must use the
N16R8 account and matching password.

## 5. Determine the host IP

Windows:

ipconfig

Find the active Wi-Fi adapter IPv4 address.

Use this address as the MQTT broker
host in N16R8 firmware.

Do not use localhost on N16R8.

Do not use mosquitto as the ESP32 hostname.

## 6. MQTT topics

Publish from N16R8:

smartliving/n16r8/status
smartliving/n16r8/state
smartliving/n16r8/telemetry
smartliving/n16r8/event
smartliving/n16r8/ack

Subscribe from N16R8:

smartliving/n16r8/command

Command retain must be false.

## 7. Heartbeat contract

Example:

{
  "online": true,
  "wifi_connected": true,
  "espnow_connected": true
}

Send periodically.

Recommended heartbeat interval: 2 seconds.

Gateway MQTT connectivity and
ESP-NOW connectivity are independent.

## 8. State contract

Example state report:

{
  "door_state": "CLOSED",
  "light_state": "OFF",
  "pump_state": "OFF",
  "feeder_state": "IDLE",
  "visitor_alert": "NONE",
  "light_mode": "MANUAL",
  "feeder_mode": "MANUAL"
}

These are example values only.

The firmware must report actual states.

The backend requires periodic
complete physical state reports.

## 9. Telemetry contract

Example:

{
  "temperature_c": 29.2,
  "humidity_c": 68.0,
  "distance_cm": 7
}

These values are examples only.

Invalid or unavailable data must be null.

Do not use random measurements or
insert default sensor values.

## 10. Command lifecycle

Backend generates unique command ID.

Backend validates command and payload.

N16R8 receives MQTT command.

N16R8 maps command to SmartProto.

YoloUNO validates and executes
the physical command.

N16R8 returns application ACK or NACK.

YoloUNO reports actual physical state.

Backend updates confirmed state.

An MQTT broker PUBACK is not
an application-level command ACK.

## 11. Command mapping

SET_LIGHT -> ACT_LIGHT_SET
TOGGLE_LIGHT -> ACT_LIGHT_TOGGLE
SET_LIGHT_MODE -> ACT_LIGHT_MODE

WATER_NOW -> ACT_WATER_NOW
PUMP_STOP -> ACT_PUMP_STOP

SET_FEEDER_MODE -> ACT_FEED_MODE
FEED_NOW -> ACT_FEED_NOW

CLOSE_DOOR -> ACT_DOOR_CLOSE
CLEAR_ALERT -> ACT_CLEAR_ALERT

The exact MQTT JSON command fields
must match backend protocol.js.

Do not substitute the legacy gateway snippet
for the current firmware implementation.

## 12. Startup order

Step 1:
Start Docker Desktop.

Step 2:
Run the project preflight script.

Step 3:
Build and start Docker Compose services.

Step 4:
Check backend and broker logs.

Step 5:
Boot YoloUNO and inspect serial output.

Step 6:
Boot N16R8 and inspect serial output.

Step 7:
Confirm Wi-Fi, MQTT and ESP-NOW.

Step 8:
Open Web Dashboard.

Step 9:
Check sensor values and hardware state.

Step 10:
Perform supervised actuator tests.

Step 11:
Configure and enable CoreIoT.

## 13. Expected connectivity

Backend online:
HTTP API available.

Broker connected:
Backend connected to Mosquitto.

Gateway online:
Fresh N16R8 heartbeat received.

ESP-NOW connected:
Physical YoloUNO communication confirmed.

State fresh:
Recent complete state report available.

Telemetry fresh:
Recent sensor report available.

Ready for commands:
Required links and state are confirmed.

## 14. Troubleshooting

### MQTT connected but hardware offline

Check:

- ESP-NOW peer MAC addresses
- Wi-Fi channel compatibility
- SmartProto version
- YoloUNO power
- N16R8 heartbeat contents

### MQTT authentication failed

Check:

- N16R8 MQTT username
- N16R8 MQTT password
- Broker port
- ACL topic prefix

### Dashboard cannot login

Check:

- API_ACCESS_TOKEN in .env
- Backend container environment
- Backend startup logs
- Nginx reverse proxy

### Sensor values missing

Check:

- Sensor module operation
- Actual telemetry JSON field names
- State and telemetry freshness
- Firmware validity flags

Do not replace missing values
with synthetic measurements.

### Command TIMEOUT

Check:

- Local MQTT command topic
- N16R8 MQTT subscription
- Command ID mapping
- ESP-NOW link
- YoloUNO command execution
- ACK publication

Do not immediately retry pump
or feeder commands without
checking their physical state.

## 15. Shutdown

Stop physical actuator operation safely.

Disconnect hardware when appropriate.

Run:

docker compose down

Keep PostgreSQL data volumes.

## 16. Status

All hardware verification must
be recorded in TEST_REPORT.md.

Initial status: NOT RUN.
