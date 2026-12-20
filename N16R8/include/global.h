#ifndef __GLOBAL_H__
#define __GLOBAL_H__

#include <Arduino.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/semphr.h"
#include "freertos/queue.h"
#include <SmartProto.h>



// =====================================================================
//  ESP32-S3-DevKitC-1 N16R8 GATEWAY - chân theo src gốc Test_AI (đi dây thật)
//    TFT  : MOSI=11, SCK=12, MISO=13, CS=10, DC=9, RST=14, LED/BL -> 3V3
//    Touch: T_CS=15, T_DIN=11, T_DO=13, T_CLK=12 (chung SPI với TFT), T_IRQ bỏ trống
//    Loa MAX98357A (I2S0): BCLK=5, LRC=6, DIN=7
//    Mic INMP441  (I2S1): SCK=16, WS=17, SD=18
//  Không dùng: 0/3/45/46 (strapping), 19/20 (USB), 26-32 (flash),
//              33-37 (PSRAM Octal), 43/44 (UART0)
// =====================================================================
#define LED_GPIO 48       // LED RGB WS2812 trên board (v1.0 = 48, v1.1 = 38) - chưa dùng
#define MIC_SCK_PIN 16
#define MIC_WS_PIN 17
#define MIC_SD_PIN 18
#define AMP_BCLK_PIN 5
#define AMP_LRC_PIN 6
#define AMP_DIN_PIN 7
#define TZ_OFFSET_S (7 * 3600)
#define NTP_SERVER "pool.ntp.org"

// ------------------------- Dùng chung --------------------------------
extern float glob_temperature;
extern float glob_humidity;
extern float glob_soil_moisture;
extern int glob_soil_moisture_raw;


extern String WIFI_SSID;
extern String WIFI_PASS;
extern String CORE_IOT_TOKEN;
extern String CORE_IOT_SERVER;
extern String CORE_IOT_PORT;
extern String ssid;
extern String password;
extern bool isWifiConnected;
extern SemaphoreHandle_t xBinarySemaphoreInternet;

#endif
