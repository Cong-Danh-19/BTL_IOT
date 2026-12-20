# SMART LIVING IoT — HARDWARE CHECKLIST

Status: NOT RUN

## 1. Power and wiring

- [ ] YoloUNO USB connection stable
- [ ] N16R8 USB connection stable
- [ ] No overheated board or wiring
- [ ] No short circuit
- [ ] Correct supply voltage
- [ ] Common ground where required
- [ ] Relay active level verified
- [ ] Servo power supply verified
- [ ] Pump wiring and power verified

## 2. YoloUNO GPIO reference

Touch Mini:
A1 / GPIO2

RFID RC522:
SS D2 / GPIO5
SCK D9 / GPIO18
MOSI D10 / GPIO21
MISO D11 / GPIO38

Relay:
D1 / GPIO43

Buzzer:
D0 / GPIO44

Door servo:
D12 / GPIO47

Fish feeder servo:
D13 / GPIO48

RGB LED:
D5 / GPIO8

Button A:
D7 / GPIO10

Button B:
D8 / GPIO17

Ultrasonic:
TRIG D3 / GPIO6
ECHO D4 / GPIO7

DHT20:
SDA GPIO11
SCL GPIO12

Verify this reference against the final
firmware configuration and physical wiring.

The current firmware configuration
is authoritative.

## 3. YoloUNO modules

- [ ] DHT20 initialized
- [ ] Ultrasonic initialized
- [ ] RFID initialized
- [ ] Buzzer initialized
- [ ] Touch sensor initialized
- [ ] RGB LED initialized
- [ ] Door servo initialized
- [ ] Fish feeder servo initialized
- [ ] Relay safely initialized
- [ ] ESP-NOW initialized
- [ ] No repeated watchdog resets

## 4. N16R8 modules

- [ ] TFT display initialized
- [ ] Touchscreen initialized
- [ ] Wi-Fi connected
- [ ] ESP-NOW initialized
- [ ] Local MQTT connected
- [ ] Heartbeat published
- [ ] Actual state published
- [ ] Actual telemetry published
- [ ] Command topic subscribed
- [ ] ACK/NACK forwarding verified
- [ ] AI audio independently verified

## 5. Communication

- [ ] Correct YoloUNO peer MAC
- [ ] Correct N16R8 peer MAC
- [ ] Compatible Wi-Fi channel
- [ ] Matching SmartProto version
- [ ] Matching packet structures
- [ ] Matching action enums
- [ ] Matching MQTT JSON fields
- [ ] Unique command identifiers
- [ ] Duplicate command protection
- [ ] No old command replay

## 6. Web Dashboard

- [ ] Login authentication
- [ ] Backend ONLINE
- [ ] Broker ONLINE
- [ ] Gateway ONLINE
- [ ] ESP-NOW ONLINE
- [ ] State not stale
- [ ] Telemetry not stale
- [ ] Hardware mode displayed
- [ ] No synthetic telemetry
- [ ] No unsupported unlock action

## 7. Physical actuator verification

- [ ] LED controlled locally
- [ ] LED controlled from Dashboard
- [ ] Door authorized RFID verified
- [ ] Invalid RFID denied
- [ ] Door close verified
- [ ] Visitor warning verified
- [ ] Pump MANUAL verified
- [ ] Pump stop verified
- [ ] Pump AUTO verified
- [ ] Fish feeder MANUAL verified
- [ ] Fish feeder mode verified

## 8. CoreIoT

- [ ] Gateway device configured
- [ ] Verified TLS endpoint configured
- [ ] Backend is the single cloud gateway
- [ ] Door child device registered
- [ ] Lighting child device registered
- [ ] Garden child device registered
- [ ] Feeder child device registered
- [ ] Telemetry keys verified
- [ ] Attributes verified
- [ ] Supported RPC widgets verified
- [ ] RPC ACK/NACK verified
- [ ] Unsupported widgets removed

## 9. Final safety checks

- [ ] Remote unlock rejected without a valid PIN
- [ ] Simulator blocked in hardware mode
- [ ] Device state invalidated when offline
- [ ] Controls blocked when state is stale
- [ ] No optimistic hardware state
- [ ] No duplicate backend scheduler
- [ ] No automatic unsafe command retry
- [ ] Secrets excluded from Git
- [ ] Database volume retained

## 10. Final result

Hardware integration: NOT RUN

Verified by:

Date:

Evidence:
