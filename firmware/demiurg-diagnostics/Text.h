#pragma once
constexpr uint16_t bg=0x0863, card=0x1127, accent=0x55BF, warn=0xFBAA;
const uint8_t *glyph(char c) {
  static const char keys[]=" 0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-.:/+_?";
  static const uint8_t font[][5]={
    {},{62,81,73,69,62},{0,66,127,64,0},{66,97,81,73,70},{33,65,69,75,49},
    {24,20,18,127,16},{39,69,69,69,57},{60,74,73,73,48},{1,113,9,5,3},
    {54,73,73,73,54},{6,73,73,41,30},
    {126,9,9,9,126},{127,73,73,73,54},{62,65,65,65,34},{127,65,65,34,28},
    {127,73,73,73,65},{127,9,9,9,1},{62,65,73,73,122},{127,8,8,8,127},
    {0,65,127,65,0},{32,64,65,63,1},{127,8,20,34,65},{127,64,64,64,64},
    {127,2,12,2,127},{127,4,8,16,127},{62,65,65,65,62},{127,9,9,9,6},
    {62,65,81,33,94},{127,9,25,41,70},{38,73,73,73,50},{1,1,127,1,1},
    {63,64,64,64,63},{31,32,64,32,31},{63,64,56,64,63},{99,20,8,20,99},
    {3,4,120,4,3},{97,81,73,69,67},{8,8,8,8,8},{0,96,96,0,0},
    {0,54,54,0,0},{32,16,8,4,2},{8,8,62,8,8},{64,64,64,64,64},{2,1,81,9,6}
  };
  static_assert(sizeof(font)/5==sizeof(keys)-1);
  if (c>='a' && c<='z') c-=32;
  const char *p=strchr(keys,c);
  return font[p && c ? p-keys : sizeof(keys)-2];
}

// Одна транзакция на строку, чтобы не очищать экран между обновлениями.
void label(int x,int y,int cells,String s,uint16_t fg=white,uint16_t fill=bg) {
  static uint8_t data[240*14*2];
  int w=cells*12;
  if (x<0 || x+w>240 || y<0 || y+14>320 || cells<1) return;
  int off=0;
  for (int i=0;i<cells;i++) {
    char c=off<int(s.length()) ? s[off++] : ' ';
    while (off<int(s.length()) && (s[off]&0xC0)==0x80) ++off;
    const auto *bits=glyph(c);
    for (int r=0;r<14;r++) for (int col=0;col<12;col++) {
      uint16_t ink=col<10 && (bits[col/2] & (1<<(r/2))) ? fg : fill;
      int k=(r*w+i*12+col)*2;
      data[k]=ink>>8;
      data[k+1]=ink;
    }
  }
  windowStart(x,y,w,14);
  SPI.writeBytes(data,w*28);
  digitalWrite(cs,HIGH);
  SPI.endTransaction();
}
