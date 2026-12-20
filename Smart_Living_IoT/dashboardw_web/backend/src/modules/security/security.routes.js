const express = require('express');

const env = require('../../config/env');

const securityService =
  require('./security.service');

const commandManager =
  require('../command/command.manager');

const telemetryService =
  require('../telemetry/telemetry.service');

const scheduleService =
  require('../schedule/schedule.service');

const {
  getConnectivity,
} = require('../gateway/n16r8.mqtt');

const router = express.Router();

// =====================================================
// CURRENT MODE LOGS
// =====================================================

router.get('/logs', async (req, res) => {
  try {
    const [commands, events] = await Promise.all([
      commandManager.getRecentCommands(30),
      securityService.getRecentEvents(40),
    ]);

    res.json({
      mode: env.mode,

      commands,
      events,

      hardware_data: env.hardwareMode,

      verification:
        'Command ACK confirms acceptance, not necessarily completion.',
    });

  } catch (error) {
    console.error('[SECURITY LOGS]', error.message);

    res.status(500).json({
      error: 'Không thể đọc lịch sử hệ thống',
    });
  }
});

// =====================================================
// LEGACY EVENT ARCHIVE
// =====================================================

router.get('/logs/archive', async (req, res) => {
  try {
    const events =
      await securityService.getLegacyEvents(
        req.query.limit
      );

    res.json({
      data_origin: 'LEGACY',

      confirmed: false,

      events,
    });

  } catch (error) {
    console.error(
      '[SECURITY ARCHIVE]',
      error.message
    );

    res.status(500).json({
      error: 'Không thể đọc nhật ký cũ',
    });
  }
});

// =====================================================
// EXPORT AUDIT JSON
// =====================================================

router.get('/export/json', async (req, res) => {
  try {
    const [
      state,
      schedules,
      archivedSchedules,
      archivedRfidCards,
      commands,
      events,
    ] = await Promise.all([
      telemetryService.getCurrentState(),

      scheduleService.listSchedules(),

      scheduleService.listArchivedSchedules(),

      securityService.listArchivedRfidCards(),

      commandManager.getRecentCommands(100),

      securityService.getRecentEvents(100),
    ]);

    const connectivity = getConnectivity();

    const bundle = {
      project: 'Smart Living IoT',

      report_type: 'AUDIT_EXPORT',

      exported_at: new Date().toISOString(),

      mode: env.mode,

      execution_owner: 'YOLOUNO',

      connectivity,

      device_state: {
        ...state,

        data_stale: connectivity.data_stale,

        telemetry_stale:
          connectivity.telemetry_stale,
      },

      schedules,

      legacy_schedule_archive:
        archivedSchedules,

      // No actual device registry has been confirmed.
      rfid_cards: [],

      rfid_registry_confirmed: false,

      legacy_rfid_archive:
        archivedRfidCards,

      command_logs: commands,

      event_logs: events,

      // Preserve field names used by older audit clients.
      acceptance_command_logs: env.hardwareMode
        ? commands
        : [],

      hardware_event_logs: env.hardwareMode
        ? events
        : [],

      simulation_command_logs: env.hardwareMode
        ? []
        : commands,

      simulation_event_logs: env.hardwareMode
        ? []
        : events,

      test_result: 'NOT_EVALUATED',

      notes: [
        'An ACK is not proof that a physical cycle completed.',
        'Simulation results are not hardware test results.',
        'Archived database records are not confirmed device state.',
        'A stale state must not be treated as a current measurement.',
      ],
    };

    res.setHeader(
      'Content-Disposition',
      'attachment; filename="smart_living_iot_audit_export.json"'
    );

    res.setHeader(
      'Cache-Control',
      'no-store'
    );

    return res.json(bundle);

  } catch (error) {
    console.error('[AUDIT EXPORT]', error.message);

    res.status(500).json({
      error: 'Không thể xuất báo cáo audit',
    });
  }
});

// =====================================================
// CURRENT RFID CARD REGISTRY
// =====================================================

router.get('/rfid-cards', async (req, res) => {
  try {
    const cards =
      await securityService.listRfidCards();

    res.setHeader(
      'X-RFID-Registry-Status',
      'NOT_SYNCHRONIZED'
    );

    res.json(cards);

  } catch (error) {
    console.error('[RFID LIST]', error.message);

    res.status(500).json({
      error: 'Không thể đọc danh sách RFID',
    });
  }
});

// =====================================================
// RFID REGISTRY CAPABILITIES
// =====================================================

router.get('/rfid-cards/status', (req, res) => {
  res.json({
    authorization_owner: 'YOLOUNO',

    supported: true,

    registry_synchronized: false,

    remote_registration: false,

    remote_revocation: false,

    keypad_enabled: false,

    remote_door_open: true,

    remote_door_close: true,

    status: 'LOCAL_AUTHORIZATION_ONLY',
  });
});

// =====================================================
// ARCHIVED RFID REGISTRY
// =====================================================

router.get('/rfid-cards/archive', async (req, res) => {
  try {
    const cards =
      await securityService.listArchivedRfidCards();

    res.json({
      data_origin: 'LEGACY_DB',

      confirmed: false,

      cards,
    });

  } catch (error) {
    console.error(
      '[RFID ARCHIVE]',
      error.message
    );

    res.status(500).json({
      error: 'Không thể đọc dữ liệu RFID cũ',
    });
  }
});

// =====================================================
// DISABLED RFID REGISTRATION
// =====================================================

router.post('/rfid-cards', (req, res) => {
  res.status(409).json({
    ok: false,

    confirmed: false,

    error:
      'Firmware hiện tại chưa hỗ trợ đăng ký thẻ RFID từ Backend',
  });
});

// =====================================================
// DISABLED RFID STATUS UPDATE
// =====================================================

router.patch('/rfid-cards/:uid', (req, res) => {
  res.status(409).json({
    ok: false,

    confirmed: false,

    error:
      'Quyền truy cập RFID được quản lý trực tiếp trên YoloUNO',
  });
});

// =====================================================
// DISABLED RFID DELETE
// =====================================================

router.delete('/rfid-cards/:uid', (req, res) => {
  res.status(409).json({
    ok: false,

    confirmed: false,

    error:
      'Firmware chưa hỗ trợ xóa thẻ RFID từ Backend',
  });
});

module.exports = router;
