#pragma once
#include <Preferences.h>
#include "Text.h"

enum Page { Home, GPS, Wifi, RF, Display, Draw, Calibration };
Page page=Home;
int offset=0;
bool saved=false, dirty=true;
struct Points { int x[4],y[4]; };
constexpr char touchKey[]="touch2";  // Калибровка для MADCTL 0x08

bool loadCalibration() {
  Preferences prefs;
  Points points;
  if (!prefs.begin("demiurg",true)) return false;
  bool ok=prefs.getBytesLength(touchKey)==sizeof(points) &&
          prefs.getBytes(touchKey,&points,sizeof(points))==sizeof(points);
  prefs.end();
  if (!ok) return false;
  for (int i=0;i<4;i++) {
    rawX[i]=points.x[i];
    rawY[i]=points.y[i];
    if (rawX[i]<=0 || rawX[i]>=4095 || rawY[i]<=0 || rawY[i]>=4095) return false;
  }
  saved=calibrate();
  return saved;
}

bool saveCalibration() {
  Points points;
  memcpy(points.x,rawX,sizeof rawX);
  memcpy(points.y,rawY,sizeof rawY);
  Preferences prefs;
  if (!prefs.begin("demiurg",false)) return false;
  bool ok=prefs.putBytes(touchKey,&points,sizeof(points))==sizeof(points);
  prefs.end();
  return ok;
}

void crosshair() {
  target();
  label(48,130,12,"CALIBRATION",accent,black);
  label(24,163,16,String("TAP WHITE  ")+(stage+1)+"/4",white,black);
}

void openPage(Page next) {
  page=next;
  offset=0;
  dirty=true;
  if (page==Calibration) { stage=0; crosshair(); return; }
  if (page==Display) { pattern(); return; }
  rect(0,0,240,320,bg);
  const char *titles[]={"DEMIURG / V7","GPS / NEO-6M","WI-FI / DBM","CC1101 / RX","","TOUCH / DRAW"};
  label(12,16,18,titles[page],accent);
  rect(12,40,216,2,accent);
  if (page==Home) {
    const char *names[]={"GPS","WI-FI","CC1101","DISPLAY","TOUCH"};
    for (int i=0;i<5;i++) {
      rect(6,52+i*53,228,47,card);
      label(14,68+i*53,7,names[i],white,card);
    }
    label(108,227,10,"RGB TEST",accent,card);
    label(108,280,10,saved?"CAL SAVED":"RAM ONLY",saved?accent:warn,card);
  } else {
    rect(0,270,240,50,card);
    label(10,288,4,"MENU",accent,card);
    if (page==GPS || page==Wifi) label(82,288,4,"NEXT",white,card);
    if (page==Wifi) label(174,288,4,"SCAN",white,card);
    if (page==Draw) {
      label(82,288,5,"CLEAR",white,card);
      label(174,288,4,"CAL",warn,card);
    }
  }
}

String numberOrDash(int n) { return n<0 ? String("-") : String(n); }

