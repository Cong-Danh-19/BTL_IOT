const express = require('express');
const scheduleService = require('./schedule.service');
const securityService = require('../security/security.service');
const telemetryService = require('../telemetry/telemetry.service');
const { publishToGateway } = require('../gateway/n16r8.mqtt');
const { pushToCoreIot } = require('../coreiot/coreiot.bridge');

const router = express.Router();

router.put('/schedules/:deviceKey', async (req, res) => {
  try {
    const updated = await scheduleService.updateSchedule(req.params.deviceKey, req.body);
    if (!updated) return res.status(404).json({ error: 'Không tìm thấy lịch thiết bị' });

    const mqttPublishQueued = publishToGateway('smartliving/n16r8/schedule', updated);
    await securityService.createEvent({
      event_type: 'SYSTEM',
      severity: mqttPublishQueued ? 'INFO' : 'WARNING',
      message: mqttPublishQueued
        ? `Lưu lịch tự động [${req.params.deviceKey}] và xếp gửi bản cập nhật qua MQTT local; chưa có xác nhận từ thiết bị`
        : `Lưu lịch tự động [${req.params.deviceKey}] tại WebServer; Gateway N16R8 đang ngoại tuyến nên chưa gửi được`,
    });

    let state = await telemetryService.getCurrentState();
    if (req.params.deviceKey === 'feeder') {
      state = await telemetryService.patchState({
        next_feed_at: scheduleService.getNextFeedAt(updated, new Date(), state.last_feed_at),
      });
    }
    await pushToCoreIot(state, null);
    const io = req.app.get('io');
    if (io) io.emit('schedule:update', updated);

    res.json({ ...updated, mqtt_publish_queued: mqttPublishQueued });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

module.exports = router;
