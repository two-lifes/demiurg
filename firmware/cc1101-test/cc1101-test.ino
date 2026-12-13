// Demiurg v7. Только уровень сигнала на 433,92 МГц, без чтения пакетов.
#include <Arduino.h>
#include <SPI.h>

constexpr int cs = 25, sck = 8, miso = 10, mosi = 7;

bool command(uint8_t header, int data = -1, uint8_t *result = nullptr) {
  SPI.beginTransaction(SPISettings(500000, MSBFIRST, SPI_MODE0));
  digitalWrite(cs, LOW);
  const unsigned long start = micros();
  while (digitalRead(miso)) {
    if (micros() - start >= 10000) {
      digitalWrite(cs, HIGH);
      SPI.endTransaction();
      return false;
    }
  }
  SPI.transfer(header);
  if (result) *result = SPI.transfer(0);
  else if (data >= 0) SPI.transfer(data);
  digitalWrite(cs, HIGH);
  SPI.endTransaction();
  return true;
}

bool readStatus(uint8_t address, uint8_t &value) {
  return command(address | 0xC0, -1, &value);
}

bool inRx() {
  uint8_t state;
  return readStatus(0x35, state) && (state & 0x1F) == 0x0D;
}

bool startRx() {
  uint8_t part, version;
  if (!readStatus(0x30, part) || !readStatus(0x31, version) ||
      part != 0 || (version != 0x14 && version != 0x04)) return false;
  if (!command(0x30)) return false;  // SRES
  delay(5);
  // 26 МГц, FREQ = round(433.92 * 65536 / 26). Без синхрослова RSSI не замирает.
  if (!command(0x0D, 0x10) || !command(0x0E, 0xB0) || !command(0x0F, 0x71) ||
      !command(0x10, 0x8A) || !command(0x11, 0x83) || !command(0x12, 0x00) ||
      !command(0x08, 0x30) || !command(0x33)) return false;  // SCAL
  delay(5);
  if (!command(0x34)) return false;  // SRX
  delay(10);
  return inRx();
}

void setup() {
  Serial.begin(115200);
  pinMode(cs, OUTPUT);
  digitalWrite(cs, HIGH);
  SPI.begin(sck, miso, mosi, -1);
  digitalWrite(cs, HIGH);
  delay(10);
}

void loop() {
  if (!startRx()) {
    Serial.println("CC1101 SPI/RX error, retrying");
    delay(1000);
    return;
  }
  Serial.println("CC1101 RX 433.92 MHz | Measuring background for 2 s");
  float background = 0;
  for (int window = 0; inRx(); ++window) {
    const unsigned long start = millis();
    float peak = -150, total = 0;
    int samples = 0;
    do {
      uint8_t raw;
      if (!readStatus(0x34, raw)) {
        Serial.println("RSSI read error");
        return;
      }
      const float level = static_cast<int8_t>(raw) * 0.5f - 74.0f;
      if (level > peak) peak = level;
      total += level;
      ++samples;
      delay(2);
    } while (millis() - start < 250);
    const float mean = total / samples;
    if (window < 8) {
      background += (mean - background) / (window + 1);
      continue;
    }
    const float rise = peak - background;
    Serial.printf("433.92 MHz | base=%5.1f dBm | max=%5.1f dBm | %+5.1f dB %s\n",
                  background, peak, rise, rise >= 12 ? "<<< PEAK" : "");
    if (rise < 12) background += (mean - background) * 0.05f;
  }
  Serial.println("RX stopped, restarting");
}
