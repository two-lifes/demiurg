#include "Panel.h"
#include "Sensors.h"
#include "Dashboard.h"

void setup() {
  initPanel();
  Serial1.begin(gps::gpsBaud, SERIAL_8N1, gps::gpsRx, -1);
  radio::ready=radio::startRx();
  wifiTest::start();
  openPage(loadCalibration() ? Home : Calibration);
}

void loop() {
  while (Serial1.available()) {
    int c=Serial1.read();
    if (c<0) break;
    gps::receiveByte(char(c),millis());
  }
  wifiTest::poll();
  radio::poll(millis());
  handleTouch();
  refresh();
  delay(3);
}
