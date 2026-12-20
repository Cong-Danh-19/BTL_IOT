
# SMART LIVING IoT — INTEGRATION TEST PLAN

Version: 3.0.0
Status: NOT EVALUATED

## 1. Verification layers

L1 — Source syntax and configuration
L2 — Unit tests
L3 — Database and backend
L4 — Local MQTT
L5 — YoloUNO and N16R8 hardware
L6 — Web Dashboard
L7 — CoreIoT Cloud

A successful build does not imply
successful hardware integration.

## 2. Automated verification

Run the protocol tests:

npm run test:unit

Expected:
All executable assertions pass.

Run the API tests:

npm run test:integration

Expected:
Authentication, state contract,
command validation, telemetry isolation,
logs, export and simulator policy pass.

Run MQTT tests:

npm run test:mqtt

Set RUN_MQTT_TESTS=true for live broker tests.

Tests reported as SKIP are not PASS.

## 3. Hardware test sequence

H01 — Boot YoloUNO
Expected:
Firmware starts without reset loop.

H02 — Boot N16R8
Expected:
Wi-Fi connected.
Local MQTT connected.
ESP-NOW communication established.

H03 — Heartbeat
Expected:
gateway_online becomes true.

H04 — Full state report
Expected:
data_stale becomes false.
Reported actuator states match hardware.

H05 — DHT20
Expected:
Temperature and humidity received.
Invalid measurements are unavailable.

H07 — Ultrasonic
Expected:
Distance corresponds to measurement.

H08 — Physical touch
Expected:
LED state changes on hardware.
Dashboard reflects new state.

H09 — Web LED command
Expected:
Unique command ID.
ACK received.
Physical LED changes.
New state reaches Dashboard.

H10 — RFID authorized
Expected:
Local access accepted.
Door moves according to firmware.
RFID event recorded.

H11 — RFID unauthorized
Expected:
Access denied.
Door remains closed.
RFID failure event recorded.

H12 — Door close RPC
Expected:
Remote close supported.
Remote open remains disabled.

H13 — Pump MANUAL
Expected:
A manual watering request is 5 seconds.
Local protections remain effective.

H14 — Pump stop
Expected:
Stop command received.
Pump is physically stopped.
Firmware mode behavior is verified separately.

H16 — Fish feeder
Expected:
One accepted command requests one cycle.
Physical servo actuation is observed.

H17 — Feeder AUTO/MANUAL
Expected:
Mode reflected by confirmed state reports.

H18 — ESP-NOW disconnect
Expected:
Gateway may remain connected to MQTT.
ESP-NOW status becomes offline.
Commands unavailable.

H19 — Gateway disconnect
Expected:
Heartbeat timeout.
State becomes stale.
Controls disabled.

H20 — Reconnect
Expected:
Fresh hardware state received.
No replay of old actuator commands.

H21 — CoreIoT telemetry
Expected:
Valid data reaches correct child devices.

H22 — CoreIoT RPC
Expected:
RPC enters the common command manager.
ACK/NACK is returned.
Hardware state is independently confirmed.

H23 — CoreIoT unavailable
Expected:
Local hardware and Dashboard remain functional.

H24 — JSON export
Expected:
Data origin and logs are included.
No unverified hardware PASS claim.

## 4. Fault injection

F01 — MQTT invalid credentials
Expected:
Connection rejected.

F02 — Invalid JSON
Expected:
Message rejected without backend crash.

F03 — Invalid command payload
Expected:
Request rejected.

F04 — Delayed ACK
Expected:
Command reaches TIMEOUT.
No automatic redispatch.

F05 — Duplicate ACK
Expected:
One terminal command result.
No secondary actuation.

F06 — Duplicate cloud RPC
Expected:
Same request is not redispatched
within configured in-memory cache window.

F07 — Retained command
Expected:
Old actuator command is not executed.

F08 — Offline ESP-NOW
Expected:
NACK or timeout according to timing.
No optimistic physical state.

F09 — Stale telemetry
Expected:
Old sensor readings not shown as live.

F10 — Backend restart
Expected:
Pending commands recovered.
Physical state unknown until fresh report.

F11 — Database migration
Expected:
Existing history retained.
No volume deletion.

F12 — MQTT ACL
Expected:
Backend and N16R8 restricted to
authorized topics.

## 5. Safety rules

Never perform fault injection on
unattended physical actuators.

Start LED tests before servo and pump tests.

Pump and servo tests require supervision.

Do not start the pump without suitable
water supply and safe wiring.

Do not force a blocked servo.

Use the isolated simulator for
automated actuation tests.

Simulator success is not hardware success.

## 6. Result terminology

PASS:
Expected behavior directly observed.

FAIL:
Observed behavior differs from expected.

BLOCKED:
Required environment or hardware unavailable.

SKIP:
Test intentionally not executed.

NOT RUN:
Test has not been performed.

## 7. Release gate

Release is permitted only after:

- Source build succeeds.
- Mandatory API and MQTT tests pass.
- Hardware state matches physical devices.
- Offline handling is verified.
- Physical actuators are safely tested.
- CoreIoT integration is verified.
- Test evidence is recorded.

Until then, overall status is NOT EVALUATED.
