const express = require('express');
const commandManager = require('./command.manager');

const router = express.Router();

router.post('/commands', async (req, res) => {
  try {
    const { action, payload = {} } = req.body;
    if (!action) return res.status(400).json({ error: 'Thiếu trường action' });
    // `source` is server-owned metadata; HTTP callers must not impersonate CORE IoT.
    const cmd = await commandManager.dispatch({ source: 'WEB', action, payload });
    res.status(202).json(cmd);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
