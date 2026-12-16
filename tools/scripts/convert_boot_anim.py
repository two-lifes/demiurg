"""Convert a Revenge Animation Studio export (folder or .rvganim zip) into a
PROGMEM RLE-compressed C++ header for ESP32-C5 / TFT_eSPI (DemiurgBootAnim.h).
"""

from __future__ import annotations

import argparse
import json
import zipfile
import zlib
from pathlib import Path


def rgb888_to_rgb565(r: int, g: int, b: int) -> int:
    return ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3)


def rle_encode(data: bytes) -> bytes:
    """PackBits-style RLE:
      - byte h in 0..127   -> copy next (h + 1) literal bytes
      - byte h in 128..255 -> repeat next single byte (h - 128 + 2) times (2..129)
    """
    out = bytearray()
    i = 0
    n = len(data)
    while i < n:
        run = 1
        while i + run < n and data[i + run] == data[i] and run < 129:
            run += 1
        if run >= 3:
            out.append(128 + run - 2)
            out.append(data[i])
            i += run
        else:
            start = i
            lit = 0
            while i < n and lit < 128:
                if i + 2 < n and data[i] == data[i + 1] == data[i + 2]:
                    break
                i += 1
                lit += 1
            out.append(lit - 1)
            out.extend(data[start : start + lit])
    return bytes(out)


def rle_decode(enc: bytes, expected_len: int) -> bytes:
    out = bytearray()
    i = 0
    n = len(enc)
    while i < n:
        h = enc[i]
        i += 1
        if h < 128:
            count = h + 1
            out.extend(enc[i : i + count])
            i += count
        else:
            count = (h - 128) + 2
            out.extend(bytes([enc[i]]) * count)
            i += 1
    if len(out) != expected_len:
        raise ValueError(f"RLE decode length mismatch: got {len(out)}, expected {expected_len}")
    return bytes(out)


def load_source(src: Path) -> tuple[dict, bytes, bytes]:
    if src.is_dir():
        manifest = json.loads((src / "manifest.json").read_text(encoding="utf-8"))
        palette = (src / "palette.rgb").read_bytes()
        atlas = zlib.decompress((src / "atlas.zlib").read_bytes())
        return manifest, palette, atlas
    with zipfile.ZipFile(src, "r") as z:
        manifest = json.loads(z.read("manifest.json").decode("utf-8"))
        palette = z.read("palette.rgb")
        atlas = zlib.decompress(z.read("atlas.zlib"))
        return manifest, palette, atlas


