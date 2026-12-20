# ======================================================
# SMART LIVING IoT
# PREFLIGHT VALIDATION — WINDOWS POWERSHELL
# ======================================================

$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot

$Failures = 0
$Warnings = 0

function Write-Pass {
    param([string]$Message)

    Write-Host "[PASS] $Message" `
        -ForegroundColor Green
}

function Write-Fail {
    param([string]$Message)

    $script:Failures += 1

    Write-Host "[FAIL] $Message" `
        -ForegroundColor Red
}

function Write-Warn {
    param([string]$Message)

    $script:Warnings += 1

    Write-Host "[WARN] $Message" `
        -ForegroundColor Yellow
}

function Write-Section {
    param([string]$Message)

    Write-Host ""
    Write-Host "===================================="
    Write-Host $Message
    Write-Host "===================================="
}

Push-Location $Root

try {

    Write-Section "01 — PROJECT FILES"

    $RequiredFiles = @(

        ".env.example",

        "docker-compose.yml",

        "database/init.sql",

        "database/migrations/001_hardware_sync.sql",

        "mosquitto/config/mosquitto.conf",

        "backend/Dockerfile",

        "backend/package.json",

        "backend/src/server.js",

        "backend/src/app.js",

        "backend/src/config/env.js",

        "backend/src/modules/gateway/protocol.js",

        "backend/src/modules/gateway/n16r8.mqtt.js",

        "backend/src/modules/command/command.manager.js",

        "backend/src/modules/command/command.routes.js",

        "backend/src/modules/telemetry/telemetry.service.js",

        "backend/src/modules/telemetry/telemetry.routes.js",

        "backend/src/modules/schedule/schedule.service.js",

        "backend/src/modules/schedule/schedule.routes.js",

        "backend/src/modules/security/security.service.js",

        "backend/src/modules/security/security.routes.js",

        "backend/src/modules/simulator/simulator.service.js",

        "backend/src/modules/simulator/simulator.routes.js",

        "backend/src/modules/coreiot/coreiot.protocol.js",

        "backend/src/modules/coreiot/coreiot.bridge.js",

        "backend/src/scripts/bootstrap-coreiot-dashboard.js",

        "backend/tests/coreiot.protocol.test.js",

        "backend/tests/system.integration.test.js",

        "backend/tests/mqtt.contract.test.js",

        "frontend_old/Dockerfile",

        "frontend_old/nginx.conf",

        "frontend_old/html/index.html",

        "README.md",

        "docs/INTEGRATION_TEST_PLAN.md",

        "docs/RUN_WITH_REAL_HARDWARE.md",

        "docs/HARDWARE_CHECKLIST.md",

        "docs/TEST_REPORT.md",

        "docs/DEMO_SCENARIO.md",

        "coreiot/COREIOT_SETUP_GUIDE.md"
    )

    foreach ($File in $RequiredFiles) {

        if (Test-Path $File -PathType Leaf) {

            Write-Pass $File

        } else {

            Write-Fail "Missing file: $File"
        }
    }

    Write-Section "02 — ENVIRONMENT CONFIGURATION"

    $Config = @{}

    if (!(Test-Path ".env")) {

        Write-Fail ".env is missing"

        Write-Host `
            "Create .env from .env.example and configure credentials."

    } else {

        Get-Content ".env" |
            ForEach-Object {

                $Line = $_.Trim()

                if (
                    $Line -and
                    !$Line.StartsWith("#") -and
                    $Line.Contains("=")
                ) {

                    $Parts = $Line.Split(
                        "=",
                        2
                    )

                    $Key = $Parts[0].Trim()

                    $Value = $Parts[1].Trim()

                    if (
                        $Value.Length -ge 2 -and
                        (
                            (
                                $Value.StartsWith('"') -and
                                $Value.EndsWith('"')
                            ) -or
                            (
                                $Value.StartsWith("'") -and
                                $Value.EndsWith("'")
                            )
                        )
                    ) {

                        $Value = $Value.Substring(
                            1,
                            $Value.Length - 2
                        )
                    }

                    $Config[$Key] = $Value
                }
            }

        $RequiredVariables = @(

            "IOT_MODE",

            "POSTGRES_DB",

            "POSTGRES_USER",

            "POSTGRES_PASSWORD",

            "API_ACCESS_TOKEN",

            "LOCAL_MQTT_USERNAME",

            "LOCAL_MQTT_PASSWORD",

            "N16R8_MQTT_USERNAME",

            "N16R8_MQTT_PASSWORD"
        )

        foreach ($Key in $RequiredVariables) {

            $Value = $Config[$Key]

            if (
                [string]::IsNullOrWhiteSpace($Value)
            ) {

                Write-Fail "Missing variable: $Key"

            } elseif (
                $Value.StartsWith("REPLACE_")
            ) {

                Write-Fail "Replace placeholder: $Key"

            } else {

                Write-Pass "$Key configured"
            }
        }

        if (
            [string]$Config["IOT_MODE"] -notin @(
                "HARDWARE",
                "SIMULATION"
            )
        ) {

            Write-Fail "Invalid IOT_MODE"

        } else {

            Write-Pass `
                "IOT_MODE=$($Config['IOT_MODE'])"
        }

        if (
            $Config["API_ACCESS_TOKEN"] -and
            $Config["API_ACCESS_TOKEN"].Length -lt 32
        ) {

            Write-Fail `
                "API_ACCESS_TOKEN must contain at least 32 characters"
        }

        foreach ($Key in @(
            "LOCAL_MQTT_PASSWORD",
            "N16R8_MQTT_PASSWORD"
        )) {

            if (
                $Config[$Key] -and
                $Config[$Key].Length -lt 16
            ) {

                Write-Fail `
                    "$Key must contain at least 16 characters"
            }
        }

        if (
            $Config["LOCAL_MQTT_PASSWORD"] -and
            $Config["LOCAL_MQTT_PASSWORD"] -eq
            $Config["N16R8_MQTT_PASSWORD"]
        ) {

            Write-Fail `
                "Backend and N16R8 passwords must be different"
        }

        if (
            $Config["LOCAL_MQTT_USERNAME"] -and
            $Config["LOCAL_MQTT_USERNAME"] -eq
            $Config["N16R8_MQTT_USERNAME"]
        ) {

            Write-Fail `
                "Backend and N16R8 usernames must be different"
        }

        foreach ($Key in @(
            "LOCAL_MQTT_USERNAME",
            "N16R8_MQTT_USERNAME"
        )) {

            if (
                $Config[$Key] -and
                $Config[$Key] -notmatch "^[a-zA-Z0-9_-]+$"
            ) {

                Write-Fail `
                    "Invalid MQTT username: $Key"
            }
        }

        if (
            $Config["POSTGRES_PASSWORD"] -and
            $Config["POSTGRES_PASSWORD"] -notmatch "^[a-zA-Z0-9._~-]+$"
        ) {

            Write-Warn `
                "PostgreSQL password may require URL encoding in DATABASE_URL"
        }

        if (
            $Config["IOT_MODE"] -eq "HARDWARE" -and
            $Config["SIMULATOR_ENABLED"] -eq "true"
        ) {

            Write-Fail `
                "Disable simulator in HARDWARE mode"
        }

        if (
            $Config["IOT_MODE"] -eq "SIMULATION" -and
            $Config["COREIOT_ENABLED"] -eq "true"
        ) {

            Write-Fail `
                "Disable CoreIoT in SIMULATION mode"
        }

        if (
            $Config["COREIOT_ENABLED"] -eq "true"
        ) {

            if (
                [string]::IsNullOrWhiteSpace(
                    $Config["COREIOT_ACCESS_TOKEN"]
                ) -or
                $Config["COREIOT_ACCESS_TOKEN"].StartsWith(
                    "PASTE_"
                )
            ) {

                Write-Fail "Missing CoreIoT gateway token"
            }

            if (
                $Config["COREIOT_MQTT_PROTOCOL"] -ne "mqtts"
            ) {

                Write-Fail `
                    "Cloud MQTT should use a verified TLS endpoint"
            }

        } else {

            Write-Warn `
                "CoreIoT disabled; local integration can proceed"
        }

        if (
            $Config["COREIOT_DASHBOARD_AUTO_IMPORT"] -eq "true" -and
            $Config["COREIOT_DASHBOARD_REVIEWED"] -ne "true"
        ) {

            Write-Fail `
                "Disable auto-import until dashboard is reviewed"
        }
    }

    Write-Section "03 — DOCKER ENGINE"

    $DockerReady = $false

    if (!(Get-Command docker -ErrorAction SilentlyContinue)) {

        Write-Fail "Docker CLI not found"

    } else {

        & docker info *> $null

        if ($LASTEXITCODE -eq 0) {

            $DockerReady = $true

            Write-Pass "Docker Engine available"

        } else {

            Write-Fail "Docker Engine not running"
        }

        & docker compose version

        if ($LASTEXITCODE -eq 0) {

            Write-Pass "Docker Compose available"

        } else {

            Write-Fail "Docker Compose unavailable"

            $DockerReady = $false
        }
    }

    Write-Section "04 — DOCKER COMPOSE VALIDATION"

    if (
        $DockerReady -and
        (Test-Path ".env") -and
        (Test-Path "docker-compose.yml")
    ) {

        & docker compose config --quiet

        if ($LASTEXITCODE -eq 0) {

            Write-Pass "Docker Compose configuration valid"

        } else {

            Write-Fail "Docker Compose configuration invalid"
        }

    } else {

        Write-Warn "Docker Compose validation skipped"
    }

    Write-Section "05 — OPTIONAL LOCAL NODE.JS CHECK"

    if (
        Get-Command node -ErrorAction SilentlyContinue
    ) {

        $NodeVersion = & node --version

        Write-Host "Node.js: $NodeVersion"

        $JavaScriptFiles = Get-ChildItem `
            "backend/src", "backend/tests" `
            -Recurse `
            -Filter "*.js" `
            -File `
            -ErrorAction SilentlyContinue

        foreach ($File in $JavaScriptFiles) {

            & node --check $File.FullName

            if ($LASTEXITCODE -eq 0) {

                Write-Pass `
                    "Syntax: $($File.Name)"

            } else {

                Write-Fail `
                    "Syntax error: $($File.FullName)"
            }
        }

    } else {

        Write-Warn `
            "Local Node.js unavailable; syntax check skipped"
    }

    Write-Section "06 — FINAL SUMMARY"

    Write-Host "Failures: $Failures"
    Write-Host "Warnings: $Warnings"

    if ($Failures -gt 0) {

        Write-Host ""
        Write-Host "PREFLIGHT FAILED" `
            -ForegroundColor Red

        exit 1
    }

    Write-Host ""
    Write-Host "PREFLIGHT PASSED" `
        -ForegroundColor Green

    Write-Host `
        "No Docker build or hardware test was executed."

    Write-Host `
        "The project is ready for the next verification stage."

    exit 0

} finally {

    Pop-Location
}
