#!/usr/bin/env python3
"""
Generate compact PROGMEM IEEE OUI lookup tables for Demiurg Marauder.

Downloads Wireshark's official IEEE manuf database, normalizes consumer/network/IoT
vendor names into concise readable labels (<=15 chars), and writes:
  add_repos/ESP32Marauder/esp32_marauder/DemiurgOuiData.h

Data layout (0 bytes RAM, O(log N) binary search in PROGMEM):
  - kDemiurgOuiStrings[]    : packed NUL-terminated vendor strings
  - kDemiurgOuiVendorOff[]  : uint16_t offset table indexed by uint8_t vendor_id (<= 255 vendors)
  - kDemiurgOuiTable[]      : sorted 4-byte aligned uint32_t entries = (oui24 << 8) | vendor_id
"""

from __future__ import annotations

import os
import re
import sys
import urllib.request
from pathlib import Path

MANUF_URL = "https://www.wireshark.org/download/automated/data/manuf"
REPO_ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = REPO_ROOT / "add_repos" / "ESP32Marauder" / "esp32_marauder" / "DemiurgOuiData.h"

# (regex on combined short+long name, canonical short display name <= 15 chars)
BRAND_RULES: list[tuple[str, str]] = [
    (r"\bapple\b", "Apple"),
    (r"\bsamsung\b", "Samsung"),
    (r"\broborock\b", "Roborock"),
    (r"\bxiaomi\b|\bbeijing xiaomi\b|\bzhimi\b", "Xiaomi"),
    (r"\bhuawei\b|\bhisilicon\b", "Huawei"),
    (r"\bhonor device\b", "Honor"),
    (r"\btp-?link\b|\btplink\b", "TP-Link"),
    (r"\bkeenetic\b|\bzyxel\b", "Keenetic/ZyXEL"),
    (r"\basustek\b|\basus\b", "ASUS"),
    (r"\bmikrotik\b|\brouterboard\b", "MikroTik"),
    (r"\bubiquiti\b", "Ubiquiti"),
    (r"\bcisco\b|\bmeraki\b", "Cisco"),
    (r"\bintel\b", "Intel"),
    (r"\brealtek\b", "Realtek"),
    (r"\bespressif\b", "Espressif"),
    (r"\braspberry pi\b", "Raspberry Pi"),
    (r"\bsony\b", "Sony"),
    (r"\blg electronics\b|\blg innotek\b|\blg display\b|\blge\b", "LG"),
    (r"\bphilips\b|\bsignify\b", "Philips"),
    (r"\bgoogle\b|\bnest labs\b", "Google"),
    (r"\bamazon\b|\bring llc\b|\beero\b", "Amazon"),
    (r"\bsonos\b", "Sonos"),
    (r"\bhewlett.?packard\b|\bhp inc\b|\bhpe\b|\baruba\b", "HP"),
    (r"\bcanon\b", "Canon"),
    (r"\bseiko epson\b|\bepson\b", "Epson"),
    (r"\bbrother industries\b|\bbrother\b", "Brother"),
    (r"\bhikvision\b|\bhangzhou hikvision\b|\bezviz\b", "Hikvision"),
    (r"\bdahua\b|\bzhejiang dahua\b|\bimou\b", "Dahua"),
    (r"\breolink\b", "Reolink"),
    (r"\baxis comm", "Axis"),
    (r"\blumi united\b|\baqara\b", "Aqara"),
    (r"\btuya\b|\bhangzhou tuya\b", "Tuya"),
    (r"\ballterco\b|\bshelly\b", "Shelly"),
    (r"\bnintendo\b", "Nintendo"),
    (r"\bvalve corp", "Valve"),
    (r"\bmicrosoft\b", "Microsoft"),
    (r"\bdell\b", "Dell"),
    (r"\blenovo\b|\bmotorola mobility\b", "Lenovo"),
    (r"\bmotorola\b", "Motorola"),
    (r"\bacer\b", "Acer"),
    (r"\bmicro-?star\b|\bmsi\b", "MSI"),
    (r"\bgiga-?byte\b|\bgigabyte\b", "Gigabyte"),
    (r"\basrock\b", "ASRock"),
    (r"\bsynology\b", "Synology"),
    (r"\bqnap\b", "QNAP"),
    (r"\bd-?link\b", "D-Link"),
    (r"\bnetgear\b", "Netgear"),
    (r"\bmercusys\b", "Mercusys"),
    (r"\btenda\b|\bshenzhen tenda\b", "Tenda"),
    (r"\boneplus\b", "OnePlus"),
    (r"\bnokia\b|\bhmd global\b", "Nokia"),
    (r"\brealme\b", "Realme"),
    (r"\boppo\b|\bguangdong oppo\b", "OPPO"),
    (r"\bvivo mobile\b|\bvivo comm", "Vivo"),
    (r"\bnothing tech", "Nothing"),
    (r"\bmediatek\b", "MediaTek"),
    (r"\bbroadcom\b", "Broadcom"),
    (r"\bqualcomm\b|\batheros\b", "Qualcomm"),
    (r"\bfoxconn\b|\bhon hai\b", "Foxconn"),
    (r"\bmurata\b", "Murata"),
    (r"\bazurewave\b", "AzureWave"),
    (r"\blite-?on\b|\bliteon\b", "LiteOn"),
    (r"\bbose\b", "Bose"),
    (r"\bharman\b|\bjbl\b", "Harman/JBL"),
    (r"\byandex\b", "Yandex"),
    (r"\bsber\b|\bsberdevices\b|\bsalute", "Sber"),
    (r"\beltex\b", "Eltex"),
    (r"\bsagemcom\b", "Sagemcom"),
    (r"\bsercomm\b", "Sercomm"),
    (r"\bzte\b", "ZTE"),
    (r"\bjuniper\b", "Juniper"),
    (r"\bruckus\b|\bcommscope\b", "Ruckus"),
    (r"\bfortinet\b", "Fortinet"),
    (r"\bsuper micro\b|\bsupermicro\b", "Supermicro"),
    (r"\bvmware\b", "VMware"),
    (r"\bproxmox\b", "Proxmox"),
    (r"\bqemu\b|\bxensource\b|\bvirtualbox\b|\boracle\b", "VirtualVM"),
    (r"\banker\b|\beufy\b", "Anker/Eufy"),
    (r"\bswitchbot\b|\bwoan tech", "SwitchBot"),
    (r"\bdreame\b", "Dreame"),
    (r"\bmidea\b", "Midea"),
    (r"\bhaier\b", "Haier"),
    (r"\bhisense\b", "Hisense"),
    (r"\btcl\b|\bshenzhen tcl\b", "TCL"),
    (r"\bgarmin\b", "Garmin"),
    (r"\bfitbit\b", "Fitbit"),
    (r"\bdji\b|\bsz dji\b", "DJI"),
    (r"\bgopro\b", "GoPro"),
    (r"\blogitech\b", "Logitech"),
    (r"\brazer\b", "Razer"),
    (r"\bcorsair\b", "Corsair"),
    (r"\broku\b", "Roku"),
    (r"\bnvidia\b", "NVIDIA"),
    (r"\bamd\b|\badvanced micro devices\b", "AMD"),
    (r"\bbambu lab\b", "Bambu Lab"),
    (r"\bprusa\b", "Prusa"),
    (r"\bnetatmo\b", "Netatmo"),
    (r"\byeelight\b|\bqingdao yeelink\b", "Yeelight"),
    (r"\bgovee\b", "Govee"),
    (r"\bnanoleaf\b", "Nanoleaf"),
    (r"\bmeross\b", "Meross"),
    (r"\bitead\b|\bsonoff\b", "Sonoff"),
    (r"\bikea\b", "IKEA"),
    (r"\bspace exploration\b|\bstarlink\b", "Starlink"),
    (r"\btesla\b", "Tesla"),
    (r"\blinksys\b|\bbelkin\b", "Linksys"),
    (r"\bbuffalo\b", "Buffalo"),
    (r"\bedimax\b", "Edimax"),
    (r"\btrendnet\b", "TRENDnet"),
    (r"\bcudy\b", "Cudy"),
    (r"\bgl technologies\b|\bgl\.?inet\b", "GL.iNet"),
    (r"\bruijie\b", "Ruijie"),
    (r"\bgrandstream\b", "Grandstream"),
    (r"\byealink\b", "Yealink"),
    (r"\bpolycom\b", "Polycom"),
    (r"\bxerox\b", "Xerox"),
    (r"\bkyocera\b", "Kyocera"),
    (r"\bricoh\b", "Ricoh"),
    (r"\blexmark\b", "Lexmark"),
    (r"\bkonica\b", "Konica"),
    (r"\bsharp\b", "Sharp"),
    (r"\bpanasonic\b", "Panasonic"),
    (r"\btoshiba\b", "Toshiba"),
    (r"\bfujitsu\b", "Fujitsu"),
    (r"\bhtc\b", "HTC"),
    (r"\bzebra\b", "Zebra"),
    (r"\bhoneywell\b", "Honeywell"),
    (r"\bbosch\b", "Bosch"),
    (r"\bsiemens\b", "Siemens"),
    (r"\bschneider electric\b", "Schneider"),
    (r"\bmoxa\b", "Moxa"),
    (r"\bnordic semiconductor\b", "Nordic Semi"),
    (r"\btexas instruments\b", "TI"),
    (r"\bmicrochip\b", "Microchip"),
    (r"\bstmicroelectronics\b", "STMicro"),
    (r"\bnxp\b", "NXP"),
    (r"\bsilicon laboratories\b", "Silicon Labs"),
    (r"\bquectel\b", "Quectel"),
    (r"\bsimcom\b", "SIMCom"),
    (r"\bu-?blox\b", "u-blox"),
    (r"\buniversal global scientific\b|\busi\b", "USI"),
    (r"\bwistron\b", "Wistron"),
    (r"\bcompal\b", "Compal"),
    (r"\bquanta\b", "Quanta"),
    (r"\bpegatron\b", "Pegatron"),
    (r"\binventec\b", "Inventec"),
    (r"\bcloud network tech\b", "CloudNet"),
    (r"\balfa\b", "ALFA"),
    (r"\bflipper devices\b", "Flipper"),
    (r"\bshenzhen bilian\b|\bbilian\b", "Bilian WiFi"),
    (r"\btechnicolor\b|\barris\b|\bhumax\b", "Technicolor"),
    (r"\bfiberhome\b", "FiberHome"),
    (r"\bh3c\b|\bnew h3c\b", "H3C"),
    (r"\bextreme networks\b", "ExtremeNet"),
    (r"\bavm\b", "AVM FRITZ!"),
    (r"\bdevolo\b", "devolo"),
    (r"\bnetis\b", "Netis"),
    (r"\btotolink\b|\bzioncom\b", "TOTOLINK"),
    (r"\bwestern digital\b|\bwd\b", "WD"),
    (r"\bseagate\b", "Seagate"),
    (r"\bterramaster\b", "TerraMaster"),
    (r"\basustor\b", "ASUSTOR"),
    (r"\bwyze\b", "Wyze"),
    (r"\bblink\b", "Blink"),
    (r"\barlo\b", "Arlo"),
    (r"\bmarantz\b|\bdenon\b", "Denon/Marantz"),
    (r"\byamaha\b", "Yamaha"),
    (r"\bmarshall\b|\bzound\b", "Marshall"),
    (r"\bsennheiser\b", "Sennheiser"),
    (r"\bnikon\b", "Nikon"),
    (r"\bblackmagic\b", "Blackmagic"),
    (r"\bmeta platforms\b|\boculus\b|\bfacebook\b", "Meta"),
    (r"\bmeizu\b", "Meizu"),
    (r"\btecno\b|\binfinix\b|\btranssion\b", "Transsion"),
    (r"\bblackview\b|\bdoogee\b|\bulefone\b", "RuggedPhone"),
    (r"\bhome assistant\b|\bnabu casa\b", "HomeAssistant"),
]

