const express = require('express');

const scheduleService = require('./schedule.service');

const router = express.Router();

// =====================================================
// GET CURRENT SCHEDULE CAPABILITIES
// =====================================================

router.get('/schedules', async (req, res) => {
  try {
    const schedules =
      await scheduleService.listSchedules();

    res.json(schedules);

  } catch (error) {
    console.error('[SCHEDULE LIST]', error.message);

    res.status(500).json({
      error: 'Không thể đọc thông tin schedule',
    });
  }
});

// =====================================================
// GET ARCHIVED DATABASE SCHEDULES
// =====================================================

router.get('/schedules/archive', async (req, res) => {
  try {
    const schedules =
      await scheduleService.listArchivedSchedules();

    res.json({
      confirmed: false,

      data_origin: 'LEGACY_DB',

      message:
        'Dữ liệu lịch cũ được lưu để tham khảo, ' +
        'không phải cấu hình đã xác nhận từ YoloUNO.',

      schedules,
    });

  } catch (error) {
    console.error(
      '[SCHEDULE ARCHIVE]',
      error.message
    );

    res.status(500).json({
      error: 'Không thể đọc lịch lưu trữ',
    });
  }
});

// =====================================================
// UPDATE SCHEDULE
// Success only after YoloUNO confirms the new schedule.
// =====================================================

router.put('/schedules/:deviceKey', async (req, res) => {
  try {
    const schedule = await scheduleService.updateSchedule(
      req.params.deviceKey,
      req.body
    );

    return res.json({
      ok: true,
      confirmed: true,
      mqtt_publish_queued: true,
      schedule,
    });

  } catch (error) {
    const status = error.statusCode || 500;

    if (status >= 500) {
      console.error(
        '[SCHEDULE UPDATE]',
        error.message
      );
    }

    return res.status(status).json({
      ok: false,
      confirmed: false,

      mqtt_publish_queued: false,

      error: status >= 500
        ? 'Không thể xử lý yêu cầu schedule'
        : error.message,
    });
  }
});

module.exports = router;
