# SMART LIVING IoT — DEMO SCENARIO

## 1. System introduction

Estimated time: 60 seconds

Present the smart home and garden model.

Explain:

- YoloUNO controls physical hardware.
- N16R8 provides interface and gateway.
- ESP-NOW connects both boards.
- MQTT connects gateway and backend.
- PostgreSQL stores telemetry and logs.
- Web Dashboard monitors and controls.
- CoreIoT provides cloud integration.

## 2. Live monitoring

Estimated time: 60 seconds

Open the Web Dashboard.

Show:

- Hardware mode
- Backend connection
- MQTT connection
- Gateway connection
- ESP-NOW connection
- Temperature
- Air humidity
- Ultrasonic distance

Explain that displayed values come
from actual hardware reports.

## 3. Smart Lighting

Estimated time: 60 seconds

Step 1:
Operate the physical Touch Mini.

Step 2:
Observe LED state change.

Step 3:
Observe Dashboard update.

Step 4:
Send LED ON/OFF from Dashboard.

Step 5:
Show the confirmed command result.

Expected:
Bidirectional synchronization.

## 4. Door and Security

Estimated time: 90 seconds

Step 1:
Present an authorized RFID card.

Step 2:
Observe local authorization and door action.

Step 3:
Show the corresponding event.

Step 4:
Present an unauthorized RFID card.

Step 5:
Observe access denied.

Step 6:
Demonstrate ultrasonic visitor detection.

Step 7:
Demonstrate remote door close if appropriate.

Explain that remote opening is disabled
under the current security policy.

## 5. Smart Garden

Estimated time: 90 seconds

Step 1:
Send a timed watering command.

Step 2:
Observe the pump starting and stopping.

Step 3:
Stop the pump early with the stop command.

Step 4:
Observe local watering decisions.

Step 5:
Switch to MANUAL mode.

Step 6:
Request one supervised irrigation cycle.

Step 7:
Demonstrate stop command.

Explain that YoloUNO owns
all automatic watering decisions.

## 6. Fish Feeder

Estimated time: 60 seconds

Step 1:
Show feeder state.

Step 2:
Switch to MANUAL mode.

Step 3:
Request one feeding cycle.

Step 4:
Observe actual servo movement.

Step 5:
Show updated state and command log.

## 7. CoreIoT

Estimated time: 90 seconds

Show the four child devices:

- Door Security
- Lighting
- Garden
- Fish Feeder

Show actual telemetry and state flags.

Send a supported LED RPC.

Show:

CoreIoT
    -> Backend
    -> Local MQTT
    -> N16R8
    -> ESP-NOW
    -> YoloUNO

Verify the resulting hardware state
and application-level ACK.

## 8. Fault tolerance

Estimated time: 60 seconds

Use controlled communication failure.

Show:

- Gateway offline or ESP-NOW offline
- Stale data indication
- Disabled remote controls
- Safe reconnection
- Fresh state synchronization

Do not perform an unsafe
actuator-power interruption.

## 9. Audit and reporting

Estimated time: 30 seconds

Show:

- Command ID
- Command source
- ACK/NACK/TIMEOUT
- Event history
- JSON export
- Hardware data origin

## 10. Conclusion

Demonstrate an integrated IoT architecture
with local hardware control, edge communication,
web monitoring, persistent storage,
cloud integration and fault awareness.

Only demonstrate functions
that have passed actual tests.

Total estimated demonstration time:

Approximately 10 minutes and 40 seconds.
