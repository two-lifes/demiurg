# Demiurg ASCII Studio (`localhost:5178`)

Локальное веб-приложение (React + TypeScript + Vite) для создания, предпросмотра и экспорта анимаций под TFT-дисплей **Demiurg** (240×320, RGB565).

## Возможности

- Загрузка изображений, GIF и видео с обрезкой, масштабированием и настройкой FPS.
- Рендеринг в ASCII / пиксельном стиле с живым предпросмотром и пресетами.
- Экспорт в формат `.rvganim` и C++ header с RLE565-сжатием для встраивания в прошивку ESP32.

## Быстрый запуск

### Ubuntu / Linux
```bash
./tools/demiurg-studio/launch.sh
```
*(Требуются `nodejs` и `npm`. Скрипт сам установит зависимости, соберёт бандл при необходимости, запустит сервер на `http://127.0.0.1:5178` и откроет браузер.)*

### Windows
Двойной щелчок по [DemiurgStudio.bat](DemiurgStudio.bat) — установит зависимости (при первом запуске), соберёт бандл, поднимет сервер на `http://127.0.0.1:5178` и откроет окно приложения.

## Команды для разработки

### Ubuntu / Linux
```bash
cd tools/demiurg-studio
npm ci
npm run dev      # dev-сервер на порту 5178
npm run build    # проверка типов TypeScript и сборка в dist/
npm test         # запуск unit-тестов (Vitest)
```

### Windows (PowerShell)
```powershell
cd tools\demiurg-studio
npm ci
npm run dev      # dev-сервер на порту 5178
npm run build    # проверка типов TypeScript и сборка в dist/
npm test         # запуск unit-тестов (Vitest)
```
