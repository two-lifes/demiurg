#pragma once
#include <WiFi.h>
namespace gps {
constexpr int gpsRx = 4;
constexpr unsigned long gpsBaud = 9600;
constexpr unsigned long staleMs = 3500;

char sentence[128];
size_t used = 0;
unsigned long bytesIn = 0, valid = 0, bad = 0;
unsigned long lastByte = 0, lastNmea = 0, lastGga = 0;
int quality = -1, satellites = -1;
char utc[9] = {};
unsigned long lastUtc = 0, lastGsv = 0, firstPartAt = 0;

// В NMEA u-blox 6 до девяти частей GSV, по четыре спутника на часть.
struct SkyView {
  int count = -1;
  int id[36];
  int signal[36];
};
SkyView pending, sky;
int nextPart = 0;

int hexDigit(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}

int numberField(const char *field, int limit = 99) {
  if (!field || !*field) return -1;
  int value = 0;
  while (*field) {
    if (*field < '0' || *field > '9') return -1;
    value = value * 10 + (*field++ - '0');
    if (value > limit) return -1;
  }
  return value;
}

void parseUtc(const char *value, unsigned long now) {
  if (!value || strspn(value, "0123456789") != 6) return;
  if (value[6] && (value[6] != '.' || !value[7] ||
                   strspn(value + 7, "0123456789") != strlen(value + 7))) return;
  if (strncmp(value, "23", 2) > 0 || value[2] > '5' || strncmp(value + 4, "60", 2) > 0) return;
  snprintf(utc, sizeof(utc), "%.2s:%.2s:%.2s", value, value + 2, value + 4);
  lastUtc = now;
}

void parseGsv(char *fields, unsigned long now) {
  const int parts = numberField(strsep(&fields, ","), 9);
  const int part = numberField(strsep(&fields, ","), 9);
  const int count = numberField(strsep(&fields, ","), 36);
  if (part == 1) {
    pending.count = count;
    firstPartAt = now;
    nextPart = 1;
  }
  // Не смешиваем части предыдущего обзора с новым, даже при потере пакета.
  if (count < 0 || parts != (count ? (count + 3) / 4 : 1) ||
      part < 1 || part > parts || part != nextPart || count != pending.count ||
      now - firstPartAt > staleMs) {
    nextPart = 0;
    return;
  }
  nextPart = 0;
  for (int i = (part - 1) * 4; i < count && i < part * 4; ++i) {
    const int id = numberField(strsep(&fields, ","), 999);
    strsep(&fields, ",");  // Угол места
    strsep(&fields, ",");  // Азимут
    const char *level = strsep(&fields, ",");
    if (id < 1 || !level) return;
    const int signal = numberField(level);
    if (*level && signal < 0) return;
    pending.id[i] = id;
    pending.signal[i] = signal;
  }
  if (part == parts) {
    sky = pending;
    lastGsv = now;
  } else {
    nextPart = part + 1;
  }
}

void parseNmea(unsigned long now) {
  char *star = strchr(sentence, '*');
  if (!star || star - sentence < 7 || sentence[6] != ',' || strlen(star + 1) != 2) {
    ++bad;
    return;
  }
  uint8_t sum = 0;
  for (const char *p = sentence + 1; p < star; ++p) sum ^= *p;
  if (hexDigit(star[1]) != (sum >> 4) || hexDigit(star[2]) != (sum & 15)) {
    ++bad;
    return;
  }
  ++valid;
  lastNmea = now;
  *star = 0;
  char *fields = sentence + 7;
  if (strncmp(sentence, "$GPGSV,", 7) == 0) {
    parseGsv(fields, now);
    return;
  }
  const bool gga = strncmp(sentence + 3, "GGA,", 4) == 0;
  if (!gga && strncmp(sentence + 3, "RMC,", 4) != 0) return;
  parseUtc(strsep(&fields, ","), now);
  if (!gga) return;

  // До первого решения поля координат пусты, их позиции нужно сохранить.
  for (int i = 0; i < 4; ++i) {
    if (!strsep(&fields, ",")) return;
  }
  quality = numberField(strsep(&fields, ","));
  satellites = numberField(strsep(&fields, ","));
  lastGga = now;
}

void receiveByte(char c, unsigned long now) {
  ++bytesIn;
  lastByte = now;
  if (c == '$') {
    if (used) ++bad;
    used = 0;
  } else if (!used) {
    return;
  } else if (c == '\r' || c == '\n') {
    sentence[used] = 0;
    parseNmea(now);
    used = 0;
    return;
  } else if (used >= sizeof(sentence) - 1 || c < ' ' || c > '~') {
    ++bad;
    used = 0;
    return;
  }
  sentence[used++] = c;
}


bool fresh() { return valid && millis()-lastNmea <= staleMs; }
bool gga() { return fresh() && quality>=0 && millis()-lastGga <= staleMs; }
int visible() { return fresh() && millis()-lastGsv <= staleMs ? sky.count : -1; }
const char *link() {
  return fresh() ? "OK" : !bytesIn || millis()-lastByte > staleMs ? "NO DATA" : "NO NMEA";
}
}

namespace radio {
constexpr int cs = 25, miso = 10;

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


bool ready=false;
int peak=-140, high=-140;
unsigned long checkAt=0, peakAt=0;
void poll(unsigned long now) {
  if (!ready) {
    if (now-checkAt >= 3000) {
      checkAt=now;
      ready=startRx();
      peak=high=-140;
    }
    return;
  }
  uint8_t raw;
  if (!readStatus(0x34,raw) || (now-checkAt>=500 && !inRx())) {
    ready=false;
    checkAt=now;
    return;
  }
  if (now-checkAt>=500) checkAt=now;
  high=max(high,int(int8_t(raw)*0.5f-74));
  if (now-peakAt>=500) {
    peak=high;
    high=-140;
    peakAt=now;
  }
}
}

namespace wifiTest {
struct AccessPoint { String name; int power; };
AccessPoint list[64];
int count=0, total=0;
bool busy=false, failed=false;
void start() {
  if (busy) return;
  failed=!WiFi.mode(WIFI_STA) || !WiFi.setBandMode(WIFI_BAND_MODE_AUTO);
  if (!failed) {
    busy=WiFi.scanNetworks(true,false,true)==WIFI_SCAN_RUNNING;
    failed=!busy;
  }
}
void poll() {
  if (!busy) return;
  int n=WiFi.scanComplete();
  if (n==WIFI_SCAN_RUNNING) return;
  busy=false;
  failed=n<0;
  count=0;
  total=max(0,n);
  for (int i=0;i<min(total,256);++i) {
    int r=WiFi.RSSI(i), pos=count;
    while (pos && list[pos-1].power<r) {
      if (pos<64) list[pos]=list[pos-1];
      --pos;
    }
    if (pos<64) {
      list[pos]={WiFi.SSID(i),r};
      if (count<64) ++count;
    }
  }
  WiFi.scanDelete();
}
}
