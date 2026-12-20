#ifndef __NEO_BLINKY_H__
#define __NEO_BLINKY_H__

#include <Adafruit_NeoPixel.h>
#include "global.h"

// NeoPixel onboard = đèn trạng thái hệ thống:
//  xanh lá = đã kết nối gateway, đỏ nháy = mất kết nối,
//  xanh dương = đang tưới, vàng = có vật thể trước cửa, tím = khóa tạm
void neo_blinky(void *pvParameters);

#endif
