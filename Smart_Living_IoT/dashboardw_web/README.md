# SMART LIVING IoT

## Version 3.0.0 — Hardware Integration Candidate

Smart Living IoT is an integrated smart home
and smart garden system developed for
the IoT application development course.

Release status: NOT EVALUATED

## 1. System components

### YoloUNO ESP32-S3

Main physical controller.

Responsibilities:

- DHT20 temperature and humidity
- HC-SR04 ultrasonic sensor
- RFID security
- Door servo
- Touch Mini
- RGB LED group
- Physical buttons
- Buzzer
- Water pump
- Fish feeder servo
- Local automatic control
- ESP-NOW communication

### ESP32-S3 N16R8

Local communication gateway and user interface.

Responsibilities:

- ESP-NOW communication
- Wi-Fi communication
- Local MQTT gateway
- TFT interface
- Touch interaction
- AI assistant integration

### Backend

Node.js and Express.

Responsibilities:

- REST API
- Socket.IO
- MQTT communication
- Command lifecycle
- ACK, NACK and timeout
- State validation
- Telemetry storage
- Event logging
- API authentication
- CoreIoT gateway bridge

### Frontend

React, Vite and Tailwind CSS.

Modules:

- System Overview
- Door and Security
- Smart Lighting
- Smart Garden
- Fish Feeder
- Audit and Testing

### Infrastructure

- PostgreSQL
- Mosquitto MQTT Broker
- Docker Compose
- Nginx
- CoreIoT Cloud

## 2. Architecture

YoloUNO
    <-> ESP-NOW
N16R8
    <-> Local MQTT
Mosquitto
    <-> Backend
        <-> PostgreSQL
        <-> React Dashboard
        <-> CoreIoT Cloud

YoloUNO is the source of truth.

The backend must never replace
confirmed physical state with assumptions.

## 3. Supported actions

SET_LIGHT
TOGGLE_LIGHT
SET_LIGHT_MODE

WATER_NOW
PUMP_STOP

SET_FEEDER_MODE
FEED_NOW

UPDATE_CONFIG
SET_SCHEDULE

UNLOCK_DOOR
CLOSE_DOOR
CLEAR_ALERT

Remote door opening (Web and CoreIoT) requires
a PIN checked by YoloUNO.

Keypad integration is disabled
in the current firmware baseline.

Remote RFID registry editing is disabled.

Schedules are stored and executed by YoloUNO.
Both boards need the matching firmware.

## 4. Operating modes

### HARDWARE

Real YoloUNO and N16R8.

Simulator disabled.

### SIMULATION

Isolated synthetic data.

CoreIoT disabled.

Simulation test results cannot be used
as physical hardware test evidence.

## 5. Requirements

- Windows or Linux
- Docker Engine or Docker Desktop
- Docker Compose v2
- Local Wi-Fi network
- YoloUNO ESP32-S3
- ESP32-S3 N16R8
- Correct and tested hardware wiring

## 6. Configuration

Create the root .env file from .env.example.

Configure:

- PostgreSQL credentials
- API_ACCESS_TOKEN
- Backend MQTT username and password
- N16R8 MQTT username and password
- IOT_MODE
- CoreIoT gateway token when required

Preserve existing PostgreSQL credentials
when using an existing database volume.

Never commit secrets.

## 7. Preflight validation

Windows PowerShell:

.\scripts\preflight.ps1

This validates required files,
environment configuration and Docker Compose.

The script does not build or start containers.

## 8. Build and start

From the project root:

docker compose up -d --build

The database migration service checks
the required hardware schema before
the backend starts.

## 9. Service inspection

docker compose ps -a

docker compose logs --tail=100 backend

docker compose logs --tail=100 mosquitto

docker compose logs database-migrate

Expected services:

- postgres
- mosquitto
- backend
- frontend

database-migrate is a one-shot service.
Exit code 0 is expected.

## 10. Local dashboard

http://localhost:8080

Login with API_ACCESS_TOKEN.

This token is not the CoreIoT token.

## 11. Tests

docker compose exec backend npm run test

docker compose exec backend npm run test:integration

docker compose exec -e RUN_MQTT_TESTS=true backend npm run test:mqtt

Read the result of every test.

Skipped tests do not count as PASS.

Refer to docs/INTEGRATION_TEST_PLAN.md
for full verification.

## 12. Hardware gateway setup

N16R8 connects to the Docker host LAN IP.

MQTT port: 1883

Do not use Docker service names
on the physical ESP32 board.

MQTT credentials must match the root .env.

See docs/RUN_WITH_REAL_HARDWARE.md.

## 13. CoreIoT

Enable CoreIoT only after local
hardware verification.

Configure a Gateway Device token.

Use the verified TLS MQTT endpoint.

Adjust dashboard widgets to use
the supported RPC contract.

See coreiot/COREIOT_SETUP_GUIDE.md.

## 14. Shutdown

docker compose down

This preserves database volumes.

Do not use:

docker compose down -v

unless intentional data deletion
has been separately authorized.

## 15. Security

The default web server binds to localhost.

MQTT port 1883 is unencrypted.

Use only a trusted local network.

Do not expose the broker or web server
directly to the public Internet.

Use HTTPS and MQTT TLS for
remote production deployment.

## 16. Final verification

See:

docs/HARDWARE_CHECKLIST.md
docs/INTEGRATION_TEST_PLAN.md
docs/TEST_REPORT.md
docs/DEMO_SCENARIO.md

A release is not considered verified
until the mandatory integration tests
have completed with recorded evidence.
