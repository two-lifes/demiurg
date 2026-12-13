// Demiurg v7 · TFT 240 × 320, общие команды ILI9341 и ST7789.
#include <Arduino.h>
#include <SPI.h>

constexpr int cs = 2, dc = 9, rst = 1, radioCs = 25;
constexpr int width = 240, height = 320;
constexpr uint16_t white = 0xFFFF, black = 0x0000;
const SPISettings settings(4000000, MSBFIRST, SPI_MODE0);

void command(uint8_t code, int value = -1) {
  digitalWrite(dc, LOW);
  SPI.transfer(code);
  digitalWrite(dc, HIGH);
  if (value >= 0) SPI.transfer(value);
}

void rect(int x, int y, int w, int h, uint16_t color) {
  static uint8_t row[2 * width];
  if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > width || y + h > height) return;
  for (int i = 0; i < w; ++i) {
    row[2 * i] = color >> 8;
    row[2 * i + 1] = color & 0xFF;
  }
  SPI.beginTransaction(settings);
  digitalWrite(cs, LOW);
  command(0x2A);
  SPI.transfer16(x);
  SPI.transfer16(x + w - 1);
  command(0x2B);
  SPI.transfer16(y);
  SPI.transfer16(y + h - 1);
  command(0x2C);
  for (int i = 0; i < h; ++i) SPI.writeBytes(row, 2 * w);
  digitalWrite(cs, HIGH);
  SPI.endTransaction();
}

void pattern() {
  rect(0, 0, width, height, white);
  rect(3, 3, 234, 314, black);
  // Число точек в углах по часовой стрелке позволяет заметить отражение.
  for (int corner = 0; corner < 4; ++corner) {
    for (int i = 0; i <= corner; ++i) {
      int x = (corner == 1 || corner == 2) ? 220 - 14 * i : 12 + 14 * i;
      rect(x, corner < 2 ? 14 : 298, 8, 8, white);
    }
  }
  const uint16_t colors[] = {0xF800, 0x07E0, 0x001F};
  for (int i = 0; i < 3; ++i) rect(12 + i * 72, 36, 72, 160, colors[i]);
  for (int i = 0; i < 12; ++i) {
    const uint16_t gray = (i * 31 / 11) * 0x801 + (i * 63 / 11) * 32;
    rect(12 + i * 18, 206, 18, 36, gray);
  }
  rect(12, 260, 216, 12, 0x3186);
}

void setup() {
  Serial.begin(115200);
  // CC1101 остаётся на общей шине, но не должен реагировать на команды TFT.
  pinMode(radioCs, OUTPUT);
  digitalWrite(radioCs, HIGH);
  pinMode(cs, OUTPUT);
  digitalWrite(cs, HIGH);
  pinMode(dc, OUTPUT);
  pinMode(rst, OUTPUT);
  digitalWrite(rst, LOW);
  delay(20);
  digitalWrite(rst, HIGH);
  delay(150);
  if (!SPI.begin(8, 10, 7, -1)) {
    while (true) {
      Serial.println("TFT SPI init failed");
      delay(2000);
    }
  }
  SPI.beginTransaction(settings);
  digitalWrite(cs, LOW);
  command(0x11);  // Sleep out
  delay(150);
  command(0x3A, 0x55);  // RGB565
  command(0x36, 0x48);  // Портрет, BGR
  command(0x20);
  command(0x13);
  command(0x29);
  digitalWrite(cs, HIGH);
  SPI.endTransaction();
  delay(50);
  pattern();
}

void loop() {
  static int x = 12, step = 4;
  rect(x, 260, 16, 12, 0x3186);
  x += step;
  rect(x, 260, 16, 12, white);
  if (x == 212 || x == 12) {
    Serial.printf("TFT 240x320 | SPI 4 MHz | marker x=%d | visual check required\n", x);
    step = -step;
  }
  delay(30);
}
