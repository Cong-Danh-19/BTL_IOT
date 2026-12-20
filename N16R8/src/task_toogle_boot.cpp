#include "task_toogle_boot.h"
#include <WiFi.h>
#include "task_check_info.h"

#define BOOT_BUTTON_PIN 0
#define HOLD_TIME_MS 5000

void Task_Toogle_BOOT(void *pvParameters)
{
  pinMode(BOOT_BUTTON_PIN, INPUT_PULLUP);

  unsigned long buttonPressStartTime = 0;
  bool isPressed = false;

  Serial.println("BOOT: San sang. Nhan giu > 5s de Factory Reset.");

  for (;;)
  {
    if (digitalRead(BOOT_BUTTON_PIN) == LOW)
    {
      if (!isPressed)
      {
        isPressed = true;
        buttonPressStartTime = millis();
        Serial.println(">> Nut BOOT dang duoc nhan...");
      }
      else if (millis() - buttonPressStartTime > HOLD_TIME_MS)
      {
        Serial.println("\n[SYSTEM] === FACTORY RESET KICH HOAT ===");
        WiFi.disconnect(true, true);
        vTaskDelay(pdMS_TO_TICKS(500));
        Serial.println("[SYSTEM] Da xoa WiFi NVS + file cau hinh, khoi dong lai...");
        Serial.flush();
        Delete_info_File();  // tự restart
      }
    }
    else if (isPressed)
    {
      isPressed = false;
      Serial.println(">> Da nha nut BOOT.");
    }
    vTaskDelay(pdMS_TO_TICKS(100));
  }
}
