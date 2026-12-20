#ifndef __TASK_TOOGLE_BOOT_H__
#define __TASK_TOOGLE_BOOT_H__

#include "global.h"

// Giữ nút BOOT > 5s: khôi phục cấu hình gốc
//  - YoloUNO: xóa NVS (lịch, ngưỡng, kênh ESP-NOW) về mặc định
//  - N16R8  : xóa file Wi-Fi / CORE IoT (info.dat) và khởi động lại
void Task_Toogle_BOOT(void *pvParameters);

#endif