def main() -> None:
    parser = argparse.ArgumentParser(description="Convert Revenge animation to DemiurgBootAnim.h")
    parser.add_argument("source", help="Path to animation folder or .rvganim/.zip")
    parser.add_argument("output", help="Output C++ header path")
    args = parser.parse_args()

    src = Path(args.source)
    out_path = Path(args.output)
    manifest, pal_rgb, raw = load_source(src)

    w = int(manifest["width"])
    h = int(manifest["height"])
    t_count = int(manifest["frame_count"])
    fps = int(manifest["fps"])
    n_colors = len(pal_rgb) // 3

    if len(raw) != w * h * t_count:
        raise ValueError(f"Unexpected atlas size {len(raw)} vs {w}x{h}x{t_count}")

    pal565 = [
        rgb888_to_rgb565(pal_rgb[3 * i], pal_rgb[3 * i + 1], pal_rgb[3 * i + 2])
        for i in range(n_colors)
    ]

    # Identify pure black index for tight bounding box
    black_indices = {i for i, c in enumerate(pal565) if c == 0}

    # Reconstruct [T][H*W] frames from YXT layout: offset = (y*W + x)*T + t
    frames = [raw[t::t_count] for t in range(t_count)]

    # Merge consecutive identical frames into (frame_bytes, hold_frames)
    seq: list[tuple[bytes, int]] = []
    for f in frames:
        if seq and seq[-1][0] == f:
            seq[-1] = (seq[-1][0], seq[-1][1] + 1)
        else:
            seq.append((f, 1))

    # Deduplicate non-consecutive identical frames too
    unique_frames: list[bytes] = []
    frame_map: dict[bytes, int] = {}
    timeline: list[tuple[int, int]] = []  # (unique_idx, hold_frames)
    for f, hold in seq:
        if f not in frame_map:
            frame_map[f] = len(unique_frames)
            unique_frames.append(f)
        timeline.append((frame_map[f], hold))

    # Global non-black bounding box across all unique frames
    min_x, max_x, min_y, max_y = w, -1, h, -1
    for f in unique_frames:
        for y in range(h):
            row_start = y * w
            for x in range(w):
                if f[row_start + x] not in black_indices:
                    if x < min_x:
                        min_x = x
                    if x > max_x:
                        max_x = x
                    if y < min_y:
                        min_y = y
                    if y > max_y:
                        max_y = y

    if max_x < min_x:
        min_x, max_x, min_y, max_y = 0, w - 1, 0, h - 1

    bw = max_x - min_x + 1
    bh = max_y - min_y + 1

    blob = bytearray()
    offsets: list[int] = []
    lengths: list[int] = []
    for f in unique_frames:
        crop = bytearray()
        for y in range(min_y, max_y + 1):
            crop.extend(f[y * w + min_x : y * w + max_x + 1])
        enc = rle_encode(bytes(crop))
        # Verify lossless round-trip
        dec = rle_decode(enc, bw * bh)
        assert dec == bytes(crop)
        offsets.append(len(blob))
        lengths.append(len(enc))
        blob.extend(enc)

    lines: list[str] = []
    lines.append("#pragma once")
    lines.append("// Auto-generated by tools/scripts/convert_boot_anim.py")
    lines.append(f"// Source: {manifest.get('id', src.name)} ({w}x{h}, {t_count} frames @ {fps} fps)")
    lines.append("#include <stdint.h>")
    lines.append("#include <pgmspace.h>")
    lines.append("")
    lines.append("namespace demiurg_anim {")
    lines.append(f"constexpr int16_t kBoxX = {min_x};")
    lines.append(f"constexpr int16_t kBoxY = {min_y};")
    lines.append(f"constexpr int16_t kBoxW = {bw};")
    lines.append(f"constexpr int16_t kBoxH = {bh};")
    lines.append(f"constexpr uint16_t kFps = {fps};")
    lines.append(f"constexpr uint16_t kPaletteCount = {n_colors};")
    lines.append(f"constexpr uint16_t kUniqueFrames = {len(unique_frames)};")
    lines.append(f"constexpr uint16_t kTimelineLen = {len(timeline)};")
    lines.append("")

    # Palette RGB565
    lines.append(f"static const uint16_t kPalette[{n_colors}] PROGMEM = {{")
    for i in range(0, n_colors, 12):
        chunk = ", ".join(f"0x{c:04X}" for c in pal565[i : i + 12])
        lines.append(f"  {chunk},")
    lines.append("};")
    lines.append("")

    # Frame offsets & lengths
    lines.append(f"static const uint32_t kFrameOffset[{len(unique_frames)}] PROGMEM = {{")
    lines.append("  " + ", ".join(str(x) for x in offsets))
    lines.append("};")
    lines.append(f"static const uint16_t kFrameLength[{len(unique_frames)}] PROGMEM = {{")
    lines.append("  " + ", ".join(str(x) for x in lengths))
    lines.append("};")
    lines.append("")

    # Timeline entries: {unique_idx, hold_frames}
    lines.append("struct Step { uint8_t frame; uint8_t hold; };")
    lines.append(f"static const Step kTimeline[{len(timeline)}] PROGMEM = {{")
    step_strs = [f"{{{fi}, {hold}}}" for fi, hold in timeline]
    for i in range(0, len(step_strs), 8):
        lines.append("  " + ", ".join(step_strs[i : i + 8]) + ",")
    lines.append("};")
    lines.append("")

    # RLE Blob
    lines.append(f"static const uint8_t kRleBlob[{len(blob)}] PROGMEM = {{")
    for i in range(0, len(blob), 16):
        chunk = ", ".join(f"0x{b:02X}" for b in blob[i : i + 16])
        lines.append(f"  {chunk},")
    lines.append("};")
    lines.append("} // namespace demiurg_anim")
    lines.append("")

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text("\n".join(lines), encoding="utf-8")

    print(f"Generated {out_path}")
    print(f"  Source frames : {t_count} @ {fps} fps ({t_count/fps:.2f} s)")
    print(f"  Unique frames : {len(unique_frames)} (timeline steps: {len(timeline)})")
    print(f"  Bounding box  : x={min_x}, y={min_y}, {bw}x{bh} (full {w}x{h})")
    print(f"  Palette RGB565: {n_colors * 2} bytes ({n_colors} colors)")
    print(f"  RLE blob size : {len(blob)} bytes ({len(blob)/1024:.1f} KB) [lossless verified]")


if __name__ == "__main__":
    main()
