#pragma once
// Demiurg v7 · TFT 240 × 320, общие команды ILI9341 и ST7789.
#include <Arduino.h>
#include <SPI.h>

constexpr int touchCs = 3, irq = 0;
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

void windowStart(int x,int y,int w,int h) {
  SPI.beginTransaction(settings);
  digitalWrite(cs, LOW);
  command(0x2A);
  SPI.transfer16(x);
  SPI.transfer16(x + w - 1);
  command(0x2B);
  SPI.transfer16(y);
  SPI.transfer16(y + h - 1);
  command(0x2C);
}

void rect(int x, int y, int w, int h, uint16_t color) {
  static uint8_t row[2 * width];
  if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > width || y + h > height) return;
  for (int i = 0; i < w; ++i) {
    row[2 * i] = color >> 8;
    row[2 * i + 1] = color & 0xFF;
  }
  windowStart(x,y,w,h);
  for (int i = 0; i < h; ++i) SPI.writeBytes(row, 2 * w);
  digitalWrite(cs, HIGH);
  SPI.endTransaction();
}


const SPISettings slow(500000, MSBFIRST, SPI_MODE0);
int rawX[4], rawY[4], stage = 0;
const int tx[] = {20, 219, 219, 20};
const int ty[] = {20, 20, 299, 299};
float ax, ay, bx, by, centerX, centerY, det;
int median(int a, int b, int c) {
  return a + b + c - min(a, min(b, c)) - max(a, max(b, c));
}

bool sample(int &x, int &y, int &pressure) {
  SPI.beginTransaction(slow);
  digitalWrite(touchCs, LOW);
  SPI.transfer(0xB1);
  int z1 = SPI.transfer16(0xC1) >> 3;
  int z2 = SPI.transfer16(0x91) >> 3;
  pressure = z1 + 4095 - z2;
  SPI.transfer16(0x91);
  int a[3], b[3];
  for (int i = 0; i < 3; ++i) {
    a[i] = SPI.transfer16(i == 2 ? 0xD0 : 0xD1) >> 3;
    b[i] = SPI.transfer16(i == 2 ? 0 : 0x91) >> 3;
  }
  digitalWrite(touchCs, HIGH);
  SPI.endTransaction();
  x = median(a[0], a[1], a[2]);
  y = median(b[0], b[1], b[2]);
  return pressure >= 250 && pressure < 4095 && x > 0 && x < 4095 && y > 0 && y < 4095;
}

void target() {
  rect(0, 0, width, height, black);
  for (int i = 0; i < 4; ++i) {
    const uint16_t color = i < stage ? 0x04D7 : i == stage ? white : 0x3186;
    rect(tx[i] - 13, ty[i] - 1, 27, 3, color);
    rect(tx[i] - 1, ty[i] - 13, 3, 27, color);
  }
}

bool calibrate() {
  // Две оси строятся по противоположным сторонам без предположений об ориентации.
  ax = (rawX[1]+rawX[2]-rawX[0]-rawX[3]) / 2.0f;
  ay = (rawY[1]+rawY[2]-rawY[0]-rawY[3]) / 2.0f;
  bx = (rawX[2]+rawX[3]-rawX[0]-rawX[1]) / 2.0f;
  by = (rawY[2]+rawY[3]-rawY[0]-rawY[1]) / 2.0f;
  centerX = (rawX[0]+rawX[1]+rawX[2]+rawX[3]) / 4.0f;
  centerY = (rawY[0]+rawY[1]+rawY[2]+rawY[3]) / 4.0f;
  det = ax*by - ay*bx;
  return fabsf(det) > 1000000 &&
         abs(rawX[0]+rawX[2]-rawX[1]-rawX[3]) < 600 &&
         abs(rawY[0]+rawY[2]-rawY[1]-rawY[3]) < 600;
}

void initPanel() {
  Serial.begin(115200);
  pinMode(touchCs, OUTPUT);
  digitalWrite(touchCs, HIGH);
  pinMode(irq, INPUT_PULLUP);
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
  command(0x36, 0x08);  // Портрет, BGR, без отражения по X
  command(0x20);
  command(0x13);
  command(0x29);
  digitalWrite(cs, HIGH);
  SPI.endTransaction();
  delay(50);
  int x, y, z;
  sample(x, y, z);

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
