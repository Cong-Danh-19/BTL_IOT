#ifndef __DOOR_CONTROL_H__
#define __DOOR_CONTROL_H__

#include "global.h"

// RFID RC522 + keypad TTP229 + servo cửa + tự đóng + khóa tạm
void door_control_task(void *pvParameters);
void door_open(SpSource src, const char *why);
void door_close(SpSource src);

#endif
