#ifndef __BUZZER_H__
#define __BUZZER_H__

#include "global.h"

// ===== BUZZER PATTERNS ====== 

enum BuzzPattern : uint8_t // Enumeration (enum) là kiểu dữ liệu liệt kê
{
    BZ_KEY = 0, // Chạm phím
    BZ_RFID,  // Xác thực RFID
    BZ_DOOR_OPEN,  // Mở cửa
    BZ_VISITOR,  // Phát hiện vật thể
    BZ_WATER_START, // Bắt đầu tưới
    BZ_WATER_END,   // Kết thúc tưới 
    BZ_FEED, // Cho cá ăn
    BZ_ERROR,   // Báo lỗi 
    BZ_WATER_MANUAL, // Tưới theo yêu cầu
    BZ_BUTTON_OPEN,
    BZ_DOOR_CLOSE,
    BZ_RFID_DENIED // RFID rejected; same sound as BZ_ERROR
};

// ===== BUZZER CONFIGURATION =====
#define BUZZER_KEY_MS          60 // Thời gian beep khi nhấn phím
#define BUZZER_QUEUE_LENGTH    32 // Số yêu cầu tối đa trong hàng đợi
#define BUZZER_GAP_MS          120 // Khoảng nghỉ giữa hai âm báo

// ===== PUBLIC API =====
void buzzer_task(void *pvParameters);
void buzzer_play(BuzzPattern p);

#endif 