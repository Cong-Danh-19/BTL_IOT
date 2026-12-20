const express = require('express');

const env = require('../../config/env');

const telemetryService =
  require('./telemetry.service');

const scheduleService =
  require('../schedule/schedule.service');

const simulatorService =
  require('../simulator/simulator.service');

const {
  getConnectivity,
} = require('../gateway/n16r8.mqtt');

const router = express.Router();

// =====================================================
// SYSTEM STATE
// =====================================================

router.get('/state', async (req, res) => {
  try {
    const [state, schedules] = await Promise.all([
      telemetryService.getCurrentState(),
      scheduleService.listSchedules(),
    ]);

    if (!state) {
      return res.status(503).json({
        error: 'Device state is not initialized',
      });
    }

    const connectivity = getConnectivity();

    const currentState = {
      ...state,

      gateway_online: connectivity.gateway_online,
      wifi_connected: connectivity.wifi_connected,
      espnow_connected: connectivity.espnow_connected,

      data_stale: connectivity.data_stale,
      telemetry_stale: connectivity.telemetry_stale,

      system_status: !connectivity.gateway_online
        ? 'OFFLINE'
        : connectivity.data_stale
          ? 'DEGRADED'
          : 'ONLINE',
    };

    res.json({
      mode: env.mode,

      state: currentState,

      schedules,

      simulator: simulatorService.getStatus(),

      connectivity: {
        ...connectivity,
        coreiot_connected:
          state.coreiot_connected === true,
      },

      capabilities: {
        remote_door: true,
        keypad: false,

        rfid_sync: false,

        light_control: true,
        light_mode: true,

        pump_control: true,
        pump_stop: true,

        feeder_control: true,

        water_schedule: true,
        feeder_schedule: true,

        light_schedule_config: true,
        editable_hardware_config: true,
      },

      server_time: new Date().toISOString(),
    });

  } catch (error) {
    console.error('[STATE API]', error.message);

    res.status(500).json({
      error: 'Không thể đọc trạng thái hệ thống',
    });
  }
});

// =====================================================
// TELEMETRY HISTORY
// =====================================================

router.get('/telemetry', async (req, res) => {
  try {
    const history =
      await telemetryService.getHistory(req.query.limit);

    res.json(history);

  } catch (error) {
    console.error('[TELEMETRY API]', error.message);

    res.status(500).json({
      error: 'Không thể đọc lịch sử cảm biến',
    });
  }
});

module.exports = router;
