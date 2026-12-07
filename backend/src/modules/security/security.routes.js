const express = require('express');
const securityService = require('./security.service');
const commandManager = require('../command/command.manager');
const telemetryService = require('../telemetry/telemetry.service');
const scheduleService = require('../schedule/schedule.service');
const { publishToGateway } = require('../gateway/n16r8.mqtt');

const router = express.Router();

router.get('/logs', async (req, res) => {
  try {
    const [commands, events] = await Promise.all([
      commandManager.getRecentCommands(30),
      securityService.getRecentEvents(40),
    ]);
    res.json({ commands, events });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Export toan bo cau hinh, lich, the RFID & log PASS/FAIL ra JSON de nop bao cao
router.get('/export/json', async (req, res) => {
  try {
    const [state, schedules, rfidCards, commands, events] = await Promise.all([
      telemetryService.getCurrentState(),
      scheduleService.listSchedules(),
      securityService.listRfidCards(),
      commandManager.getRecentCommands(50),
      securityService.getRecentEvents(50),
    ]);
    const bundle = {
      exported_at: new Date().toISOString(),
      project: 'Smart Living IoT — BTL Nhom',
      device_state: state,
      schedules,
      rfid_cards: rfidCards,
      acceptance_command_logs: commands,
      hardware_event_logs: events,
    };
    res.setHeader('Content-Disposition', 'attachment; filename="smart_living_iot_audit_export.json"');
    res.json(bundle);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/rfid-cards', async (req, res) => {
  try {
    res.json(await securityService.listRfidCards());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/rfid-cards', async (req, res) => {
  try {
    const { uid, owner_name } = req.body;
    if (!uid || !owner_name) return res.status(400).json({ error: 'Cần nhập UID và tên chủ thẻ' });
    const card = await securityService.upsertRfidCard(uid, owner_name);
    publishToGateway('smartliving/n16r8/rfid_sync', card);
    res.json(card);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/rfid-cards/:uid', async (req, res) => {
  try {
    const card = await securityService.setRfidCardStatus(req.params.uid, req.body.is_active);
    publishToGateway('smartliving/n16r8/rfid_sync', card);
    res.json(card);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