COMPILED_RULES = [(re.compile(pat, re.IGNORECASE), label) for pat, label in BRAND_RULES]


def match_brand(short_name: str, long_name: str) -> str | None:
    hay = f"{short_name} {long_name}"
    for rx, label in COMPILED_RULES:
        if rx.search(hay):
            return label
    return None


def main() -> int:
    print(f"Fetching {MANUF_URL} ...")
    req = urllib.request.Request(MANUF_URL, headers={"User-Agent": "DemiurgOuiGen/1.0"})
    with urllib.request.urlopen(req, timeout=25) as resp:
        text = resp.read().decode("utf-8", errors="replace")

    # Parse 24-bit OUIs only (AA:BB:CC without /28 or /36)
    entries: dict[int, str] = {}
    total_24 = 0
    for line in text.splitlines():
        if not line or line.startswith("#"):
            continue
        parts = line.split("\t")
        if len(parts) < 2:
            continue
        mac_str = parts[0].strip()
        if "/" in mac_str or len(mac_str) != 8:
            continue
        octs = mac_str.split(":")
        if len(octs) != 3:
            continue
        try:
            b0, b1, b2 = int(octs[0], 16), int(octs[1], 16), int(octs[2], 16)
        except ValueError:
            continue
        total_24 += 1
        short_name = parts[1].strip()
        long_name = parts[2].strip() if len(parts) >= 3 else ""
        brand = match_brand(short_name, long_name)
        if brand:
            oui24 = (b0 << 16) | (b1 << 8) | b2
            entries[oui24] = brand

    sorted_ouis = sorted(entries.items(), key=lambda kv: kv[0])

    # Build packed string pool & compact uint8_t vendor_id -> uint16_t string offset table
    str_pool = bytearray()
    vendor_ids: dict[str, int] = {}
    vendor_offs: list[int] = []
    for _, vendor in sorted_ouis:
        if vendor not in vendor_ids:
            vendor_ids[vendor] = len(vendor_offs)
            vendor_offs.append(len(str_pool))
            str_pool.extend(vendor.encode("ascii", errors="ignore")[:15])
            str_pool.append(0)

    if len(vendor_offs) > 255:
        raise RuntimeError(f"Too many unique vendors for uint8_t id: {len(vendor_offs)}")
    if len(str_pool) > 65535:
        raise RuntimeError(f"String pool too large: {len(str_pool)}")

    flash_bytes = len(sorted_ouis) * 4 + len(vendor_offs) * 2 + len(str_pool)
    print(f"Total 24-bit IEEE OUIs scanned: {total_24}")
    print(f"Matched consumer/network/IoT OUIs: {len(sorted_ouis)}")
    print(f"Unique normalized vendors: {len(vendor_offs)}")
    print(f"PROGMEM footprint: {flash_bytes:,} bytes "
          f"(table={len(sorted_ouis) * 4:,}B + offs={len(vendor_offs) * 2:,}B + strings={len(str_pool):,}B)")

    lines: list[str] = []
    lines.append("#pragma once")
    lines.append("// Auto-generated by tools/scripts/gen_oui_table.py from IEEE / Wireshark manuf")
    lines.append(f"// Entries: {len(sorted_ouis)} | Vendors: {len(vendor_offs)} | "
                 f"Flash: {flash_bytes} bytes | RAM: 0 bytes")
    lines.append("")
    lines.append("#include <stdint.h>")
    lines.append("#include <pgmspace.h>")
    lines.append("")
    lines.append(f"static const uint16_t kDemiurgOuiCount = {len(sorted_ouis)};")
    lines.append(f"static const uint8_t kDemiurgOuiVendorCount = {len(vendor_offs)};")
    lines.append("")

    # Emit string pool as byte array
    lines.append("static const char kDemiurgOuiStrings[] PROGMEM = {")
    for i in range(0, len(str_pool), 20):
        chunk = str_pool[i:i + 20]
        vals = ", ".join(f"0x{b:02X}" for b in chunk)
        lines.append(f"  {vals},")
    lines.append("};")
    lines.append("")

    # Emit vendor_id -> string offset table
    lines.append("static const uint16_t kDemiurgOuiVendorOff[] PROGMEM = {")
    for i in range(0, len(vendor_offs), 16):
        chunk = vendor_offs[i:i + 16]
        vals = ", ".join(str(x) for x in chunk)
        lines.append(f"  {vals},")
    lines.append("};")
    lines.append("")

    # Emit sorted 4-byte aligned OUI table: (oui24 << 8) | vendor_id
    lines.append("static const uint32_t kDemiurgOuiTable[] PROGMEM = {")
    packed = [(oui24 << 8) | vendor_ids[vendor] for oui24, vendor in sorted_ouis]
    for i in range(0, len(packed), 8):
        chunk = packed[i:i + 8]
        vals = ", ".join(f"0x{v:08X}U" for v in chunk)
        lines.append(f"  {vals},")
    lines.append("};")
    lines.append("")

    OUT_PATH.write_text("\n".join(lines), encoding="utf-8")
    print(f"Wrote {OUT_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
