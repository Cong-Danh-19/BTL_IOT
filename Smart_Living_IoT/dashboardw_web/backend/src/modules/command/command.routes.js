const express = require('express');

const commandManager = require('./command.manager');

const {
  isObject,
  validateCommand,
} = require('../gateway/protocol');

const router = express.Router();

// =====================================================
// CREATE COMMAND
// =====================================================

router.post('/commands', async (req, res) => {
  try {
    if (!isObject(req.body)) {
      return res.status(400).json({
        error: 'Request body phải là JSON object',
      });
    }

    const {
      action,
      payload = {},
    } = req.body;

    const checked = validateCommand(
      action,
      payload
    );

    const command = await commandManager.dispatch({
      source: 'WEB',
      action: checked.action,
      payload: checked.payload,
    });

    if (!command) {
      return res.status(503).json({
        error: 'Không thể tạo command',
      });
    }

    return res.status(202).json(command);

  } catch (error) {
    console.error('[COMMAND API]', error.message);

    // Invalid/unsupported commands receive a client error.
    // Unexpected errors do not expose database details.
    if (error.statusCode === 400) {
      return res.status(400).json({
        error: error.message,
      });
    }

    try {
      validateCommand(req.body?.action, req.body?.payload ?? {});
    } catch (validationError) {
      return res.status(400).json({
        error: validationError.message,
      });
    }

    return res.status(500).json({
      error: 'Không thể xử lý command',
    });
  }
});

// =====================================================
// COMMAND HISTORY
// =====================================================

router.get('/commands', async (req, res) => {
  try {
    const commands =
      await commandManager.getRecentCommands(req.query.limit);

    res.json(commands);

  } catch (error) {
    console.error('[COMMAND HISTORY]', error.message);

    res.status(500).json({
      error: 'Không thể đọc command history',
    });
  }
});

module.exports = router;
