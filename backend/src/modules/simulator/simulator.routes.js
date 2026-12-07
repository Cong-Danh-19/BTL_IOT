const express = require('express');
const simulatorService = require('./simulator.service');

const router = express.Router();

router.post('/simulator/scenario', async (req, res) => {
  try {
    const result = await simulatorService.runScenario(req.body.scenario);
    res.json({ ok: true, ...result, simulator: simulatorService.getStatus() });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.post('/simulator/toggle', (req, res) => {
  res.json(simulatorService.setEnabled(req.body.enabled));
});

module.exports = router;
