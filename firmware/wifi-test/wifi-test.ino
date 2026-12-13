// Demiurg v7 / ESP32-C5. Проверка приёма с внешней антенной через UART.
#include <Arduino.h>
#include <WiFi.h>

void setup() {
  Serial.begin(115200);
  while (!WiFi.mode(WIFI_STA) || !WiFi.setBandMode(WIFI_BAND_MODE_AUTO)) {
    Serial.println("Wi-Fi init failed. Retrying...");
    delay(3000);
  }
}

void loop() {
  // Пассивный обзор обоих диапазонов без подключения к точкам доступа.
  const int16_t count = WiFi.scanNetworks(false, false, true);
  if (count < 0) {
    Serial.printf("Wi-Fi scan failed (%d)\n", count);
  } else if (count == 0) {
    Serial.println("No networks found");
  } else {
    Serial.println("\nRSSI       SSID");
    // Драйвер сортирует по убыванию RSSI. Индекс Arduino WiFi имеет тип uint8_t.
    for (int i = 0; i < count && i <= UINT8_MAX; ++i) {
      String name = WiFi.SSID(i);
      if (name.isEmpty()) continue;
      // Управляющие символы в имени сети не должны менять вывод терминала.
      for (size_t j = 0; j < name.length(); ++j) {
        const uint8_t c = name[j];
        if (c < 32 || c == 127) name[j] = '?';
      }
      Serial.printf("%4ld dBm   %s\n", static_cast<long>(WiFi.RSSI(i)), name.c_str());
    }
  }
  WiFi.scanDelete();
  delay(3000);
}
