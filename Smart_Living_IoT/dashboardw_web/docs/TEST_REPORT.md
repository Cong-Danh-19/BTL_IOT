# SMART LIVING IoT — TEST REPORT

## 1. Project information

Project: Smart Living IoT
Version: 3.0.0
Release status: NOT EVALUATED

Test date: Pending
Tester: Pending

YoloUNO firmware version: Pending
N16R8 firmware version: Pending
Backend version: 3.0.0
Frontend version: Pending

## 2. Build results

| Component | Status | Evidence |
|---|---|---|
| Backend | NOT RUN | Pending |
| Frontend | NOT RUN | Pending |
| Docker Compose | NOT RUN | Pending |
| Database migration | NOT RUN | Pending |
| MQTT broker | NOT RUN | Pending |

## 3. Automated tests

| Suite | Expected cases | Passed | Failed | Skipped |
|---|---:|---|---|---|
| CoreIoT protocol | 28 | Pending | Pending | Pending |
| API integration | 17 | Pending | Pending | Pending |
| MQTT contract | 6 | Pending | Pending | Pending |

## 4. Hardware tests

| ID | Test | Status |
|---|---|---|
| H01 | YoloUNO boot | NOT RUN |
| H02 | N16R8 boot | NOT RUN |
| H03 | Heartbeat | NOT RUN |
| H04 | Full state | NOT RUN |
| H05 | DHT20 | NOT RUN |
| H07 | Ultrasonic | NOT RUN |
| H08 | Physical touch | NOT RUN |
| H09 | Web LED command | NOT RUN |
| H10 | RFID authorized | NOT RUN |
| H11 | RFID unauthorized | NOT RUN |
| H12 | Door close | NOT RUN |
| H13 | Pump MANUAL | NOT RUN |
| H14 | Pump stop | NOT RUN |
| H16 | Fish feeder | NOT RUN |
| H17 | Feeder mode | NOT RUN |
| H18 | ESP-NOW disconnect | NOT RUN |
| H19 | Gateway disconnect | NOT RUN |
| H20 | Reconnection | NOT RUN |
| H21 | CoreIoT telemetry | NOT RUN |
| H22 | CoreIoT RPC | NOT RUN |
| H23 | Cloud unavailable | NOT RUN |
| H24 | JSON export | NOT RUN |

## 5. Fault injection tests

| ID | Test | Status |
|---|---|---|
| F01 | Invalid MQTT credentials | NOT RUN |
| F02 | Invalid JSON | NOT RUN |
| F03 | Invalid payload | NOT RUN |
| F04 | Delayed ACK | NOT RUN |
| F05 | Duplicate ACK | NOT RUN |
| F06 | Duplicate cloud RPC | NOT RUN |
| F07 | Retained command | NOT RUN |
| F08 | ESP-NOW offline | NOT RUN |
| F09 | Stale telemetry | NOT RUN |
| F10 | Backend restart | NOT RUN |
| F11 | Database migration | NOT RUN |
| F12 | MQTT ACL | NOT RUN |

## 6. Performance measurements

| Metric | Measured result |
|---|---|
| MQTT round-trip | Pending |
| Web command latency | Pending |
| ESP-NOW command latency | Pending |
| CoreIoT RPC latency | Pending |
| State update latency | Pending |
| Reconnection time | Pending |

Do not enter estimated results
as measured performance.

## 7. Defect tracking

| Defect ID | Description | Severity | Status |
|---|---|---|---|
| Pending | Pending | Pending | Pending |

## 8. Current limitations

Remote door opening requires a PIN checked by YoloUNO.

Keypad is disabled in the
current firmware baseline.

Remote RFID registry editing is disabled.

Schedules run on YoloUNO (NVS); a slot missed
while the node is off is not replayed.

Cloud dashboard widgets require
compatibility verification.

Duplicate cloud RPC protection
uses an in-memory cache and does not
guarantee exactly-once execution
across backend restarts.

## 9. Evidence

Record:

- Docker build output
- Backend logs
- Mosquitto logs
- YoloUNO serial logs
- N16R8 serial logs
- Dashboard screenshots
- Actual hardware observations
- CoreIoT screenshots
- Exported JSON

Remove tokens and passwords
from shared evidence.

## 10. Final conclusion

Overall result: NOT EVALUATED

Hardware ready: Pending
Backend ready: Pending
Dashboard ready: Pending
CoreIoT ready: Pending

Release decision: Pending

A successful software build
is not sufficient for a verified release.
