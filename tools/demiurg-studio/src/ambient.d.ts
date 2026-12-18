/// <reference types="vite/client" />

declare module 'gifenc' {
  export function GIFEncoder(): {
    writeFrame(
      index: Uint8Array,
      width: number,
      height: number,
      options?: { palette?: number[][]; delay?: number; repeat?: number }
    ): void;
    finish(): void;
    bytes(): Uint8Array;
  };
  export function quantize(rgba: Uint8ClampedArray, maxColors: number): number[][];
  export function applyPalette(rgba: Uint8ClampedArray, palette: number[][]): Uint8Array;
}

declare module 'gifuct-js' {
  export interface ParsedGifFrame {
    dims: { width: number; height: number; top: number; left: number };
    patch: Uint8ClampedArray;
    delay?: number;
    disposalType?: number;
  }
  export function parseGIF(buffer: ArrayBuffer): { lsd: { width: number; height: number } };
  export function decompressFrames(gif: unknown, buildImagePatches?: boolean): ParsedGifFrame[];
}
