#ifndef __TFT_DISPLAY_H__
#define __TFT_DISPLAY_H__

#include <TFT_eSPI.h>
#include "global.h"

// TFT ILI9341 2.4" + cảm ứng XPT2046 - bảng điều khiển trước cửa nhà.
// 6 tab: Home | Door | Light | Garden | Fish | Settings
// Lần đầu chạy sẽ hiệu chuẩn cảm ứng (lưu /touch.cal trong LittleFS);
// giữ tay lên màn hình khi khởi động để hiệu chuẩn lại.
void tft_display_task(void *pvParameters);

#endif
