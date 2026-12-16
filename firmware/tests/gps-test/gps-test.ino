// Demiurg v7 / ESP32-C5. Принимаем данные GPS, не меняя настройки приёмника.
#include <Arduino.h>

constexpr int gpsRx = 4;
constexpr unsigned long gpsBaud = 9600;
constexpr unsigned long reportMs = 2000;
constexpr unsigned long staleMs = 3500;

char sentence[128];
size_t used = 0;
unsigned long bytesIn = 0, valid = 0, bad = 0;
unsigned long lastByte = 0, lastNmea = 0, lastGga = 0, lastReport = 0;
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

void setup() {
  Serial.begin(115200);
  Serial1.begin(gpsBaud, SERIAL_8N1, gpsRx, -1);
  Serial.println("DEMIURG GPS TEST | RX=GPIO4 | 9600 8N1 | GGA GSV RMC");
}

void loop() {
  while (Serial1.available()) {
    int c = Serial1.read();
    if (c < 0) break;
    receiveByte(static_cast<char>(c), millis());
  }
  const unsigned long now = millis();
  if (now - lastReport >= reportMs) {
    lastReport = now;
    const bool fresh = valid && now - lastNmea <= staleMs;
    const bool gga = fresh && quality >= 0 && now - lastGga <= staleMs;
    const char *link = !bytesIn || now - lastByte > staleMs ? "NO_DATA" :
                       fresh ? "OK" : "NO_NMEA";
    const char *fix = !gga ? "UNKNOWN" : quality == 1 || quality == 2 ? "YES" :
                      quality == 0 ? "NO" : "OTHER";
    const bool view = fresh && sky.count >= 0 && now - lastGsv <= staleMs;
    const bool clockReady = fresh && utc[0] && now - lastUtc <= staleMs;
    Serial.printf("GPS t=%lus link=%s bytes=%lu nmea=%lu bad=%lu UTC=%s fix=%s visible=",
                  now / 1000, link, bytesIn, valid, bad, clockReady ? utc : "-", fix);
    if (view) Serial.print(sky.count);
    else Serial.print("-");
    Serial.print(" used=");
    if (gga && satellites >= 0) Serial.println(satellites);
    else Serial.println("-");
    if (view && sky.count) {
      Serial.print("C/N0 (dB-Hz)");
      for (int i = 0; i < sky.count; ++i) {
        Serial.printf("  PRN%02d=", sky.id[i]);
        if (sky.signal[i] >= 0) Serial.print(sky.signal[i]);
        else Serial.print("-");
      }
      Serial.println();
    }
  }
  delay(1);
}
