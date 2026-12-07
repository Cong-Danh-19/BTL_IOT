const express = require('express');
const telemetryService = require('./telemetry.service');
const scheduleService = require('../schedule/schedule.service');
const simulatorService = require('../simulator/simulator.service');
const { getGatewayMqttStatus } = require('../gateway/n16r8.mqtt');

const router = express.Router();

router.get('/state', async (req, res) => {
  try {
    let [state, schedules] = await Promise.all([
      telemetryService.getCurrentState(),
      scheduleService.listSchedules(),
    ]);
    const feederSchedule = schedules.find((schedule) => schedule.device_key === 'feeder');
    const nextFeedAt = scheduleService.getNextFeedAt(feederSchedule, new Date(), state.last_feed_at);
    const nextFeedChanged = nextFeedAt
      ? (!state.next_feed_at || Math.abs(new Date(state.next_feed_at).getTime() - new Date(nextFeedAt).getTime()) > 1000)
      : state.next_feed_at !== null;
    if (nextFeedChanged) {
      state = await telemetryService.patchState({ next_feed_at: nextFeedAt });
    }
    res.json({
      state,
      schedules,
      simulator: simulatorService.getStatus(),
      connectivity: {
        local_mqtt_connected: getGatewayMqttStatus(),
        wifi_connected: state.wifi_connected !== false,
        espnow_connected: state.espnow_connected !== false,
        coreiot_connected: state.coreiot_connected === true,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/telemetry', async (req, res) => {
  try {
    const rows = await telemetryService.getHistory(req.query.limit);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
