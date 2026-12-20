
const express = require('express');

const env = require('../../config/env');

const simulatorService =
  require('./simulator.service');

const router = express.Router();

// =====================================================
// SIMULATOR TEST SCENARIOS
// =====================================================

const ALLOWED_SCENARIOS = new Set([
  'T01_VISITOR',
  'T02_RFID_VALID',
  'T03_RFID_INVALID',
  'T05_PHYSICAL_TOUCH',
  'T09_TOGGLE_ESPNOW',
]);

// =====================================================
// HARDWARE MODE PROTECTION
// =====================================================

function requireSimulationMode(req, res, next) {
  if (env.hardwareMode) {
    return res.status(409).json({
      ok: false,

      mode: env.mode,

      simulator: simulatorService.getStatus(),

      error:
        'Simulator bị khóa trong HARDWARE mode',
    });
  }

  return next();
}

// =====================================================
// SIMULATOR STATUS
// =====================================================

router.get('/simulator/status', (req, res) => {
  res.json({
    ...simulatorService.getStatus(),

    hardware_test: false,

    allowed_scenarios: env.hardwareMode
      ? []
      : [...ALLOWED_SCENARIOS],
  });
});

// =====================================================
// RUN SIMULATED SCENARIO
// =====================================================

router.post(
  '/simulator/scenario',
  requireSimulationMode,

  async (req, res) => {
    try {
      const scenario = req.body?.scenario;

      if (
        typeof scenario !== 'string' ||
        !ALLOWED_SCENARIOS.has(scenario)
      ) {
        return res.status(400).json({
          ok: false,

          error:
            'Simulation scenario không hợp lệ',
        });
      }

      if (
        simulatorService.getStatus().enabled !== true
      ) {
        return res.status(409).json({
          ok: false,

          error: 'Simulator chưa được bật',
        });
      }

      const result =
        await simulatorService.runScenario(
          scenario
        );

      return res.json({
        ok: true,

        ...result,

        mode: 'SIMULATION',

        hardware_test: false,

        simulator:
          simulatorService.getStatus(),
      });

    } catch (error) {
      const status = error.statusCode || 500;

      if (status >= 500) {
        console.error(
          '[SIMULATOR SCENARIO]',
          error.message
        );
      }

      return res.status(status).json({
        ok: false,

        error: status >= 500
          ? 'Không thể chạy simulation scenario'
          : error.message,
      });
    }
  }
);

// =====================================================
// ENABLE / DISABLE SIMULATOR
// =====================================================

router.post(
  '/simulator/toggle',
  requireSimulationMode,

  (req, res) => {
    try {
      const enabled = req.body?.enabled;

      if (typeof enabled !== 'boolean') {
        return res.status(400).json({
          ok: false,

          error:
            'enabled phải là true hoặc false',
        });
      }

      return res.json({
        ok: true,

        ...simulatorService.setEnabled(enabled),

        hardware_test: false,
      });

    } catch (error) {
      console.error(
        '[SIMULATOR TOGGLE]',
        error.message
      );

      return res.status(500).json({
        ok: false,

        error:
          'Không thể thay đổi trạng thái Simulator',
      });
    }
  }
);

module.exports = router;