void render() {
  using namespace wifiTest;
  if (page==Home) {
    label(108,68,10,gps::gga() ? String("USED ")+numberOrDash(gps::satellites) : String(gps::link()),gps::fresh()?accent:warn,card);
    label(108,121,10,busy?String("SCANNING"):failed?String("ERROR"):String(total)+" AP",failed?warn:accent,card);
    label(108,174,10,radio::ready?"RX OK":"CHECK",radio::ready?accent:warn,card);
  } else if (page==Wifi) {
    if (offset>=count) offset=0;
    label(12,56,18,busy?String("SCANNING..."):failed?String("SCAN FAILED"):String(total)+" AP / PAGE "+(1+offset/6),accent);
    for (int i=0;i<6;i++) {
      int j=offset+i;
      label(6,88+i*29,14,j<count?list[j].name:String(""));
      label(174,88+i*29,5,j<count?String(list[j].power):String(""),accent);
    }
  } else if (page==GPS) {
    int n=gps::visible();
    if (offset>=n) offset=0;
    label(12,55,18,String("UART ")+gps::link(),accent);
    label(12,82,18,String("FIX ")+(!gps::gga()?"-":gps::quality==0?"NO":gps::quality<=2?"YES":"OTHER"));
    label(12,109,18,String("VIEW ")+numberOrDash(n)+" USED "+numberOrDash(gps::gga()?gps::satellites:-1));
    label(12,136,18,String("UTC ")+(gps::utc[0] && millis()-gps::lastUtc<=gps::staleMs?gps::utc:"-"));
    for (int i=0;i<4;i++) {
      int j=i+offset;
      label(12,166+25*i,18,j<n?String("PRN ")+gps::sky.id[j]+"  CN0 "+numberOrDash(gps::sky.signal[j]):String(""),accent);
    }
  } else if (page==RF) {
    label(12,72,18,"433.92 MHZ");
    bool valid=radio::ready && radio::peak>-140;
    label(12,119,18,valid?String("PEAK ")+radio::peak+" DBM":String("NO SAMPLE"));
    int w=valid?constrain((radio::peak+110)*216/90,0,216):0;
    rect(12,155,w,24,accent);
    rect(12+w,155,216-w,24,card);
    label(12,196,18,"-110           -20");
  }
}

void tap(int x,int y) {
  if (page==Home) {
    if (y>=52 && (y-52)/53<5 && (y-52)%53<47) openPage(Page(1+(y-52)/53));
  } else if (page==Display || (y>=270 && x<72)) openPage(Home);
  else if (y>=270) {
    if (page==Draw) openPage(x<156?Draw:Calibration);
    if (page==Wifi && x>=156) { wifiTest::start(); offset=0; }
    if (x<156) offset+=page==Wifi?6:page==GPS?4:0;
    dirty=true;
  }
}

void handleTouch() {
  static unsigned long lastDown=0;
  static bool held=false;
  static int prevX=-1, prevY=-1;
  int x,y,z;
  if (!sample(x,y,z)) {
    if (millis()-lastDown>70) { held=false; prevX=-1; }
    return;
  }
  lastDown=millis();
  if (page==Calibration) {
    if (!held) {
      rawX[stage]=x;
      rawY[stage++]=y;
      if (stage==4 && calibrate()) {
        saved=saveCalibration();
        openPage(Home);
      } else {
        if (stage==4) stage=0;
        crosshair();
      }
    }
  } else if (!held || prevX>=0) {
      int px = constrain((int)lroundf(119.5f + 199*((x-centerX)*by-(y-centerY)*bx)/det), 2, 237);
      int py = constrain((int)lroundf(159.5f + 279*((y-centerY)*ax-(x-centerX)*ay)/det), 2, 317);
      if (!held) tap(px,py);
      if (page!=Draw || py<45 || py>=268 || (held && prevX<0) || dirty) { held=true; return; }
      if (prevX < 0) { prevX = px; prevY = py; }
      int steps = 1 + max(abs(px-prevX), abs(py-prevY)) / 3;
      for (int i = 1; i <= steps; ++i) {
        rect(prevX + (px-prevX)*i/steps - 2, prevY + (py-prevY)*i/steps - 2, 5, 5, 0x07FF);
      }
      prevX = px;
      prevY = py;

  }
  held=true;
}

void refresh() {
  static unsigned long last=0, report=0;
  unsigned long now=millis();
  if (dirty || now-last>=500) {
    last=now;
    dirty=false;
    render();
  }
  if (now-report>=2000) {
    report=now;
    Serial.printf("DIAG t=%lu page=%d cal=%s GPS=%s nmea=%lu bad=%lu WiFi=%s AP=%d CC1101=%s peak=%d\n",
      now/1000,int(page),page==Calibration?"WAIT":saved?"SAVED":"RAM",gps::link(),gps::valid,gps::bad,
      wifiTest::busy?"SCAN":wifiTest::failed?"ERROR":"OK",wifiTest::total,radio::ready?"RX":"ERROR",radio::peak);
  }
}
