#ifndef __SCHEDULE_TASK_H__
#define __SCHEDULE_TASK_H__

#include <time.h>
#include "global.h"

// Đồng hồ (nhận giờ NTP từ gateway) + chạy lịch đèn / tưới / cho cá ăn.
// Chưa có giờ hợp lệ => không chạy lịch.
void schedule_task(void *pvParameters);
void time_set(uint32_t epochUtc, int32_t tzOffset);
bool time_valid();
uint32_t time_now();               // epoch UTC, 0 nếu chưa hợp lệ
bool time_local(struct tm &t);
int32_t time_tz();

#endif
