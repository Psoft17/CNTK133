#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
img_meta.py — Xem, kiểm tra và sửa TOÀN BỘ metadata của một bức ảnh.

  • Đọc + ghi : JPEG, PNG, WEBP — ghi thẳng vào cấu trúc file, KHÔNG nén lại ảnh
                → điểm ảnh giữ nguyên 100%, không giảm chất lượng.
  • Chỉ đọc   : TIFF, HEIC (nếu cài pillow-heif), GIF, BMP… (mọi định dạng Pillow mở được)
  • Dữ liệu   : EXIF (IFD0, Exif, GPS, Interop, IFD1 + thumbnail), XMP, IPTC, ICC profile,
                JPEG comment, PNG text chunk, cấu trúc segment/chunk, hash, dữ liệu ẩn sau EOI/IEND,
                dấu hiệu chỉnh sửa / ảnh AI / C2PA.

Yêu cầu: Python 3.8+ và Pillow   (pip install pillow)

Ví dụ:
  python img_meta.py                                   # menu tương tác
  python img_meta.py view anh.jpg                      # xem toàn bộ metadata
  python img_meta.py check anh.jpg                     # kiểm tra quyền riêng tư / dấu hiệu chỉnh sửa
  python img_meta.py set anh.jpg Artist="Phi" Copyright="(c) 2026" XPTitle="Ảnh đẹp"
  python img_meta.py delete anh.jpg Make Model BodySerialNumber
  python img_meta.py gps anh.jpg 21.0285,105.8542 --alt 15
  python img_meta.py gps anh.jpg --remove
  python img_meta.py date anh.jpg "27/11/2026 14:30"
  python img_meta.py date anh.jpg --shift +7h
  python img_meta.py strip "D:/Anh/*.jpg" --inplace
  python img_meta.py export anh.jpg meta.json  → sửa file JSON →  python img_meta.py apply anh.jpg meta.json
"""
from __future__ import annotations

import argparse
import difflib
import glob
import hashlib
import io
import json
import os
import re
import shutil
import struct
import sys
import zlib
from datetime import datetime, timedelta
from fractions import Fraction
from pathlib import Path

try:
    from PIL import Image, ExifTags, TiffTags
except ImportError:  # pragma: no cover
    print("Thiếu thư viện Pillow. Cài đặt bằng lệnh:  pip install pillow")
    sys.exit(1)

try:  # đọc HEIC/HEIF nếu có
    import pillow_heif  # type: ignore
    pillow_heif.register_heif_opener()
except Exception:
    pass

VERSION = "1.0.0"

# ════════════════════════════════════════════════════════════════════
#  Console: UTF-8 + màu ANSI
# ════════════════════════════════════════════════════════════════════
for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

if os.name == "nt":
    try:
        import ctypes
        _k = ctypes.windll.kernel32
        _h = _k.GetStdHandle(-11)
        _m = ctypes.c_uint32()
        if _k.GetConsoleMode(_h, ctypes.byref(_m)):
            _k.SetConsoleMode(_h, _m.value | 0x0004)
    except Exception:
        pass

USE_COLOR = sys.stdout.isatty() and not os.environ.get("NO_COLOR")
BOLD, DIM, RED, GRN, YEL, BLU, MAG, CYN = "1", "2", "91", "92", "93", "94", "95", "96"


def col(text, *codes):
    if not USE_COLOR or not codes:
        return str(text)
    return f"\033[{';'.join(codes)}m{text}\033[0m"


class ToolError(Exception):
    """Lỗi hiển thị thân thiện cho người dùng."""


# ════════════════════════════════════════════════════════════════════
#  Bảng tag EXIF
# ════════════════════════════════════════════════════════════════════
IFD_EXIF, IFD_GPS, IFD_INTEROP = 0x8769, 0x8825, 0xA005
GROUPS = ("IFD0", "Exif", "GPS", "Interop", "IFD1")
GROUP_PILLOW_ID = {"IFD0": None, "IFD1": None, "Exif": IFD_EXIF, "GPS": IFD_GPS, "Interop": IFD_INTEROP}
GROUP_ALIAS = {"ifd0": "IFD0", "0th": "IFD0", "image": "IFD0", "main": "IFD0",
               "exif": "Exif", "gps": "GPS", "interop": "Interop", "ifd1": "IFD1", "thumb": "IFD1"}
GROUP_LABEL = {
    "IFD0": "EXIF · IFD0 (thông tin ảnh chính)",
    "Exif": "EXIF · Thông số chụp",
    "GPS": "EXIF · GPS (vị trí)",
    "Interop": "EXIF · Interop",
    "IFD1": "EXIF · IFD1 (thumbnail)",
}

TYPE_SIZE = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4}
TYPE_NAME = {1: "BYTE", 2: "ASCII", 3: "SHORT", 4: "LONG", 5: "RATIONAL", 6: "SBYTE", 7: "UNDEFINED",
             8: "SSHORT", 9: "SLONG", 10: "SRATIONAL", 11: "FLOAT", 12: "DOUBLE", 13: "IFD"}
_INT_FMT = {3: "H", 8: "h", 4: "L", 9: "l", 11: "f", 12: "d"}

XP_TAGS = {0x9C9B: "XPTitle", 0x9C9C: "XPComment", 0x9C9D: "XPAuthor", 0x9C9E: "XPKeywords", 0x9C9F: "XPSubject"}
TAG_USERCOMMENT = 0x9286
VERSION_TAGS = {("Exif", 0x9000), ("Exif", 0xA000), ("Interop", 0x0002)}
INTEROP_NAMES = {0x0001: "InteropIndex", 0x0002: "InteropVersion", 0x1000: "RelatedImageFileFormat",
                 0x1001: "RelatedImageWidth", 0x1002: "RelatedImageLength"}

A, B, S, L, R, SR, U = 2, 1, 3, 4, 5, 10, 7
KNOWN_TYPES = {
    "IFD0": {0x0100: L, 0x0101: L, 0x0103: S, 0x010E: A, 0x010F: A, 0x0110: A, 0x0112: S, 0x011A: R,
             0x011B: R, 0x0128: S, 0x0131: A, 0x0132: A, 0x013B: A, 0x013C: A, 0x013E: R, 0x013F: R,
             0x0213: S, 0x8298: A, 0x4746: S, 0x4749: S,
             0x9C9B: B, 0x9C9C: B, 0x9C9D: B, 0x9C9E: B, 0x9C9F: B},
    "Exif": {0x829A: R, 0x829D: R, 0x8822: S, 0x8827: S, 0x8830: S, 0x9000: U, 0x9003: A, 0x9004: A,
             0x9010: A, 0x9011: A, 0x9012: A, 0x9101: U, 0x9102: R, 0x9201: SR, 0x9202: R, 0x9203: SR,
             0x9204: SR, 0x9205: R, 0x9206: R, 0x9207: S, 0x9208: S, 0x9209: S, 0x920A: R, 0x927C: U,
             0x9286: U, 0x9290: A, 0x9291: A, 0x9292: A, 0xA000: U, 0xA001: S, 0xA002: L, 0xA003: L,
             0xA20E: R, 0xA20F: R, 0xA210: S, 0xA217: S, 0xA300: U, 0xA301: U, 0xA401: S, 0xA402: S,
             0xA403: S, 0xA404: R, 0xA405: S, 0xA406: S, 0xA407: S, 0xA408: S, 0xA409: S, 0xA40A: S,
             0xA40C: S, 0xA420: A, 0xA430: A, 0xA431: A, 0xA432: R, 0xA433: A, 0xA434: A, 0xA435: A,
             0xA460: S},
    "GPS": {0: B, 1: A, 2: R, 3: A, 4: R, 5: B, 6: R, 7: R, 8: A, 9: A, 10: A, 11: R, 12: A, 13: R,
            14: A, 15: R, 16: A, 17: R, 18: A, 19: A, 20: R, 21: A, 22: R, 23: A, 24: R, 25: A, 26: R,
            27: U, 28: U, 29: A, 30: S, 31: R},
    "Interop": {0x0001: A, 0x0002: U},
}
KNOWN_TYPES["IFD1"] = KNOWN_TYPES["IFD0"]

ALIASES = {  # tên thân thiện → tên tag chuẩn
    "title": "xptitle", "tieude": "xptitle", "author": "artist", "tacgia": "artist",
    "keywords": "xpkeywords", "tukhoa": "xpkeywords", "subject": "xpsubject", "description": "imagedescription",
    "mota": "imagedescription", "camera": "model", "hang": "make", "lens": "lensmodel", "banquyen": "copyright",
    "iso": "isospeedratings", "serial": "bodyserialnumber",
}

ENUMS = {
    "Orientation": {1: "Bình thường", 2: "Lật ngang", 3: "Xoay 180°", 4: "Lật dọc", 5: "Lật ngang + xoay 270°",
                    6: "Xoay 90° CW", 7: "Lật ngang + xoay 90°", 8: "Xoay 270° CW"},
    "ResolutionUnit": {1: "Không đơn vị", 2: "inch", 3: "cm"},
    "FocalPlaneResolutionUnit": {1: "Không đơn vị", 2: "inch", 3: "cm"},
    "YCbCrPositioning": {1: "Centered", 2: "Co-sited"},
    "Compression": {1: "Không nén", 6: "JPEG"},
    "ExposureProgram": {0: "Không xác định", 1: "Thủ công", 2: "Tự động", 3: "Ưu tiên khẩu độ",
                        4: "Ưu tiên tốc độ", 5: "Creative", 6: "Action", 7: "Chân dung", 8: "Phong cảnh"},
    "MeteringMode": {0: "Không rõ", 1: "Trung bình", 2: "Trung tâm", 3: "Điểm", 4: "Đa điểm",
                     5: "Ma trận", 6: "Một phần", 255: "Khác"},
    "LightSource": {0: "Không rõ", 1: "Ánh sáng ngày", 2: "Huỳnh quang", 3: "Đèn sợi đốt", 4: "Flash",
                    9: "Trời đẹp", 10: "Trời mây", 11: "Bóng râm", 255: "Khác"},
    "ColorSpace": {1: "sRGB", 2: "Adobe RGB", 65535: "Uncalibrated"},
    "ExposureMode": {0: "Tự động", 1: "Thủ công", 2: "Bracket tự động"},
    "WhiteBalance": {0: "Tự động", 1: "Thủ công"},
    "SceneCaptureType": {0: "Tiêu chuẩn", 1: "Phong cảnh", 2: "Chân dung", 3: "Ban đêm"},
    "Contrast": {0: "Bình thường", 1: "Thấp", 2: "Cao"},
    "Saturation": {0: "Bình thường", 1: "Thấp", 2: "Cao"},
    "Sharpness": {0: "Bình thường", 1: "Mềm", 2: "Cứng"},
    "CustomRendered": {0: "Bình thường", 1: "Tuỳ chỉnh", 2: "HDR", 3: "HDR", 4: "Panorama", 6: "Chân dung"},
    "SensingMethod": {1: "Không xác định", 2: "Cảm biến 1 chip", 3: "2 chip", 4: "3 chip", 7: "Trilinear"},
    "GPSAltitudeRef": {0: "Trên mực nước biển", 1: "Dưới mực nước biển"},
}

EDIT_SOFTWARE = ["photoshop", "lightroom", "gimp", "snapseed", "picsart", "canva", "meitu", "facetune",
                 "pixelmator", "affinity", "capture one", "darktable", "paint.net", "vsco", "remini", "faceapp",
                 "luminar", "photoscape", "fotor", "pixlr", "beautyplus", "b612", "airbrush", "lightx", "polarr"]
AI_HINTS = ["midjourney", "dall-e", "dall·e", "stable diffusion", "stablediffusion", "firefly", "novelai",
            "comfyui", "automatic1111", "imagen", "openai", "chatgpt", "flux.1", "leonardo.ai", "ideogram",
            "trainedalgorithmicmedia", "compositewithtrainedalgorithmicmedia", "gemini"]


def tag_name(group, tid):
    if group == "GPS":
        return ExifTags.GPSTAGS.get(tid, f"GPS_0x{tid:04X}")
    if group == "Interop":
        return INTEROP_NAMES.get(tid, f"Tag_0x{tid:04X}")
    if tid in XP_TAGS:
        return XP_TAGS[tid]
    return ExifTags.TAGS.get(tid, f"Tag_0x{tid:04X}")


def _build_name_map():
    m = {}
    for tid, name in ExifTags.TAGS.items():
        m.setdefault(name.lower(), (None, tid))
    for tid, name in XP_TAGS.items():
        m[name.lower()] = ("IFD0", tid)
    for tid, name in INTEROP_NAMES.items():
        m[name.lower()] = ("Interop", tid)
    for tid, name in ExifTags.GPSTAGS.items():
        m[name.lower()] = ("GPS", tid)
    return m


NAME_MAP = _build_name_map()


def default_group(tid):
    if tid in KNOWN_TYPES["IFD0"] or tid < 0x8000:
        return "IFD0"
    return "Exif"


def resolve_tag(spec, exif=None):
    """'Artist' | 'gps:GPSLatitude' | 'exif:0x9003' | '0x010F' | 'Tag_0xABCD' → (group, tag_id)."""
    s = spec.strip()
    grp = None
    if ":" in s:
        g, s = s.split(":", 1)
        grp = GROUP_ALIAS.get(g.strip().lower())
        if not grp:
            raise ToolError(f"Nhóm '{g}' không hợp lệ. Dùng: IFD0, Exif, GPS, Interop, IFD1")
        s = s.strip()
    mhex = re.fullmatch(r"(?:Tag_|GPS_)?(0x[0-9a-fA-F]+|\d+)", s)
    if mhex:
        tid = int(mhex.group(1), 0)
    else:
        key = s.lower()
        if key not in NAME_MAP:
            key = ALIASES.get(key, key)
        if key not in NAME_MAP:
            sug = difflib.get_close_matches(s.lower(), NAME_MAP.keys(), n=4, cutoff=0.6)
            names = [tag_name(*(NAME_MAP[k][0] or default_group(NAME_MAP[k][1]), NAME_MAP[k][1])) for k in sug]
            hint = f" Có phải: {', '.join(names)}?" if names else " Xem danh sách bằng lệnh: tags"
            raise ToolError(f"Không biết tag '{s}'.{hint}")
        g2, tid = NAME_MAP[key]
        grp = grp or g2
    if grp is None:
        if exif is not None:
            for g in ("IFD0", "Exif"):
                if tid in exif.ifd[g]:
                    return g, tid
        grp = default_group(tid)
    return grp, tid


# ════════════════════════════════════════════════════════════════════
#  Bộ đọc / ghi EXIF (cấu trúc TIFF) — giữ nguyên kiểu dữ liệu & thumbnail
# ════════════════════════════════════════════════════════════════════
class Rat:
    """Số hữu tỉ EXIF (RATIONAL / SRATIONAL)."""
    __slots__ = ("n", "d")

    def __init__(self, n, d=1):
        self.n, self.d = int(n), int(d)

    def __float__(self):
        return self.n / self.d if self.d else float("nan")

    def __str__(self):
        return f"{self.n}/{self.d}"

    __repr__ = __str__

    @staticmethod
    def parse(s):
        if isinstance(s, Rat):
            return s
        s = str(s).strip()
        if "/" in s:
            a, b = s.split("/", 1)
            return Rat(int(a.strip()), int(b.strip()))
        f = Fraction(s).limit_denominator(1_000_000)
        return Rat(f.numerator, f.denominator)


class Entry:
    __slots__ = ("type", "count", "raw")

    def __init__(self, t, count, raw):
        self.type, self.count, self.raw = t, count, bytes(raw)


def decode_entry(e, E):
    t, c, d = e.type, e.count, e.raw
    if t == 2:
        return d.split(b"\x00", 1)[0].decode("utf-8", "replace")
    if t in (1, 7):
        return d
    try:
        if t == 6:
            vals = struct.unpack(f"{c}b", d)
        elif t in _INT_FMT:
            vals = struct.unpack(E + _INT_FMT[t] * c, d)
        elif t in (5, 10):
            nums = struct.unpack(E + ("L" if t == 5 else "l") * (2 * c), d)
            vals = [Rat(nums[i], nums[i + 1]) for i in range(0, 2 * c, 2)]
        else:
            return d
    except struct.error:
        return d
    vals = tuple(vals)
    return vals[0] if len(vals) == 1 else vals


def make_entry(t, v, E):
    """Mã hoá giá trị Python → Entry với kiểu t."""
    try:
        if t == 2:
            b = (v if isinstance(v, str) else str(v)).encode("utf-8") + b"\x00"
            return Entry(2, len(b), b)
        if t in (1, 6, 7):
            if isinstance(v, (bytes, bytearray)):
                b = bytes(v)
            elif isinstance(v, int):
                b = struct.pack("b" if t == 6 else "B", v)
            else:
                b = struct.pack(f"{len(v)}{'b' if t == 6 else 'B'}", *[int(x) for x in v])
            return Entry(t, len(b), b)
        vals = list(v) if isinstance(v, (tuple, list)) else [v]
        if t in (3, 8, 4, 9):
            ints = [int(x) for x in vals]
            if t == 3 and any(x > 0xFFFF for x in ints):
                t = 4
            b = struct.pack(E + _INT_FMT[t] * len(ints), *ints)
        elif t in (5, 10):
            flat = []
            for x in vals:
                r = Rat.parse(x)
                flat += [r.n, r.d]
            b = struct.pack(E + ("L" if t == 5 else "l") * len(flat), *flat)
        elif t in (11, 12):
            b = struct.pack(E + _INT_FMT[t] * len(vals), *[float(x) for x in vals])
        else:
            raise ToolError(f"Không hỗ trợ ghi kiểu {t}")
        return Entry(t, len(vals), b)
    except struct.error as ex:
        raise ToolError(f"Giá trị không hợp lệ cho kiểu {TYPE_NAME.get(t, t)}: {ex}")


class ExifData:
    def __init__(self, endian="<"):
        self.endian = endian
        self.ifd = {g: {} for g in GROUPS}
        self.thumbnail = None
        self.warnings = []

    # ---------- đọc ----------
    @classmethod
    def parse(cls, raw, read_ifd1=True):
        if raw is None:
            return cls()
        if raw.startswith(b"Exif\x00\x00"):
            raw = raw[6:]
        if raw[:4] == b"II*\x00":
            E = "<"
        elif raw[:4] == b"MM\x00*":
            E = ">"
        else:
            ed = cls()
            ed.warnings.append("Khối EXIF có header không hợp lệ – bỏ qua.")
            return ed
        ed = cls(E)
        n_raw = len(raw)
        seen = set()

        def u16(o):
            return struct.unpack_from(E + "H", raw, o)[0]

        def u32(o):
            return struct.unpack_from(E + "L", raw, o)[0]

        def read_ifd(off, label):
            if off in seen or off < 8 or off + 2 > n_raw:
                return {}, 0
            seen.add(off)
            n = u16(off)
            if n > 4000 or off + 2 + 12 * n > n_raw:
                ed.warnings.append(f"{label}: số entry không hợp lệ – dữ liệu có thể bị hỏng.")
                return {}, 0
            entries = {}
            for i in range(n):
                p = off + 2 + 12 * i
                tag, typ, cnt = struct.unpack_from(E + "HHL", raw, p)
                size = TYPE_SIZE.get(typ)
                if size is None:
                    ed.warnings.append(f"{label}: tag 0x{tag:04X} có kiểu lạ ({typ}) – bỏ qua.")
                    continue
                total = size * cnt
                if total <= 4:
                    data = raw[p + 8:p + 8 + total]
                else:
                    vo = u32(p + 8)
                    if vo + total > n_raw:
                        ed.warnings.append(f"{label}: tag 0x{tag:04X} trỏ ra ngoài dữ liệu – bỏ qua.")
                        continue
                    data = raw[vo:vo + total]
                if typ == 13:
                    typ = 4
                entries[tag] = Entry(typ, cnt, data)
            q = off + 2 + 12 * n
            nxt = u32(q) if q + 4 <= n_raw else 0
            return entries, nxt

        def ptr(entries, tag):
            e = entries.pop(tag, None)
            if e is not None and e.type in (3, 4) and len(e.raw) >= 2:
                return struct.unpack(E + ("L" if e.type == 4 else "H"), e.raw[:4 if e.type == 4 else 2])[0]
            return None

        ifd0, nxt = read_ifd(u32(4), "IFD0")
        o = ptr(ifd0, IFD_EXIF)
        exif = read_ifd(o, "Exif")[0] if o else {}
        o = ptr(ifd0, IFD_GPS)
        gps = read_ifd(o, "GPS")[0] if o else {}
        o = ptr(exif, IFD_INTEROP)
        interop = read_ifd(o, "Interop")[0] if o else {}
        ifd1 = {}
        if nxt and read_ifd1:
            ifd1, _ = read_ifd(nxt, "IFD1")
            to, tl = ptr(ifd1, 0x0201), ptr(ifd1, 0x0202)
            if to and tl and to + tl <= n_raw:
                ed.thumbnail = raw[to:to + tl]
            if 0x0111 in ifd1:
                ed.warnings.append("Thumbnail dạng strip (không nén) – không giữ được khi ghi lại.")
                ifd1 = {}
        ed.ifd.update({"IFD0": ifd0, "Exif": exif, "GPS": gps, "Interop": interop, "IFD1": ifd1})
        return ed

    def val(self, group, tag):
        e = self.ifd[group].get(tag)
        return None if e is None else decode_entry(e, self.endian)

    def is_empty(self):
        return not any(self.ifd[g] for g in GROUPS) and self.thumbnail is None

    def count(self):
        return sum(len(self.ifd[g]) for g in GROUPS)

    def copy(self):
        ed = ExifData(self.endian)
        ed.ifd = {g: dict(self.ifd[g]) for g in GROUPS}
        ed.thumbnail = self.thumbnail
        return ed

    # ---------- ghi ----------
    def to_bytes(self):
        """Trả về dữ liệu TIFF (không có tiền tố 'Exif\\0\\0'), hoặc None nếu rỗng."""
        E = self.endian
        g = {k: dict(v) for k, v in self.ifd.items()}
        has_interop = bool(g["Interop"])
        has_exif = bool(g["Exif"]) or has_interop
        has_gps = bool(g["GPS"])
        has_ifd1 = bool(g["IFD1"]) or self.thumbnail is not None
        if not (g["IFD0"] or has_exif or has_gps or has_ifd1):
            return None

        def ph():
            return Entry(4, 1, b"\x00\x00\x00\x00")

        if has_exif:
            g["IFD0"][IFD_EXIF] = ph()
        if has_gps:
            g["IFD0"][IFD_GPS] = ph()
        if has_interop:
            g["Exif"][IFD_INTEROP] = ph()
        if self.thumbnail is not None:
            g["IFD1"][0x0201] = ph()
            g["IFD1"][0x0202] = ph()

        order = ["IFD0"] + (["Exif"] if has_exif else []) + (["Interop"] if has_interop else []) \
            + (["GPS"] if has_gps else []) + (["IFD1"] if has_ifd1 else [])

        def size(entries):
            s = 2 + 12 * len(entries) + 4
            for e in entries.values():
                if len(e.raw) > 4:
                    s += len(e.raw) + (len(e.raw) & 1)
            return s

        offs, cur = {}, 8
        for name in order:
            offs[name] = cur
            cur += size(g[name])
        thumb_off = cur

        def p32(v):
            return struct.pack(E + "L", v)

        if has_exif:
            g["IFD0"][IFD_EXIF].raw = p32(offs["Exif"])
        if has_gps:
            g["IFD0"][IFD_GPS].raw = p32(offs["GPS"])
        if has_interop:
            g["Exif"][IFD_INTEROP].raw = p32(offs["Interop"])
        if self.thumbnail is not None:
            g["IFD1"][0x0201].raw = p32(thumb_off)
            g["IFD1"][0x0202].raw = p32(len(self.thumbnail))

        out = bytearray(b"II*\x00" if E == "<" else b"MM\x00*") + p32(8)
        for name in order:
            entries = sorted(g[name].items())
            data_off = offs[name] + 2 + 12 * len(entries) + 4
            head = bytearray(struct.pack(E + "H", len(entries)))
            data = bytearray()
            for tag, e in entries:
                head += struct.pack(E + "HHL", tag, e.type, e.count)
                if len(e.raw) <= 4:
                    head += e.raw.ljust(4, b"\x00")
                else:
                    head += p32(data_off + len(data))
                    data += e.raw
                    if len(e.raw) & 1:
                        data += b"\x00"
            head += p32(offs["IFD1"] if (name == "IFD0" and has_ifd1) else 0)
            out += head + data
        if self.thumbnail is not None:
            out += self.thumbnail
        return bytes(out)


# ---------- chuyển đổi giá trị ----------
def encode_user_comment(text, E="<"):
    try:
        return b"ASCII\x00\x00\x00" + text.encode("ascii")
    except UnicodeEncodeError:
        return b"UNICODE\x00" + text.encode("utf-16-be" if E == ">" else "utf-16-le")


def decode_user_comment(b, E="<"):
    if not isinstance(b, (bytes, bytearray)):
        return str(b)
    head, body = bytes(b[:8]), bytes(b[8:])
    if head.startswith(b"UNICODE"):
        enc = "utf-16-be" if E == ">" else "utf-16-le"
        if len(body) >= 2:  # đoán thứ tự byte
            if body[0] == 0 and body[1] != 0:
                enc = "utf-16-be"
            elif body[1] == 0 and body[0] != 0:
                enc = "utf-16-le"
        return body.decode(enc, "replace").rstrip("\x00").strip()
    if head.startswith(b"ASCII") or head == b"\x00" * 8 or head.startswith(b"JIS"):
        return body.decode("utf-8", "replace").rstrip("\x00").strip()
    return bytes(b).decode("utf-8", "replace").rstrip("\x00").strip()


def decode_xp(b):
    if isinstance(b, tuple):
        b = bytes(b)
    if not isinstance(b, (bytes, bytearray)):
        return str(b)
    return bytes(b).decode("utf-16-le", "replace").rstrip("\x00")


def _int(p):
    p = p.strip()
    return int(p, 16) if p.lower().startswith("0x") else int(p)


def guess_type(group, tid, text):
    t = KNOWN_TYPES.get(group, {}).get(tid)
    if t:
        return t
    try:
        info = TiffTags.lookup(tid, GROUP_PILLOW_ID.get(group))
        if info.type:
            return info.type
    except Exception:
        pass
    parts = [p.strip() for p in text.split(",") if p.strip()]
    try:
        ints = [_int(p) for p in parts]
        if ints and all(0 <= x <= 0xFFFF for x in ints):
            return 3
        return 4 if all(x >= 0 for x in ints) else 9
    except ValueError:
        pass
    if parts and all(re.fullmatch(r"-?\d+(\.\d+)?(/\d+)?", p) for p in parts):
        return 10 if any(p.startswith("-") for p in parts) else 5
    return 2


def build_entry(group, tid, value, E, current=None):
    """Chuyển giá trị người dùng nhập (chuỗi / số / list JSON) thành Entry."""
    if isinstance(value, (list, tuple)):
        text = ",".join(str(x) for x in value)
    elif isinstance(value, bool):
        text = str(int(value))
    else:
        text = str(value)
    name = tag_name(group, tid)
    if group in ("IFD0", "IFD1") and tid in XP_TAGS:
        b = text.encode("utf-16-le") + b"\x00\x00"
        return Entry(1, len(b), b)
    if group == "Exif" and tid == TAG_USERCOMMENT:
        b = encode_user_comment(text, E)
        return Entry(7, len(b), b)
    # Ưu tiên kiểu chuẩn EXIF (sửa luôn tag bị ghi sai kiểu), sau đó tới kiểu đang có, cuối cùng là đoán
    t = KNOWN_TYPES.get(group, {}).get(tid) or (current.type if current is not None else None) \
        or guess_type(group, tid, text)
    if text.lower().startswith("hex:"):
        try:
            b = bytes.fromhex(text[4:].replace(" ", ""))
        except ValueError:
            raise ToolError(f"{name}: chuỗi hex không hợp lệ")
        return Entry(t if t in (1, 6, 7) else 7, len(b), b)
    if t == 2:
        return make_entry(2, text, E)
    parts = [p.strip() for p in text.split(",") if p.strip() != ""]
    if not parts:
        raise ToolError(f"{name}: giá trị rỗng")
    try:
        if t in (1, 6):
            try:
                return make_entry(t, [_int(p) for p in parts], E)
            except ValueError:
                b = text.encode("utf-8")
                return Entry(t, len(b), b)
        if t == 7:
            b = text.encode("utf-8")
            return Entry(7, len(b), b)
        if t in (3, 8, 4, 9):
            return make_entry(t, [_int(p) for p in parts], E)
        if t in (5, 10):
            return make_entry(t, [Rat.parse(p) for p in parts], E)
        if t in (11, 12):
            return make_entry(t, [float(Rat.parse(p)) for p in parts], E)
    except (ValueError, ZeroDivisionError):
        raise ToolError(f"{name} ({TYPE_NAME.get(t)}) cần giá trị số, nhận được: '{text}'")
    return make_entry(2, text, E)


def fmt_num(x):
    if isinstance(x, Rat):
        if x.d == 0:
            return "không xác định"
        if x.d == 1:
            return str(x.n)
        return f"{float(x):.6g}"
    if isinstance(x, float):
        return f"{x:.6g}"
    return str(x)


def fmt_generic(v, t):
    if isinstance(v, (bytes, bytearray)):
        v = bytes(v)
        if t == 1 and len(v) <= 8:
            return " ".join(str(x) for x in v)
        s = v.rstrip(b"\x00")
        if s and len(s) <= 300 and all(32 <= c < 127 or c in (9, 10, 13) for c in s):
            return s.decode("ascii")
        more = "…" if len(v) > 24 else ""
        return f"<{len(v):,} bytes> {v[:24].hex(' ')}{more}"
    if isinstance(v, tuple):
        items = [fmt_num(x) for x in v[:24]]
        return ", ".join(items) + (f", … ({len(v)} giá trị)" if len(v) > 24 else "")
    return fmt_num(v)


def dms_to_deg(v, ref):
    vals = list(v) if isinstance(v, tuple) else [v]
    vals = [float(x) for x in vals] + [0.0, 0.0]
    deg = vals[0] + vals[1] / 60 + vals[2] / 3600
    if isinstance(ref, (bytes, bytearray)):
        ref = bytes(ref).decode("ascii", "ignore")
    if str(ref or "").strip("\x00 ").upper() in ("S", "W"):
        deg = -deg
    return deg


def deg_to_dms(deg):
    a = abs(deg)
    d = int(a)
    mf = (a - d) * 60
    m = int(mf)
    s = (mf - m) * 60
    return (Rat(d, 1), Rat(m, 1), Rat(round(s * 10000), 10000))


def fmt_value(group, tid, e, E, full=False):
    v = decode_entry(e, E)
    name = tag_name(group, tid)
    try:
        if group in ("IFD0", "IFD1") and tid in XP_TAGS:
            return decode_xp(v)
        if group == "Exif" and tid == TAG_USERCOMMENT:
            return decode_user_comment(v, E)
        if (group, tid) in VERSION_TAGS and isinstance(v, bytes):
            return v.decode("ascii", "replace")
        if group == "GPS":
            if name in ("GPSLatitude", "GPSLongitude", "GPSDestLatitude", "GPSDestLongitude") \
                    and isinstance(v, tuple) and len(v) == 3:
                d, m, s = (float(x) for x in v)
                return f"{d:.0f}° {m:.0f}' {s:.3f}\"  ({d + m / 60 + s / 3600:.6f})"
            if name == "GPSTimeStamp" and isinstance(v, tuple) and len(v) == 3:
                h, m, s = (float(x) for x in v)
                return f"{int(h):02d}:{int(m):02d}:{s:06.3f} UTC"
            if name == "GPSVersionID" and isinstance(v, bytes):
                return ".".join(str(x) for x in v)
            if name == "GPSAltitudeRef":
                n = v[0] if isinstance(v, bytes) and v else v
                return f"{n} ({ENUMS['GPSAltitudeRef'].get(n, '?')})"
            if name == "GPSAltitude":
                return f"{fmt_num(v)} m"
        num = isinstance(v, (Rat, float, int)) and not (isinstance(v, Rat) and v.d == 0)
        if name == "ExposureTime" and num:
            f = float(v)
            if 0 < f < 1:
                return f"1/{round(1 / f)} s"
            return f"{f:g} s"
        if name == "FNumber" and num:
            return f"f/{float(v):.1f}"
        if name == "FocalLength" and num:
            return f"{float(v):g} mm"
        if name == "FocalLengthIn35mmFilm":
            return f"{v} mm"
        if name == "Flash" and isinstance(v, int):
            fired = "Đã nháy" if v & 1 else "Không nháy"
            mode = {1: ", bắt buộc bật", 2: ", tắt", 3: ", tự động"}.get((v >> 3) & 3, "")
            return f"{v} ({fired}{mode})"
        if name == "MakerNote" and isinstance(v, bytes):
            return f"<{len(v):,} bytes dữ liệu riêng của hãng>"
        if name in ENUMS and isinstance(v, int):
            return f"{v} ({ENUMS[name].get(v, '?')})"
    except Exception:
        pass
    s = fmt_generic(v, e.type)
    if not full and len(s) > 160:
        s = s[:157] + "…"
    return s


def json_value(group, tid, e, E):
    v = decode_entry(e, E)
    if group in ("IFD0", "IFD1") and tid in XP_TAGS:
        return decode_xp(v)
    if group == "Exif" and tid == TAG_USERCOMMENT:
        return decode_user_comment(v, E)
    if isinstance(v, bytes):
        if (group, tid) in VERSION_TAGS:
            return v.decode("ascii", "replace")
        if e.type == 1 and len(v) <= 8:
            return list(v) if len(v) > 1 else v[0] if v else []
        return "hex:" + v.hex()
    if isinstance(v, Rat):
        return str(v)
    if isinstance(v, tuple):
        return [str(x) if isinstance(x, Rat) else x for x in v]
    if isinstance(v, float) and v != v:
        return None
    return v


def parse_exif_date(v):
    if v is None:
        return None
    s = (v if isinstance(v, str) else bytes(v).decode("ascii", "ignore")).strip("\x00 ")
    try:
        return datetime.strptime(s[:19], "%Y:%m:%d %H:%M:%S")
    except ValueError:
        return None


# ════════════════════════════════════════════════════════════════════
#  IPTC & XMP & ICC
# ════════════════════════════════════════════════════════════════════
IPTC_NAMES = {
    (1, 90): "CodedCharacterSet", (2, 0): "RecordVersion", (2, 5): "ObjectName", (2, 7): "EditStatus",
    (2, 10): "Urgency", (2, 15): "Category", (2, 20): "SupplementalCategories", (2, 25): "Keywords",
    (2, 40): "SpecialInstructions", (2, 55): "DateCreated", (2, 60): "TimeCreated",
    (2, 62): "DigitalCreationDate", (2, 63): "DigitalCreationTime", (2, 65): "OriginatingProgram",
    (2, 70): "ProgramVersion", (2, 80): "By-line", (2, 85): "By-lineTitle", (2, 90): "City",
    (2, 92): "Sub-location", (2, 95): "Province-State", (2, 100): "CountryCode", (2, 101): "Country",
    (2, 103): "OriginalTransmissionReference", (2, 105): "Headline", (2, 110): "Credit", (2, 115): "Source",
    (2, 116): "CopyrightNotice", (2, 118): "Contact", (2, 120): "Caption-Abstract", (2, 122): "Writer-Editor",
}


def parse_photoshop_iptc(ps):
    out, i = [], 0
    try:
        while i + 12 <= len(ps) and ps[i:i + 4] == b"8BIM":
            rid = int.from_bytes(ps[i + 4:i + 6], "big")
            i += 6
            nlen = ps[i]
            i += 1 + nlen
            if (nlen + 1) % 2:
                i += 1
            size = int.from_bytes(ps[i:i + 4], "big")
            i += 4
            block = ps[i:i + size]
            i += size + (size & 1)
            if rid == 0x0404:
                out += parse_iim(block)
    except Exception:
        pass
    return out


def parse_iim(b):
    res, i = [], 0
    while i + 5 <= len(b) and b[i] == 0x1C:
        rec, ds = b[i + 1], b[i + 2]
        ln = int.from_bytes(b[i + 3:i + 5], "big")
        i += 5
        if ln & 0x8000:
            n = ln & 0x7FFF
            ln = int.from_bytes(b[i:i + n], "big")
            i += n
        val = b[i:i + ln]
        i += ln
        name = IPTC_NAMES.get((rec, ds), f"{rec}:{ds}")
        try:
            sval = val.decode("utf-8")
        except UnicodeDecodeError:
            sval = val.decode("latin-1")
        res.append((name, sval))
    return res


RDF = "{http://www.w3.org/1999/02/22-rdf-syntax-ns#}"
NS_PREFIX = {
    "http://purl.org/dc/elements/1.1/": "dc", "http://ns.adobe.com/xap/1.0/": "xmp",
    "http://ns.adobe.com/xap/1.0/mm/": "xmpMM", "http://ns.adobe.com/xap/1.0/sType/ResourceEvent#": "stEvt",
    "http://ns.adobe.com/xap/1.0/sType/ResourceRef#": "stRef", "http://ns.adobe.com/tiff/1.0/": "tiff",
    "http://ns.adobe.com/exif/1.0/": "exif", "http://cipa.jp/exif/1.0/": "exifEX",
    "http://ns.adobe.com/photoshop/1.0/": "photoshop", "http://ns.adobe.com/camera-raw-settings/1.0/": "crs",
    "http://ns.adobe.com/exif/1.0/aux/": "aux", "http://ns.adobe.com/lightroom/1.0/": "lr",
    "http://iptc.org/std/Iptc4xmpCore/1.0/xmlns/": "Iptc4xmpCore",
    "http://iptc.org/std/Iptc4xmpExt/2008-02-29/": "Iptc4xmpExt",
    "http://ns.adobe.com/xap/1.0/rights/": "xmpRights", "http://ns.google.com/photos/1.0/camera/": "GCamera",
    "http://ns.google.com/photos/1.0/image/": "GImage", "http://ns.adobe.com/xmp/note/": "xmpNote",
    "http://ns.microsoft.com/photo/1.0/": "MicrosoftPhoto", "http://ns.apple.com/ImageIO/1.0/": "apple",
}


def _qn(tag):
    if tag.startswith("{"):
        uri, local = tag[1:].split("}", 1)
        pre = NS_PREFIX.get(uri) or uri.rstrip("/#").split("/")[-1]
        return f"{pre}:{local}"
    return tag


def _xmp_flat(el, prefix, out):
    for k, v in el.attrib.items():
        if not k.startswith(RDF):
            out.append((prefix + _qn(k), v))
    for ch in el:
        if ch.tag == RDF + "Description":
            _xmp_flat(ch, prefix, out)
            continue
        name = _qn(ch.tag)
        lis = [li for cont in ch if cont.tag in (RDF + "Seq", RDF + "Bag", RDF + "Alt")
               for li in cont if li.tag == RDF + "li"]
        if lis:
            vals = []
            for li in lis:
                if len(li) or any(not k.startswith(RDF) for k in li.attrib):
                    sub = []
                    _xmp_flat(li, "", sub)
                    vals.append("{" + ", ".join(f"{a}={b}" for a, b in sub) + "}")
                else:
                    vals.append((li.text or "").strip())
            out.append((prefix + name, "; ".join(vals)))
        elif len(ch) or any(not k.startswith(RDF) for k in ch.attrib):
            _xmp_flat(ch, prefix + name + "/", out)
        else:
            out.append((prefix + name, (ch.text or "").strip() or ch.attrib.get(RDF + "resource", "")))


def xmp_items(xmp):
    import xml.etree.ElementTree as ET
    txt = xmp.decode("utf-8", "replace") if isinstance(xmp, (bytes, bytearray)) else xmp
    txt = txt.strip().strip("\x00")
    root = ET.fromstring(txt)
    rdf = root if root.tag == RDF + "RDF" else root.find(f".//{RDF}RDF")
    if rdf is None:
        return []
    out = []
    for desc in rdf:
        _xmp_flat(desc, "", out)
    return out


def icc_description(icc):
    try:
        from PIL import ImageCms
        prof = ImageCms.ImageCmsProfile(io.BytesIO(icc))
        return ImageCms.getProfileDescription(prof).strip()
    except Exception:
        return "(không đọc được mô tả)"


def safe_decompress(data, limit=20_000_000):
    d = zlib.decompressobj()
    return d.decompress(data, limit)


# ════════════════════════════════════════════════════════════════════
#  Container: JPEG / PNG / WEBP (ghi được) và Pillow (chỉ đọc)
# ════════════════════════════════════════════════════════════════════
EXIF_HDR = b"Exif\x00\x00"
XMP_HDR = b"http://ns.adobe.com/xap/1.0/\x00"
XMP_EXT_HDR = b"http://ns.adobe.com/xmp/extension/\x00"
ICC_HDR = b"ICC_PROFILE\x00"
PS_HDR = b"Photoshop 3.0\x00"
PNG_SIG = b"\x89PNG\r\n\x1a\n"
MARKER_NAMES = {0xC0: "SOF0 · Baseline", 0xC1: "SOF1", 0xC2: "SOF2 · Progressive", 0xC3: "SOF3 · Lossless",
                0xC4: "DHT · Bảng Huffman", 0xDB: "DQT · Bảng lượng tử", 0xDD: "DRI", 0xDA: "SOS · Bắt đầu dữ liệu",
                0xFE: "COM · Comment", 0x01: "TEM"}


class Container:
    fmt = "?"
    writable = False
    read_ifd1 = True

    def _ro(self):
        raise ToolError(f"Định dạng {self.fmt} chỉ hỗ trợ ĐỌC. Ghi được: JPEG, PNG, WEBP.")

    def get_exif(self): return None
    def set_exif(self, tiff): self._ro()
    def get_xmp(self): return None
    def set_xmp(self, x): self._ro()
    def get_icc(self): return None
    def get_comment(self): return None
    def set_comment(self, t): self._ro()
    def texts(self): return []
    def iptc(self): return []
    def structure(self): return []
    def trailing(self): return 0
    def has_c2pa(self): return False
    def strip(self, keep_icc=True): self._ro()
    def to_bytes(self): self._ro()


def _seg_label(m, p):
    if 0xE0 <= m <= 0xEF:
        n = f"APP{m - 0xE0}"
        known = [(EXIF_HDR, "EXIF"), (XMP_HDR, "XMP"), (XMP_EXT_HDR, "XMP mở rộng"), (ICC_HDR, "ICC Profile"),
                 (PS_HDR, "Photoshop / IPTC"), (b"JFIF\x00", "JFIF"), (b"JFXX\x00", "JFIF thumbnail"),
                 (b"MPF\x00", "MPF (đa ảnh)"), (b"Adobe", "Adobe"), (b"Ducky", "Ducky")]
        for hdr, label in known:
            if p.startswith(hdr):
                return f"{n} · {label}"
        if m == 0xEB and p[:2] == b"JP":
            return f"{n} · JUMBF" + (" / C2PA" if b"c2pa" in p else "")
        ident = p[:24].split(b"\x00")[0]
        if ident and all(32 <= c < 127 for c in ident):
            return f"{n} · {ident.decode()}"
        return n
    return MARKER_NAMES.get(m, f"0xFF{m:02X}")


class JpegContainer(Container):
    fmt, writable = "JPEG", True

    def __init__(self, data):
        self.segments, self.tail = [], b""
        i, n = 2, len(data)
        while i < n:
            if data[i] != 0xFF:
                self.tail = data[i:]
                break
            while i < n and data[i] == 0xFF:
                i += 1
            if i >= n:
                break
            marker = data[i]
            i += 1
            if marker == 0xD9:
                self.tail = b"\xff\xd9" + data[i:]
                break
            if marker == 0x01 or 0xD0 <= marker <= 0xD7:
                self.segments.append([marker, None])
                continue
            if i + 2 > n:
                raise ToolError("File JPEG bị cắt cụt / hỏng.")
            length = int.from_bytes(data[i:i + 2], "big")
            self.segments.append([marker, data[i + 2:i + length]])
            i += length
            if marker == 0xDA:
                self.tail = data[i:]
                break

    def to_bytes(self):
        out = bytearray(b"\xff\xd8")
        for m, p in self.segments:
            out += bytes((0xFF, m))
            if p is not None:
                out += (len(p) + 2).to_bytes(2, "big") + p
        out += self.tail
        return bytes(out)

    def _app(self, marker, hdr):
        return [i for i, (m, p) in enumerate(self.segments) if m == marker and p is not None and p.startswith(hdr)]

    def _insert_pos(self):
        i = 0
        while i < len(self.segments) and self.segments[i][0] in (0xE0, 0xE1):
            i += 1
        return i

    def _replace(self, idx, new_seg):
        pos = idx[0] if idx else None
        for i in sorted(idx, reverse=True):
            del self.segments[i]
        if new_seg is None:
            return
        if pos is None:
            pos = self._insert_pos()
        self.segments.insert(pos, new_seg)

    def get_exif(self):
        idx = self._app(0xE1, EXIF_HDR)
        return self.segments[idx[0]][1][6:] if idx else None

    def set_exif(self, tiff):
        idx = self._app(0xE1, EXIF_HDR)
        if tiff is None:
            return self._replace(idx, None)
        payload = EXIF_HDR + tiff
        if len(payload) > 65533:
            raise ToolError(f"EXIF quá lớn ({len(payload):,} bytes > 64KB). Hãy xoá bớt MakerNote/thumbnail.")
        if not idx:  # chèn sau APP0 (JFIF)
            pos = 0
            while pos < len(self.segments) and self.segments[pos][0] == 0xE0:
                pos += 1
            self.segments.insert(pos, [0xE1, payload])
        else:
            self._replace(idx, [0xE1, payload])

    def get_xmp(self):
        idx = self._app(0xE1, XMP_HDR)
        return self.segments[idx[0]][1][len(XMP_HDR):] if idx else None

    def set_xmp(self, x):
        idx = self._app(0xE1, XMP_HDR) + self._app(0xE1, XMP_EXT_HDR)
        if x is not None and len(XMP_HDR) + len(x) > 65533:
            raise ToolError("XMP quá lớn (> 64KB) cho một segment JPEG.")
        self._replace(sorted(idx), None if x is None else [0xE1, XMP_HDR + x])

    def get_icc(self):
        chunks = [(p[12], p[14:]) for m, p in self.segments if m == 0xE2 and p and p.startswith(ICC_HDR)]
        return b"".join(d for _, d in sorted(chunks, key=lambda c: c[0])) if chunks else None

    def get_comment(self):
        coms = [p for m, p in self.segments if m == 0xFE and p is not None]
        if not coms:
            return None
        out = []
        for c in coms:
            try:
                out.append(c.decode("utf-8").rstrip("\x00"))
            except UnicodeDecodeError:
                out.append(c.decode("latin-1").rstrip("\x00"))
        return "\n".join(out)

    def set_comment(self, text):
        idx = [i for i, (m, p) in enumerate(self.segments) if m == 0xFE]
        b = None if text is None else text.encode("utf-8")
        if b is not None and len(b) > 65533:
            raise ToolError("Comment quá dài (> 64KB).")
        self._replace(idx, None if b is None else [0xFE, b])

    def iptc(self):
        out = []
        for m, p in self.segments:
            if m == 0xED and p and p.startswith(PS_HDR):
                out += parse_photoshop_iptc(p[len(PS_HDR):])
        return out

    def _eoi(self):
        return self.tail.find(b"\xff\xd9")

    def trailing(self):
        pos = self._eoi()
        return len(self.tail) - (pos + 2) if pos >= 0 else 0

    def structure(self):
        out = [(_seg_label(m, p), 0 if p is None else len(p) + 2) for m, p in self.segments]
        pos = self._eoi()
        out.append(("Dữ liệu ảnh nén", pos if pos >= 0 else len(self.tail)))
        if self.trailing():
            out.append((col("⚠ Dữ liệu SAU EOI (ảnh phụ MPF / dữ liệu ẩn)", YEL), self.trailing()))
        return out

    def has_c2pa(self):
        return any(m == 0xEB and p and b"c2pa" in p for m, p in self.segments)

    def strip(self, keep_icc=True):
        removed, keep = [], []
        for m, p in self.segments:
            drop = False
            if p is not None:
                if m == 0xFE:
                    drop = True
                elif m == 0xE0:
                    drop = not p.startswith(b"JFIF\x00")
                elif 0xE1 <= m <= 0xEF and m != 0xEE:
                    drop = not (m == 0xE2 and keep_icc and p.startswith(ICC_HDR))
            if drop:
                removed.append(_seg_label(m, p))
            else:
                keep.append([m, p])
        self.segments = keep
        t = self.trailing()
        if t:
            self.tail = self.tail[:len(self.tail) - t]
            removed.append(f"{t:,} bytes dữ liệu sau EOI")
        return removed


def _png_text(typ, body):
    try:
        if typ == b"tEXt":
            k, v = body.split(b"\x00", 1)
            return k.decode("latin-1"), v.decode("latin-1")
        if typ == b"zTXt":
            k, rest = body.split(b"\x00", 1)
            return k.decode("latin-1"), safe_decompress(rest[1:]).decode("latin-1")
        if typ == b"iTXt":
            k, rest = body.split(b"\x00", 1)
            flag = rest[0]
            rest = rest[2:]
            _lang, rest = rest.split(b"\x00", 1)
            _tk, txt = rest.split(b"\x00", 1)
            if flag:
                txt = safe_decompress(txt)
            return k.decode("latin-1"), txt.decode("utf-8", "replace")
    except Exception:
        pass
    return "?", f"<không giải mã được {len(body)} bytes>"


PNG_TEXT_TYPES = (b"tEXt", b"zTXt", b"iTXt")
PNG_XMP_KEY = "XML:com.adobe.xmp"


class PngContainer(Container):
    fmt, writable = "PNG", True

    def __init__(self, data):
        i, self.chunks = 8, []
        while i + 8 <= len(data):
            ln = int.from_bytes(data[i:i + 4], "big")
            typ = data[i + 4:i + 8]
            self.chunks.append([typ, data[i + 8:i + 8 + ln]])
            i += 12 + ln
            if typ == b"IEND":
                break
        self.extra = data[i:]

    def to_bytes(self):
        out = bytearray(PNG_SIG)
        for typ, body in self.chunks:
            out += len(body).to_bytes(4, "big") + typ + body
            out += (zlib.crc32(typ + body) & 0xFFFFFFFF).to_bytes(4, "big")
        return bytes(out + self.extra)

    def _insert(self, chunk):
        for i, (t, _) in enumerate(self.chunks):
            if t in (b"IDAT", b"IEND"):
                self.chunks.insert(i, chunk)
                return
        self.chunks.append(chunk)

    def _text_key(self, c):
        return _png_text(c[0], c[1])[0] if c[0] in PNG_TEXT_TYPES else None

    def get_exif(self):
        for t, b in self.chunks:
            if t == b"eXIf":
                return b
        for k, v in self.texts(include_xmp=True):  # ImageMagick: "Raw profile type exif"
            if k.lower() == "raw profile type exif":
                try:
                    hexpart = "".join(v.strip().split("\n")[2:])
                    raw = bytes.fromhex(hexpart)
                    return raw[6:] if raw.startswith(EXIF_HDR) else raw
                except Exception:
                    pass
        return None

    def set_exif(self, tiff):
        self.chunks = [c for c in self.chunks if c[0] != b"eXIf"
                       and (self._text_key(c) or "").lower() != "raw profile type exif"]
        if tiff is not None:
            self._insert([b"eXIf", tiff])

    def texts(self, include_xmp=False):
        out = []
        for t, b in self.chunks:
            if t in PNG_TEXT_TYPES:
                k, v = _png_text(t, b)
                if include_xmp or k != PNG_XMP_KEY:
                    out.append((k, v, t.decode()))
        return [(k, v) for k, v, _ in out] if include_xmp else out

    def set_text(self, key, value):
        self.chunks = [c for c in self.chunks if self._text_key(c) != key]
        if value is None:
            return
        kb = key.encode("latin-1")[:79]
        try:
            self._insert([b"tEXt", kb + b"\x00" + value.encode("latin-1")])
        except UnicodeEncodeError:
            self._insert([b"iTXt", kb + b"\x00\x00\x00\x00\x00" + value.encode("utf-8")])

    def get_xmp(self):
        for t, b in self.chunks:
            if t in PNG_TEXT_TYPES:
                k, v = _png_text(t, b)
                if k == PNG_XMP_KEY:
                    return v.encode("utf-8")
        return None

    def set_xmp(self, x):
        self.chunks = [c for c in self.chunks if self._text_key(c) != PNG_XMP_KEY]
        if x is not None:
            self._insert([b"iTXt", PNG_XMP_KEY.encode() + b"\x00\x00\x00\x00\x00" + x])

    def get_icc(self):
        for t, b in self.chunks:
            if t == b"iCCP":
                try:
                    _name, rest = b.split(b"\x00", 1)
                    return safe_decompress(rest[1:])
                except Exception:
                    return None
        return None

    def get_comment(self):
        vals = [v for k, v, _ in self.texts() if k.lower() == "comment"]
        return "\n".join(vals) if vals else None

    def set_comment(self, text):
        for c in list(self.chunks):
            k = self._text_key(c)
            if k and k.lower() == "comment":
                self.chunks.remove(c)
        if text is not None:
            self.set_text("Comment", text)

    def trailing(self):
        return len(self.extra)

    def structure(self):
        out, idat_n, idat_sz = [], 0, 0
        for t, b in self.chunks + [[b"", b""]]:
            if t == b"IDAT":
                idat_n += 1
                idat_sz += len(b) + 12
                continue
            if idat_n:
                out.append((f"IDAT × {idat_n} · Dữ liệu ảnh", idat_sz))
                idat_n = idat_sz = 0
            if t:
                label = t.decode("latin-1")
                if t in PNG_TEXT_TYPES:
                    label += f" · \"{_png_text(t, b)[0]}\""
                out.append((label, len(b) + 12))
        if self.extra:
            out.append((col("⚠ Dữ liệu SAU IEND (dữ liệu ẩn)", YEL), len(self.extra)))
        return out

    def has_c2pa(self):
        return any(t == b"caBX" for t, _ in self.chunks)

    def strip(self, keep_icc=True):
        drop_types = {b"eXIf", b"tEXt", b"zTXt", b"iTXt", b"tIME", b"caBX", b"dSIG"}
        if not keep_icc:
            drop_types.add(b"iCCP")
        removed = [c[0].decode("latin-1") + (f" \"{self._text_key(c)}\"" if c[0] in PNG_TEXT_TYPES else "")
                   for c in self.chunks if c[0] in drop_types]
        self.chunks = [c for c in self.chunks if c[0] not in drop_types]
        if self.extra:
            removed.append(f"{len(self.extra):,} bytes dữ liệu sau IEND")
            self.extra = b""
        return removed


class WebpContainer(Container):
    fmt, writable = "WEBP", True

    def __init__(self, data):
        size = int.from_bytes(data[4:8], "little")
        end = min(len(data), 8 + size)
        i, self.chunks = 12, []
        while i + 8 <= end:
            fcc = data[i:i + 4]
            ln = int.from_bytes(data[i + 4:i + 8], "little")
            self.chunks.append([fcc, data[i + 8:i + 8 + ln]])
            i += 8 + ln + (ln & 1)
        self.extra = data[end:]

    def to_bytes(self):
        body = bytearray(b"WEBP")
        for fcc, b in self.chunks:
            body += fcc + len(b).to_bytes(4, "little") + b + (b"\x00" if len(b) & 1 else b"")
        return b"RIFF" + len(body).to_bytes(4, "little") + bytes(body) + self.extra

    def _find(self, fcc):
        for c in self.chunks:
            if c[0] == fcc:
                return c
        return None

    def _ensure_vp8x(self):
        if self._find(b"VP8X"):
            return
        w = h = 0
        alpha = 0
        vp8l, vp8 = self._find(b"VP8L"), self._find(b"VP8 ")
        if vp8l and len(vp8l[1]) >= 5:
            bits = int.from_bytes(vp8l[1][1:5], "little")
            w, h = (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
            alpha = (bits >> 28) & 1
        elif vp8 and len(vp8[1]) >= 10:
            w = int.from_bytes(vp8[1][6:8], "little") & 0x3FFF
            h = int.from_bytes(vp8[1][8:10], "little") & 0x3FFF
        else:
            raise ToolError("Không xác định được kích thước WEBP để tạo VP8X.")
        flags = 0x10 if alpha else 0
        body = bytes([flags, 0, 0, 0]) + (w - 1).to_bytes(3, "little") + (h - 1).to_bytes(3, "little")
        self.chunks.insert(0, [b"VP8X", body])

    def _update_flags(self):
        c = self._find(b"VP8X")
        if not c:
            return
        f = c[1][0] & 0x10  # giữ cờ alpha
        if self._find(b"ICCP"):
            f |= 0x20
        if self._find(b"EXIF"):
            f |= 0x08
        if self._find(b"XMP "):
            f |= 0x04
        if self._find(b"ANIM"):
            f |= 0x02
        if self._find(b"ALPH"):
            f |= 0x10
        c[1] = bytes([f]) + c[1][1:]

    def _set_chunk(self, fcc, data):
        self.chunks = [c for c in self.chunks if c[0] != fcc]
        if data is not None:
            self._ensure_vp8x()
            if fcc == b"EXIF":
                pos = next((i for i, c in enumerate(self.chunks) if c[0] == b"XMP "), len(self.chunks))
                self.chunks.insert(pos, [fcc, data])
            else:
                self.chunks.append([fcc, data])
        self._update_flags()

    def get_exif(self):
        c = self._find(b"EXIF")
        if not c:
            return None
        return c[1][6:] if c[1].startswith(EXIF_HDR) else c[1]

    def set_exif(self, tiff):
        self._set_chunk(b"EXIF", tiff)

    def get_xmp(self):
        c = self._find(b"XMP ")
        return c[1] if c else None

    def set_xmp(self, x):
        self._set_chunk(b"XMP ", x)

    def get_icc(self):
        c = self._find(b"ICCP")
        return c[1] if c else None

    def set_comment(self, t):
        raise ToolError("WEBP không có trường comment riêng.")

    def trailing(self):
        return len(self.extra)

    def structure(self):
        out = []
        for fcc, b in self.chunks:
            label = fcc.decode("latin-1").strip()
            label += {"VP8": " · Ảnh lossy", "VP8L": " · Ảnh lossless", "VP8X": " · Header mở rộng",
                      "ALPH": " · Kênh alpha", "ANMF": " · Frame động"}.get(label, "")
            out.append((label, len(b) + 8))
        if self.extra:
            out.append((col("⚠ Dữ liệu sau RIFF (dữ liệu ẩn)", YEL), len(self.extra)))
        return out

    def has_c2pa(self):
        return any(c[0] in (b"C2PA", b"c2pa") for c in self.chunks)

    def strip(self, keep_icc=True):
        drop = {b"EXIF", b"XMP ", b"C2PA", b"c2pa"} | (set() if keep_icc else {b"ICCP"})
        removed = [c[0].decode("latin-1").strip() for c in self.chunks if c[0] in drop]
        self.chunks = [c for c in self.chunks if c[0] not in drop]
        self._update_flags()
        if self.extra:
            removed.append(f"{len(self.extra):,} bytes dữ liệu sau RIFF")
            self.extra = b""
        return removed


class PilContainer(Container):
    """Định dạng khác: đọc qua Pillow (chỉ đọc)."""

    def __init__(self, data):
        try:
            im = Image.open(io.BytesIO(data))
        except Exception:
            raise ToolError("Không nhận diện được định dạng ảnh. Hỗ trợ ghi: JPEG, PNG, WEBP; "
                            "chỉ đọc: TIFF, HEIC (cần pillow-heif), GIF, BMP…")
        with im:
            self.fmt = im.format or "?"
            info = dict(im.info)
        if self.fmt in ("TIFF", "MPO") and data[:4] in (b"II*\x00", b"MM\x00*"):
            self._exif = data
            self.read_ifd1 = False
        else:
            ex = info.get("exif")
            self._exif = ex if isinstance(ex, (bytes, bytearray)) else None
        x = info.get("xmp") or info.get(PNG_XMP_KEY)
        self._xmp = x.encode("utf-8") if isinstance(x, str) else x
        self._icc = info.get("icc_profile")
        c = info.get("comment")
        self._comment = c.decode("utf-8", "replace") if isinstance(c, bytes) else c

    def get_exif(self): return self._exif
    def get_xmp(self): return self._xmp
    def get_icc(self): return self._icc
    def get_comment(self): return self._comment


def open_container(data):
    if data[:3] == b"\xff\xd8\xff":
        return JpegContainer(data)
    if data[:8] == PNG_SIG:
        return PngContainer(data)
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return WebpContainer(data)
    return PilContainer(data)


# ════════════════════════════════════════════════════════════════════
#  Đối tượng metadata của một ảnh
# ════════════════════════════════════════════════════════════════════
class ImageMeta:
    def __init__(self, path):
        self.path = Path(str(path).strip().strip('"').strip("'"))
        if not self.path.is_file():
            raise ToolError(f"Không tìm thấy file: {self.path}")
        self.data = self.path.read_bytes()
        if not self.data:
            raise ToolError("File rỗng.")
        self.c = open_container(self.data)
        self.fmt, self.writable = self.c.fmt, self.c.writable
        raw = self.c.get_exif()
        try:
            self.exif = ExifData.parse(raw, self.c.read_ifd1) if raw else ExifData()
        except Exception as ex:
            self.exif = ExifData()
            self.exif.warnings.append(f"EXIF hỏng, không đọc được: {ex}")
        self.exif_dirty = False
        self.pil = probe_pil(self.data)

    @property
    def E(self):
        return self.exif.endian

    def xmp(self):
        x = self.c.get_xmp()
        if x is None and 0x02BC in self.exif.ifd["IFD0"]:  # TIFF: XMP nằm trong tag 700
            x = self.exif.ifd["IFD0"][0x02BC].raw
        return x

    def set_tag(self, spec, value):
        grp, tid = resolve_tag(spec, self.exif)
        if tid in (IFD_EXIF, IFD_GPS, IFD_INTEROP) or (grp == "IFD1" and tid in (0x0201, 0x0202)):
            raise ToolError(f"{tag_name(grp, tid)} là con trỏ cấu trúc – tool tự quản lý, không sửa tay.")
        cur = self.exif.ifd[grp].get(tid)
        self.exif.ifd[grp][tid] = build_entry(grp, tid, value, self.E, cur)
        self.exif_dirty = True
        return grp, tid

    def delete_tag(self, spec):
        grp, tid = resolve_tag(spec, self.exif)
        found = self.exif.ifd[grp].pop(tid, None) is not None
        if not found and ":" not in spec:  # thử các nhóm khác
            for g in GROUPS:
                if self.exif.ifd[g].pop(tid, None) is not None:
                    grp, found = g, True
                    break
        self.exif_dirty |= found
        return grp, tid, found

    def to_bytes(self):
        if self.exif_dirty:
            self.c.set_exif(self.exif.to_bytes())
        return self.c.to_bytes()


def probe_pil(data):
    info = {}
    try:
        with Image.open(io.BytesIO(data)) as im:
            info = {"format": im.format, "mode": im.mode, "size": im.size,
                    "frames": getattr(im, "n_frames", 1), "dpi": im.info.get("dpi"),
                    "progressive": bool(im.info.get("progressive") or im.info.get("progression"))}
    except Exception as ex:
        info["error"] = str(ex)
    return info


def verify_bytes(new):
    try:
        c = open_container(new)
        raw = c.get_exif()
        if raw:
            ExifData.parse(raw)
        with Image.open(io.BytesIO(new)) as im:
            im.load()
    except Exception as ex:
        raise ToolError(f"Kiểm tra file sau khi sửa thất bại → KHÔNG lưu. Chi tiết: {ex}")


def unique_path(p):
    if not p.exists():
        return p
    i = 2
    while True:
        q = p.with_name(f"{p.stem}_{i}{p.suffix}")
        if not q.exists():
            return q
        i += 1


def save_meta(m, output=None, inplace=False, backup=True):
    if not m.writable:
        m.c._ro()
    had_thumb = m.exif.thumbnail is not None
    new = m.to_bytes()
    if new == m.data:
        print(col("  • Không có thay đổi nào – không ghi file.", DIM))
        return m.path
    src = m.path
    if output and Path(output).resolve() == src.resolve():
        inplace = True
    if inplace:
        dst = src
    elif output:
        dst = Path(output)
    else:
        dst = unique_path(src.with_name(f"{src.stem}_edited{src.suffix}"))
    verify_bytes(new)
    st = src.stat()
    if inplace and backup:
        bak = src.with_name(src.name + ".bak")
        if not bak.exists():
            shutil.copy2(src, bak)
            print(col(f"  • Đã sao lưu bản gốc: {bak}", DIM))
    tmp = dst.with_name(dst.name + ".tmp~")
    tmp.write_bytes(new)
    os.replace(tmp, dst)
    os.utime(dst, (st.st_atime, st.st_mtime))
    if had_thumb and m.exif_dirty and m.exif.thumbnail is None:
        print(col("  • Thumbnail EXIF đã được loại bỏ.", DIM))
    print(col("  ✔ Đã lưu: ", GRN, BOLD) + f"{dst}  " +
          col(f"({human_size(len(m.data))} → {human_size(len(new))}, ảnh không bị nén lại)", DIM))
    return dst


# ════════════════════════════════════════════════════════════════════
#  Tiện ích hiển thị
# ════════════════════════════════════════════════════════════════════
def human_size(n):
    if n < 1024:
        return f"{n} B"
    for unit in ("KB", "MB", "GB"):
        n /= 1024
        if n < 1024 or unit == "GB":
            return f"{n:.1f} {unit}"


def fmt_ts(ts):
    return datetime.fromtimestamp(ts).strftime("%d/%m/%Y %H:%M:%S")


def header(title):
    line = "━" * max(4, 64 - len(title))
    print("\n" + col(f"━━ {title} {line}", CYN, BOLD))


def kv(key, value, w=30):
    print(f"  {col(str(key).ljust(w), BLU)} {value}")


def file_info(m):
    st = m.path.stat()
    return {
        "path": str(m.path.resolve()), "name": m.path.name, "size": len(m.data),
        "md5": hashlib.md5(m.data).hexdigest(), "sha256": hashlib.sha256(m.data).hexdigest(),
        "modified": fmt_ts(st.st_mtime), "created": fmt_ts(st.st_ctime), "accessed": fmt_ts(st.st_atime),
        "real_format": m.fmt, "extension": m.path.suffix.lower(),
    }


EXT_FORMAT = {".jpg": "JPEG", ".jpeg": "JPEG", ".jfif": "JPEG", ".jpe": "JPEG", ".png": "PNG", ".webp": "WEBP",
              ".tif": "TIFF", ".tiff": "TIFF", ".heic": "HEIF", ".heif": "HEIF", ".gif": "GIF", ".bmp": "BMP"}


def gps_info(ex):
    g = ex.ifd["GPS"]
    if 2 not in g or 4 not in g:
        return None
    try:
        lat = dms_to_deg(ex.val("GPS", 2), ex.val("GPS", 1))
        lon = dms_to_deg(ex.val("GPS", 4), ex.val("GPS", 3))
    except Exception:
        return None
    if lat != lat or lon != lon:
        return None
    alt = None
    if 6 in g:
        try:
            alt = float(ex.val("GPS", 6))
            ref = ex.val("GPS", 5)
            if (ref[0] if isinstance(ref, bytes) and ref else ref) == 1:
                alt = -alt
        except Exception:
            alt = None
    return {"lat": round(lat, 7), "lon": round(lon, 7), "alt": alt,
            "maps": f"https://www.google.com/maps?q={lat:.6f},{lon:.6f}"}


def thumb_size(data):
    try:
        with Image.open(io.BytesIO(data)) as t:
            return t.size
    except Exception:
        return None


# ════════════════════════════════════════════════════════════════════
#  Lệnh: view
# ════════════════════════════════════════════════════════════════════
def show_view(m, full=False, raw_xmp=False, verbose=False):
    fi = file_info(m)
    header(f"TỆP · {m.path.name}")
    kv("Đường dẫn", fi["path"])
    kv("Dung lượng", f"{human_size(fi['size'])} ({fi['size']:,} bytes)")
    ext_fmt = EXT_FORMAT.get(fi["extension"])
    fmt_txt = m.fmt + ("" if not ext_fmt or ext_fmt == m.fmt else col(f"  ⚠ đuôi {fi['extension']} không khớp!", YEL))
    kv("Định dạng thật", fmt_txt + ("" if m.writable else col("  (chỉ đọc)", DIM)))
    kv("Ngày sửa file", fi["modified"])
    kv("Ngày tạo file", fi["created"])
    kv("MD5", fi["md5"])
    kv("SHA-256", fi["sha256"])

    header("ẢNH")
    p = m.pil
    if "error" in p:
        kv("Lỗi giải mã", col(p["error"], RED))
    else:
        w, h = p["size"]
        kv("Kích thước", f"{w} × {h} px  ({w * h / 1e6:.2f} MP)")
        kv("Chế độ màu", p["mode"])
        if p.get("dpi"):
            kv("DPI", " × ".join(f"{float(x):g}" for x in p["dpi"]))
        if p.get("frames", 1) > 1:
            kv("Số frame", p["frames"])
        if p.get("progressive"):
            kv("Progressive", "Có")

    st = m.c.structure()
    if st:
        header("CẤU TRÚC FILE")
        for label, size in st:
            kv(label, col(human_size(size), DIM), 44)

    ex = m.exif
    for g in GROUPS:
        entries = ex.ifd[g]
        if not entries:
            continue
        header(f"{GROUP_LABEL[g]}  [{len(entries)} trường]")
        for tid in sorted(entries):
            e = entries[tid]
            val = fmt_value(g, tid, e, ex.endian, full)
            extra = col(f"  [{TYPE_NAME.get(e.type)}×{e.count}]", DIM) if verbose else ""
            print(f"  {col(tag_name(g, tid).ljust(28), BLU)} {col(f'0x{tid:04X}', DIM)}  {val}{extra}")
    if ex.thumbnail:
        sz = thumb_size(ex.thumbnail)
        kv("  ↳ Thumbnail nhúng", f"{human_size(len(ex.thumbnail))}" + (f", {sz[0]}×{sz[1]} px" if sz else ""))
    if ex.is_empty():
        header("EXIF")
        print(col("  (không có dữ liệu EXIF)", DIM))
    for w in ex.warnings:
        print(col(f"  ⚠ {w}", YEL))

    gi = gps_info(ex)
    if gi:
        header("VỊ TRÍ GPS")
        kv("Toạ độ", f"{gi['lat']:.6f}, {gi['lon']:.6f}")
        if gi["alt"] is not None:
            kv("Độ cao", f"{gi['alt']:.1f} m")
        kv("Bản đồ", gi["maps"])

    x = m.xmp()
    if x:
        header(f"XMP  [{human_size(len(x))}]")
        if raw_xmp:
            print(x.decode("utf-8", "replace"))
        else:
            try:
                items = xmp_items(x)
                for k, v in items:
                    if not full and len(v) > 160:
                        v = v[:157] + "…"
                    kv(k, v, 34)
                if not items:
                    print(col("  (XMP rỗng)", DIM))
            except Exception as err:
                print(col(f"  Không phân tích được XMP ({err}). Dùng --raw-xmp để xem thô.", YEL))

    ip = m.c.iptc()
    if ip:
        header(f"IPTC  [{len(ip)} trường]")
        for k, v in ip:
            kv(k, v)

    icc = m.c.get_icc()
    if icc:
        header("ICC PROFILE")
        kv("Mô tả", icc_description(icc))
        kv("Dung lượng", human_size(len(icc)))

    cm = m.c.get_comment()
    if cm and m.fmt != "PNG":
        header("COMMENT")
        print("  " + cm.replace("\n", "\n  "))

    tx = m.c.texts() if m.fmt == "PNG" else []
    if tx:
        header(f"PNG TEXT  [{len(tx)} chunk]")
        for k, v, t in tx:
            vv = v if full or len(v) <= 300 else v[:297] + "…"
            kv(f"{k} ({t})", vv.replace("\n", "\n" + " " * 33))

    if m.c.has_c2pa():
        header("CONTENT CREDENTIALS")
        print("  Có dữ liệu C2PA (chứng thực nguồn gốc / lịch sử chỉnh sửa).")
    total = ex.count() + (len(xmp_items_safe(x)) if x else 0) + len(ip) + len(tx)
    print("\n" + col(f"  Tổng cộng ≈ {total} trường metadata.", DIM))


def xmp_items_safe(x):
    try:
        return xmp_items(x)
    except Exception:
        return []


def collect_json(m):
    ex = m.exif
    out = {
        "_huong_dan": "Sửa giá trị trong 'exif' rồi chạy: img_meta.py apply ANH FILE.json  "
                      "(xoá dòng hoặc đặt null = xoá tag; số hữu tỉ ghi 'tử/mẫu'; bytes ghi 'hex:...')",
        "file": file_info(m),
        "image": {k: v for k, v in m.pil.items()},
        "exif": {g: {tag_name(g, t): json_value(g, t, e, ex.endian) for t, e in sorted(ex.ifd[g].items())}
                 for g in ("IFD0", "Exif", "GPS", "Interop")},
        "exif_thumbnail": {"present": ex.thumbnail is not None,
                           "bytes": len(ex.thumbnail) if ex.thumbnail else 0},
        "gps_decimal": gps_info(ex),
        "xmp": (m.xmp() or b"").decode("utf-8", "replace") or None,
        "iptc": [list(i) for i in m.c.iptc()],
        "icc": ({"description": icc_description(m.c.get_icc()), "bytes": len(m.c.get_icc())}
                if m.c.get_icc() else None),
        "comment": m.c.get_comment() if m.fmt != "PNG" else None,
    }
    if m.fmt == "PNG":
        out["text_chunks"] = {k: v for k, v, _ in m.c.texts()}
    if ex.warnings:
        out["warnings"] = ex.warnings
    return out


def cmd_view(a):
    for i, p in enumerate(expand_paths(a.images)):
        m = ImageMeta(p)
        if a.json:
            print(json.dumps(collect_json(m), ensure_ascii=False, indent=2, default=str))
        else:
            if i:
                print("\n" + col("═" * 70, MAG))
            show_view(m, full=a.full, raw_xmp=a.raw_xmp, verbose=a.verbose)


# ════════════════════════════════════════════════════════════════════
#  Lệnh: check (kiểm tra riêng tư / toàn vẹn)
# ════════════════════════════════════════════════════════════════════
LEVEL_STYLE = {"CAO": (RED, "●"), "TRUNG BÌNH": (YEL, "●"), "THẤP": (BLU, "●"), "THÔNG TIN": (DIM, "○"),
               "OK": (GRN, "✔")}


def audit(m):
    priv, integ = [], []
    ex = m.exif

    def v(g, t):
        return ex.val(g, t)

    def s(g, t):
        e = ex.ifd[g].get(t)
        return fmt_value(g, t, e, ex.endian) if e is not None else None

    # ---- Quyền riêng tư ----
    gi = gps_info(ex)
    if gi:
        priv.append(("CAO", "Ảnh chứa vị trí GPS chính xác", f"{gi['lat']:.6f}, {gi['lon']:.6f} → {gi['maps']}"))
    elif ex.ifd["GPS"]:
        priv.append(("TRUNG BÌNH", "Có khối GPS (không đủ toạ độ)",
                     ", ".join(tag_name("GPS", t) for t in ex.ifd["GPS"])))
    for g, t, lvl in (("Exif", 0xA431, "TRUNG BÌNH"), ("Exif", 0xA435, "TRUNG BÌNH"),
                      ("Exif", 0xA430, "TRUNG BÌNH"), ("Exif", 0xA420, "THẤP"),
                      ("IFD0", 0x013B, "THẤP"), ("IFD0", 0x9C9D, "THẤP"), ("IFD0", 0x8298, "THẤP"),
                      ("IFD0", 0x013C, "THẤP")):
        if t in ex.ifd[g]:
            priv.append((lvl, tag_name(g, t), s(g, t)))
    dev = [s("IFD0", 0x010F), s("IFD0", 0x0110), s("Exif", 0xA434)]
    if any(dev):
        priv.append(("THẤP", "Thông tin thiết bị chụp", " · ".join(d for d in dev if d)))
    if ex.thumbnail:
        priv.append(("TRUNG BÌNH", "Có thumbnail nhúng trong EXIF",
                     "Có thể còn giữ nội dung TRƯỚC khi cắt/chỉnh sửa. Xem bằng lệnh: thumb"))
    if 0x927C in ex.ifd["Exif"]:
        priv.append(("THẤP", "Có MakerNote của hãng",
                     f"{len(ex.ifd['Exif'][0x927C].raw):,} bytes – thường chứa serial, cài đặt máy"))
    x = m.xmp()
    xtxt = x.decode("utf-8", "replace") if x else ""
    if x:
        hist = any(k in xtxt for k in ("xmpMM:History", "stEvt:", "OriginalDocumentID", "photoshop:DocumentAncestors"))
        priv.append(("TRUNG BÌNH" if hist else "THẤP",
                     "XMP chứa lịch sử chỉnh sửa / ID tài liệu gốc" if hist else "Có dữ liệu XMP",
                     f"{human_size(len(x))}"))
    ip = m.c.iptc()
    if ip:
        priv.append(("THẤP", "Có dữ liệu IPTC", ", ".join(sorted({k for k, _ in ip}))))
    cm = m.c.get_comment()
    if cm and m.fmt != "PNG":
        priv.append(("THẤP", "Có comment", cm[:120]))
    tx = m.c.texts() if m.fmt == "PNG" else []
    if tx:
        priv.append(("THẤP", "Có PNG text chunk", ", ".join(k for k, _, _ in tx)))

    # ---- Toàn vẹn / dấu hiệu chỉnh sửa ----
    sw = " ".join(str(z) for z in (v("IFD0", 0x0131), v("IFD0", 0x013C)) if z)
    xmp_tool = re.search(r"CreatorTool(?:>|=\")([^<\"]+)", xtxt)
    sw_all = (sw + " " + (xmp_tool.group(1) if xmp_tool else "")).strip()
    hits = [k for k in EDIT_SOFTWARE if k in sw_all.lower()]
    if hits:
        integ.append(("TRUNG BÌNH", "Đã qua phần mềm chỉnh sửa ảnh", sw_all))
    elif sw_all:
        integ.append(("THÔNG TIN", "Phần mềm ghi file", sw_all))
    ai_src = (sw_all + " " + xtxt + " " + " ".join(f"{k} {vv}" for k, vv, _ in tx)).lower()
    ai_hits = [k for k in AI_HINTS if k in ai_src]
    if any(k.lower() in ("parameters", "prompt", "workflow", "dream", "sd-metadata") for k, _, _ in tx):
        ai_hits.append("PNG text kiểu Stable Diffusion/ComfyUI")
    if ai_hits:
        integ.append(("CAO", "Dấu hiệu ảnh do AI tạo / chỉnh sửa", ", ".join(sorted(set(ai_hits)))))
    if m.c.has_c2pa():
        integ.append(("THÔNG TIN", "Có Content Credentials (C2PA)", "Chứng thực nguồn gốc – có thể ghi lại lịch sử chỉnh sửa"))

    now = datetime.now()
    dates = {}
    for g, t in (("IFD0", 0x0132), ("Exif", 0x9003), ("Exif", 0x9004)):
        raw = v(g, t)
        if raw is None:
            continue
        d = parse_exif_date(raw)
        name = tag_name(g, t)
        if d is None:
            integ.append(("TRUNG BÌNH", f"{name} sai định dạng", repr(raw)))
            continue
        dates[name] = d
        if d > now + timedelta(days=1):
            integ.append(("TRUNG BÌNH", f"{name} nằm ở tương lai", d.strftime("%d/%m/%Y %H:%M:%S")))
        if d.year < 1990:
            integ.append(("THẤP", f"{name} quá cũ (có thể đồng hồ máy chưa cài)", d.strftime("%d/%m/%Y")))
    if "DateTime" in dates and "DateTimeOriginal" in dates:
        diff = abs((dates["DateTime"] - dates["DateTimeOriginal"]).total_seconds())
        if diff > 60:
            integ.append(("TRUNG BÌNH", "Ngày sửa khác ngày chụp → file đã được lưu lại sau khi chụp",
                          f"Chụp {dates['DateTimeOriginal']:%d/%m/%Y %H:%M:%S} · Sửa {dates['DateTime']:%d/%m/%Y %H:%M:%S}"))
    if "DateTimeOriginal" in dates and "DateTimeDigitized" in dates and \
            abs((dates["DateTimeOriginal"] - dates["DateTimeDigitized"]).total_seconds()) > 60:
        integ.append(("THẤP", "DateTimeOriginal ≠ DateTimeDigitized", "Có thể đã bị sửa ngày chụp"))
    if any(dev) and "DateTimeOriginal" not in dates:
        integ.append(("THẤP", "Có thông tin máy ảnh nhưng thiếu ngày chụp", "EXIF có thể đã bị xoá một phần"))

    size = m.pil.get("size")
    ew, eh = v("Exif", 0xA002), v("Exif", 0xA003)
    if size and isinstance(ew, int) and isinstance(eh, int) and ew and eh:
        if (ew, eh) != tuple(size) and (eh, ew) != tuple(size):
            integ.append(("TRUNG BÌNH", "Kích thước EXIF khác kích thước thật → ảnh đã bị cắt/resize",
                          f"EXIF {ew}×{eh} · Thật {size[0]}×{size[1]}"))
    if ex.thumbnail and size:
        ts = thumb_size(ex.thumbnail)
        if ts:
            r1, r2 = size[0] / size[1], ts[0] / ts[1]
            if abs(r1 - r2) > 0.05 and abs(r1 - 1 / r2) > 0.05:
                integ.append(("CAO", "Tỉ lệ thumbnail khác ảnh chính → ảnh đã bị cắt sau khi chụp",
                              f"Thumbnail {ts[0]}×{ts[1]} · Ảnh {size[0]}×{size[1]}"))
    o = v("IFD0", 0x0112)
    if isinstance(o, int) and o != 1:
        integ.append(("THÔNG TIN", "Ảnh có cờ xoay (Orientation)", s("IFD0", 0x0112)))
    tr = m.c.trailing()
    if tr:
        integ.append(("TRUNG BÌNH", "Có dữ liệu nằm sau phần kết thúc ảnh",
                      f"{tr:,} bytes – có thể là ảnh phụ (MPF/depth map) hoặc dữ liệu bị giấu"))
    ext_fmt = EXT_FORMAT.get(m.path.suffix.lower())
    if ext_fmt and ext_fmt != m.fmt:
        integ.append(("TRUNG BÌNH", "Đuôi file không khớp định dạng thật", f"{m.path.suffix} nhưng thực chất là {m.fmt}"))
    if "error" in m.pil:
        integ.append(("CAO", "Ảnh lỗi / không giải mã được", m.pil["error"]))
    for w in ex.warnings:
        integ.append(("TRUNG BÌNH", "Cấu trúc EXIF bất thường", w))
    if ex.is_empty() and not x and not ip and not tx:
        integ.append(("THÔNG TIN", "Ảnh gần như không có metadata",
                      "Có thể đã bị xoá, là ảnh chụp màn hình, hoặc tải về từ mạng xã hội"))
    return priv, integ


def print_findings(title, items, ok_msg):
    header(title)
    if not items:
        print(f"  {col('✔', GRN)} {ok_msg}")
        return
    order = list(LEVEL_STYLE)
    for lvl, t, d in sorted(items, key=lambda z: order.index(z[0])):
        c, dot = LEVEL_STYLE[lvl]
        print(f"  {col(dot, c)} {col(f'[{lvl}]', c, BOLD)} {t}")
        if d:
            print(f"      {col(d, DIM)}")


def cmd_check(a):
    for i, p in enumerate(expand_paths(a.images)):
        m = ImageMeta(p)
        if i:
            print("\n" + col("═" * 70, MAG))
        print(col(f"\n🔍 KIỂM TRA: {m.path.name}", BOLD) + col(f"  ({m.fmt}, {human_size(len(m.data))})", DIM))
        priv, integ = audit(m)
        print_findings("QUYỀN RIÊNG TƯ", priv, "Không thấy thông tin nhạy cảm.")
        print_findings("TOÀN VẸN / DẤU HIỆU CHỈNH SỬA", integ, "Không thấy dấu hiệu bất thường.")
        score = max(0, 100 - sum({"CAO": 35, "TRUNG BÌNH": 15, "THẤP": 5}.get(l, 0) for l, _, _ in priv))
        c = GRN if score >= 80 else YEL if score >= 50 else RED
        print("\n  " + col(f"Điểm riêng tư: {score}/100", c, BOLD) +
              (col("   → Gợi ý: chạy 'strip' để xoá metadata trước khi chia sẻ.", DIM) if score < 80 else ""))


# ════════════════════════════════════════════════════════════════════
#  Các lệnh sửa
# ════════════════════════════════════════════════════════════════════
def _show_set(m, grp, tid):
    e = m.exif.ifd[grp][tid]
    print(f"  {col('✎', YEL)} {grp}:{tag_name(grp, tid)} = {fmt_value(grp, tid, e, m.E)}")


def need_write(m):
    if not m.writable:
        m.c._ro()


def cmd_set(a):
    m = ImageMeta(a.image)
    need_write(m)
    if not a.pairs:
        raise ToolError("Thiếu TAG=GIÁ_TRỊ. Ví dụ: set anh.jpg Artist=\"Phi\"")
    pairs = []
    for item in a.pairs:  # kiểm tra toàn bộ trước khi sửa
        if "=" not in item:
            raise ToolError(f"Sai cú pháp '{item}'. Dùng TAG=GIÁ_TRỊ")
        k, val = item.split("=", 1)
        resolve_tag(k, m.exif)
        pairs.append((k, val))
    non_ascii = False
    for k, val in pairs:
        grp, tid = m.set_tag(k, val)
        _show_set(m, grp, tid)
        non_ascii |= m.exif.ifd[grp][tid].type == 2 and not val.isascii()
    if non_ascii:
        print(col("  • Trường ASCII được ghi UTF-8 (exiftool, Lightroom, điện thoại đọc đúng). "
                  "Để Windows Explorer hiện tiếng Việt, dùng thêm XPTitle / XPAuthor / XPComment.", DIM))
    return save_meta(m, a.output, a.inplace, not a.no_backup)


def cmd_delete(a):
    m = ImageMeta(a.image)
    need_write(m)
    for spec in a.tags:  # kiểm tra toàn bộ trước khi xoá
        resolve_tag(spec, m.exif)
    for spec in a.tags:
        grp, tid, ok = m.delete_tag(spec)
        if ok:
            print(f"  {col('✖', RED)} Đã xoá {grp}:{tag_name(grp, tid)}")
        else:
            print(col(f"  • {tag_name(grp, tid)} không tồn tại – bỏ qua", DIM))
    return save_meta(m, a.output, a.inplace, not a.no_backup)


def cmd_gps(a):
    m = ImageMeta(a.image)
    if a.remove or a.coords or a.lat is not None:
        need_write(m)
    if a.remove:
        n = len(m.exif.ifd["GPS"])
        m.exif.ifd["GPS"] = {}
        m.exif_dirty = n > 0
        print(f"  {col('✖', RED)} Đã xoá {n} trường GPS")
        return save_meta(m, a.output, a.inplace, not a.no_backup)
    lat, lon = a.lat, a.lon
    if a.coords:
        try:
            parts = [float(x) for x in re.split(r"[,\s]+", a.coords.strip()) if x]
            lat, lon = parts[0], parts[1]
            if len(parts) > 2 and a.alt is None:
                a.alt = parts[2]
        except (ValueError, IndexError):
            raise ToolError("Toạ độ dạng 'vĩ_độ,kinh_độ', ví dụ 21.0285,105.8542")
    if lat is None or lon is None:
        gi = gps_info(m.exif)
        print(f"  Vị trí hiện tại: {gi['lat']}, {gi['lon']} → {gi['maps']}" if gi else "  Ảnh không có GPS.")
        return None
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise ToolError("Vĩ độ phải trong [-90, 90], kinh độ trong [-180, 180].")
    E, g = m.E, m.exif.ifd["GPS"]
    g[0] = make_entry(1, bytes((2, 3, 0, 0)), E)
    g[1] = make_entry(2, "N" if lat >= 0 else "S", E)
    g[2] = make_entry(5, deg_to_dms(lat), E)
    g[3] = make_entry(2, "E" if lon >= 0 else "W", E)
    g[4] = make_entry(5, deg_to_dms(lon), E)
    if a.alt is not None:
        g[5] = make_entry(1, 0 if a.alt >= 0 else 1, E)
        g[6] = make_entry(5, Rat(round(abs(a.alt) * 100), 100), E)
    g.setdefault(18, make_entry(2, "WGS-84", E))
    m.exif_dirty = True
    print(f"  {col('📍', GRN)} GPS = {lat:.6f}, {lon:.6f}" + (f", cao {a.alt} m" if a.alt is not None else ""))
    return save_meta(m, a.output, a.inplace, not a.no_backup)


DATE_TARGETS = {"modified": [("IFD0", 0x0132, 0x9010)], "original": [("Exif", 0x9003, 0x9011)],
                "digitized": [("Exif", 0x9004, 0x9012)]}
DATE_TARGETS["all"] = DATE_TARGETS["modified"] + DATE_TARGETS["original"] + DATE_TARGETS["digitized"]


def parse_user_date(s):
    s = s.strip()
    if s.lower() in ("now", "nay", "bây giờ", "bay gio"):
        return datetime.now().replace(microsecond=0)
    for f in ("%d/%m/%Y %H:%M:%S", "%d/%m/%Y %H:%M", "%d/%m/%Y", "%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S",
              "%Y-%m-%d %H:%M", "%Y-%m-%d", "%Y:%m:%d %H:%M:%S", "%d-%m-%Y %H:%M:%S", "%d-%m-%Y"):
        try:
            return datetime.strptime(s, f)
        except ValueError:
            pass
    raise ToolError(f"Không hiểu ngày '{s}'. Dùng dạng DD/MM/YYYY HH:MM[:SS] hoặc YYYY-MM-DD HH:MM:SS")


def parse_shift(s):
    mt = re.fullmatch(r"\s*([+-])?\s*(?:(\d+)\s*d)?\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?\s*(?:(\d+)\s*s)?\s*", s, re.I)
    if not mt or not any(mt.groups()[1:]):
        raise ToolError("Độ lệch dạng +1d2h30m10s, -7h, +90m …")
    d, h, mi, se = (int(x or 0) for x in mt.groups()[1:])
    delta = timedelta(days=d, hours=h, minutes=mi, seconds=se)
    return -delta if mt.group(1) == "-" else delta


def cmd_date(a):
    m = ImageMeta(a.image)
    targets = DATE_TARGETS[a.which]
    E = m.E
    if not (a.value or a.shift or a.offset):
        for g, t, ot in DATE_TARGETS["all"]:
            d = parse_exif_date(m.exif.val(g, t))
            off = m.exif.val("Exif", ot)
            kv(tag_name(g, t), (d.strftime("%d/%m/%Y %H:%M:%S") if d else col("(không có)", DIM))
               + (f"  {off}" if off else ""))
        return None
    need_write(m)
    if a.value:
        dt = parse_user_date(a.value)
        for g, t, _ in targets:
            m.exif.ifd[g][t] = make_entry(2, dt.strftime("%Y:%m:%d %H:%M:%S"), E)
            print(f"  {col('✎', YEL)} {tag_name(g, t)} = {dt:%d/%m/%Y %H:%M:%S}")
    if a.shift:
        delta = parse_shift(a.shift)
        for g, t, _ in targets:
            d = parse_exif_date(m.exif.val(g, t))
            if not d:
                print(col(f"  • {tag_name(g, t)} không có – bỏ qua", DIM))
                continue
            nd = d + delta
            m.exif.ifd[g][t] = make_entry(2, nd.strftime("%Y:%m:%d %H:%M:%S"), E)
            print(f"  {col('⏱', YEL)} {tag_name(g, t)}: {d:%d/%m/%Y %H:%M:%S} → {nd:%d/%m/%Y %H:%M:%S}")
    if a.offset:
        if not re.fullmatch(r"[+-]\d{2}:\d{2}", a.offset):
            raise ToolError("Múi giờ dạng +07:00 / -05:00")
        for _, _, ot in targets:
            m.exif.ifd["Exif"][ot] = make_entry(2, a.offset, E)
        print(f"  {col('✎', YEL)} OffsetTime = {a.offset}")
    m.exif_dirty = True
    dst = save_meta(m, a.output, a.inplace, not a.no_backup)
    if a.file_time and dst:
        d = None
        for g, t in (("Exif", 0x9003), ("IFD0", 0x0132), ("Exif", 0x9004)):
            d = d or parse_exif_date(m.exif.val(g, t))
        if d:
            ts = d.timestamp()
            os.utime(dst, (ts, ts))
            print(col(f"  • Ngày sửa của file = {d:%d/%m/%Y %H:%M:%S}", DIM))
    return dst


def cmd_comment(a):
    m = ImageMeta(a.image)
    if not a.remove and a.text is None:
        cur = m.c.get_comment() if m.fmt != "WEBP" else (
            decode_user_comment(m.exif.val("Exif", TAG_USERCOMMENT), m.E) if TAG_USERCOMMENT in m.exif.ifd["Exif"] else None)
        print(f"  Comment hiện tại: {cur!r}" if cur else "  Ảnh không có comment.")
        return None
    need_write(m)
    text = None if a.remove else a.text
    if m.fmt == "WEBP":  # WEBP không có comment riêng → dùng EXIF UserComment
        if text is None:
            m.exif.ifd["Exif"].pop(TAG_USERCOMMENT, None)
        else:
            m.set_tag("UserComment", text)
        m.exif_dirty = True
        print(col("  • WEBP: ghi vào EXIF UserComment", DIM))
    else:
        m.c.set_comment(text)
    print(f"  {col('✎', YEL)} Comment = {text!r}" if text is not None else f"  {col('✖', RED)} Đã xoá comment")
    return save_meta(m, a.output, a.inplace, not a.no_backup)


def cmd_xmp(a):
    m = ImageMeta(a.image)
    if a.export:
        x = m.xmp()
        if not x:
            raise ToolError("Ảnh không có XMP.")
        Path(a.export).write_bytes(x)
        print(f"  ✔ Đã xuất XMP ra {a.export}")
        return None
    if a.remove or a.import_file:
        need_write(m)
    if a.remove:
        m.c.set_xmp(None)
        print(f"  {col('✖', RED)} Đã xoá XMP")
        return save_meta(m, a.output, a.inplace, not a.no_backup)
    if a.import_file:
        x = Path(a.import_file).read_bytes()
        try:
            import xml.etree.ElementTree as ET
            ET.fromstring(x.decode("utf-8").strip())
        except Exception as ex:
            raise ToolError(f"File XMP không phải XML hợp lệ: {ex}")
        m.c.set_xmp(x)
        print(f"  {col('✎', YEL)} Đã nạp XMP từ {a.import_file} ({human_size(len(x))})")
        return save_meta(m, a.output, a.inplace, not a.no_backup)
    x = m.xmp()
    print(x.decode("utf-8", "replace") if x else "  Ảnh không có XMP.")
    return None


def strip_one(m, remove_icc=False, remove_orientation=False):
    orient = m.exif.ifd["IFD0"].get(0x0112)
    removed = m.c.strip(keep_icc=not remove_icc)
    kept = []
    if orient is not None and not remove_orientation and decode_entry(orient, m.E) not in (1, None):
        ed = ExifData(m.E)
        ed.ifd["IFD0"][0x0112] = orient
        m.c.set_exif(ed.to_bytes())
        kept.append("Orientation")
    if not remove_icc and m.c.get_icc():
        kept.append("ICC profile")
    return removed, kept


def cmd_strip(a):
    last = None
    for p in expand_paths(a.images):
        m = ImageMeta(p)
        need_write(m)
        print(col(f"\n🧹 {m.path.name}", BOLD))
        removed, kept = strip_one(m, a.remove_icc, a.remove_orientation)
        for r in removed:
            print(f"  {col('✖', RED)} {r}")
        if not removed:
            print(col("  • Không có metadata để xoá", DIM))
        if kept:
            print(col(f"  • Giữ lại (cần để hiển thị đúng): {', '.join(kept)}", DIM))
        out = a.output if a.output and len(a.images) == 1 else None
        last = save_meta(m, out, a.inplace, not a.no_backup)
    return last


def cmd_export(a):
    m = ImageMeta(a.image)
    out = Path(a.out) if a.out else m.path.with_name(m.path.stem + ".meta.json")
    out.write_text(json.dumps(collect_json(m), ensure_ascii=False, indent=2, default=str), encoding="utf-8")
    print(f"  ✔ Đã xuất metadata ra: {out}")
    print(col("    Sửa file này rồi chạy lệnh 'apply' để ghi ngược vào ảnh.", DIM))
    return None


def cmd_apply(a):
    m = ImageMeta(a.image)
    need_write(m)
    try:
        d = json.loads(Path(a.json_file).read_text(encoding="utf-8-sig"))
    except json.JSONDecodeError as ex:
        raise ToolError(f"File JSON lỗi: {ex}")
    exj = d.get("exif")
    if isinstance(exj, dict):
        new = m.exif.copy()
        if not a.merge:  # đồng bộ hoàn toàn: tag không có trong JSON sẽ bị xoá
            for g in ("IFD0", "Exif", "GPS", "Interop"):
                new.ifd[g] = {}
        if (d.get("exif_thumbnail") or {}).get("present") is False:
            new.thumbnail = None
            new.ifd["IFD1"] = {}
        for g in ("IFD0", "Exif", "GPS", "Interop"):
            for name, val in (exj.get(g) or {}).items():
                g2, tid = resolve_tag(f"{g}:{name}")
                if val is None:
                    new.ifd[g2].pop(tid, None)
                    continue
                cur = m.exif.ifd[g2].get(tid)
                if cur is not None and json_value(g2, tid, cur, m.E) == val:
                    new.ifd[g2][tid] = cur  # giá trị không đổi → giữ nguyên bản gốc
                    continue
                new.ifd[g2][tid] = build_entry(g2, tid, val, m.E, cur)
        add = chg = rem = 0
        for g in GROUPS:
            old, nw = m.exif.ifd[g], new.ifd[g]
            for t in set(old) | set(nw):
                if t not in old:
                    add += 1
                    print(f"  {col('+', GRN)} {g}:{tag_name(g, t)} = {fmt_value(g, t, nw[t], m.E)}")
                elif t not in nw:
                    rem += 1
                    print(f"  {col('−', RED)} {g}:{tag_name(g, t)}")
                elif (old[t].type, old[t].raw) != (nw[t].type, nw[t].raw):
                    chg += 1
                    print(f"  {col('~', YEL)} {g}:{tag_name(g, t)}: {fmt_value(g, t, old[t], m.E)} → "
                          f"{fmt_value(g, t, nw[t], m.E)}")
        print(col(f"  EXIF: +{add} thêm, ~{chg} sửa, −{rem} xoá", DIM))
        if add or chg or rem or (m.exif.thumbnail and not new.thumbnail):
            m.exif, m.exif_dirty = new, True
    if "xmp" in d and m.writable:
        cur = (m.c.get_xmp() or b"").decode("utf-8", "replace") or None
        if d["xmp"] != cur:
            m.c.set_xmp(d["xmp"].encode("utf-8") if d["xmp"] else None)
            print(f"  {col('~', YEL)} XMP đã cập nhật")
    if "comment" in d and m.fmt == "JPEG" and d["comment"] != m.c.get_comment():
        m.c.set_comment(d["comment"] or None)
        print(f"  {col('~', YEL)} Comment = {d['comment']!r}")
    if isinstance(d.get("text_chunks"), dict) and m.fmt == "PNG":
        cur = {k: v for k, v, _ in m.c.texts()}
        for k in cur:
            if k not in d["text_chunks"]:
                m.c.set_text(k, None)
                print(f"  {col('−', RED)} PNG text '{k}'")
        for k, v in d["text_chunks"].items():
            if cur.get(k) != v:
                m.c.set_text(k, None if v is None else str(v))
                print(f"  {col('~', YEL)} PNG text '{k}'")
    return save_meta(m, a.output, a.inplace, not a.no_backup)


def cmd_thumb(a):
    m = ImageMeta(a.image)
    t = m.exif.thumbnail
    if not t:
        print("  Ảnh không có thumbnail EXIF.")
        return None
    out = Path(a.out) if a.out else unique_path(m.path.with_name(m.path.stem + "_thumb.jpg"))
    out.write_bytes(t)
    sz = thumb_size(t)
    print(f"  ✔ Đã lưu thumbnail: {out}" + (f"  ({sz[0]}×{sz[1]} px)" if sz else ""))
    return None


def cmd_tags(a):
    flt = (a.filter or "").lower()
    common = {(g, t) for g in ("IFD0", "Exif", "GPS") for t in KNOWN_TYPES[g]}
    for g, table in (("IFD0 / Exif", {t: tag_name(default_group(t), t) for t in set(ExifTags.TAGS) | set(XP_TAGS)}),
                     ("GPS", ExifTags.GPSTAGS)):
        rows = sorted((n, t) for t, n in table.items() if flt in n.lower())
        if not rows:
            continue
        header(f"{g}  [{len(rows)}]")
        for n, t in rows:
            grp = "GPS" if g == "GPS" else default_group(t)
            star = col("★", YEL) if (grp, t) in common else " "
            ty = KNOWN_TYPES.get(grp, {}).get(t)
            print(f"  {star} {n.ljust(34)} {col(f'0x{t:04X}', DIM)}  {col(TYPE_NAME.get(ty, ''), DIM)}")
    print(col("\n  ★ = tag thường dùng. Có thể chỉ định nhóm: gps:GPSAltitude, exif:0x9003", DIM))


def expand_paths(items):
    out = []
    for it in items:
        it = it.strip().strip('"').strip("'")
        if any(ch in it for ch in "*?["):
            found = sorted(glob.glob(it))
            if not found:
                print(col(f"  • Không có file khớp '{it}'", YEL))
            out += found
        else:
            out.append(it)
    if not out:
        raise ToolError("Không có file nào để xử lý.")
    return out


# ════════════════════════════════════════════════════════════════════
#  Chế độ menu tương tác
# ════════════════════════════════════════════════════════════════════
MENU = [
    ("1", "Xem toàn bộ metadata"), ("2", "Kiểm tra quyền riêng tư / dấu hiệu chỉnh sửa"),
    ("3", "Sửa / thêm tag"), ("4", "Xoá tag"), ("5", "Đặt / xoá vị trí GPS"),
    ("6", "Sửa ngày chụp"), ("7", "Sửa comment"), ("8", "Xoá SẠCH metadata"),
    ("9", "Xuất metadata ra JSON"), ("10", "Nạp metadata từ JSON"), ("11", "Lưu thumbnail EXIF"),
    ("12", "Danh sách tên tag"), ("13", "Chọn ảnh khác"), ("0", "Thoát"),
]


def interactive():
    print(col("╔══════════════════════════════════════════════════════╗", CYN))
    print(col("║        IMG META  ·  Xem & sửa metadata ảnh           ║", CYN, BOLD))
    print(col("╚══════════════════════════════════════════════════════╝", CYN))
    sess = {"path": None, "mode": None}

    def ask(msg):
        return input(col(msg, BOLD)).replace("﻿", "").strip()

    def pick():
        while True:
            p = ask("\nĐường dẫn ảnh (có thể kéo-thả file vào đây): ").strip('"').strip("'").strip()
            if p and Path(p).is_file():
                sess["path"], sess["mode"] = p, None
                return
            print(col("  Không tìm thấy file, thử lại.", RED))

    def wargs(**kw):
        if sess["mode"] is None:
            c = ask("Lưu kết quả: [1] ra file mới *_edited (mặc định)  [2] ghi đè file gốc (có .bak): ")
            sess["mode"] = "inplace" if c == "2" else "new"
        inplace = sess["mode"] in ("inplace", "chain")
        ns = argparse.Namespace(image=sess["path"], output=None, inplace=inplace,
                                no_backup=sess["mode"] == "chain", **kw)
        return ns

    def after(dst):
        if dst and str(dst) != sess["path"]:
            sess["path"] = str(dst)
            sess["mode"] = "chain"  # các lần sửa sau ghi tiếp vào file mới
            print(col(f"  → Đang làm việc trên: {dst}", DIM))

    pick()
    while True:
        print("\n" + col(f"Ảnh: {sess['path']}", MAG))
        for i in range(0, len(MENU), 2):
            row = MENU[i:i + 2]
            print("  " + "".join(f"{col(k.rjust(2), YEL)}. {t:<44}" for k, t in row))
        try:
            c = ask("Chọn: ")
            if c == "0":
                break
            elif c == "1":
                show_view(ImageMeta(sess["path"]))
            elif c == "2":
                cmd_check(argparse.Namespace(images=[sess["path"]]))
            elif c == "3":
                print(col("  Ví dụ: Artist, Copyright, Make, Model, XPTitle, ImageDescription, Rating, Software", DIM))
                pairs = []
                while True:
                    t = ask("  Tên tag (Enter để kết thúc): ")
                    if not t:
                        break
                    pairs.append(f"{t}={ask(f'  Giá trị mới cho {t}: ')}")
                if pairs:
                    after(cmd_set(wargs(pairs=pairs)))
            elif c == "4":
                tags = ask("  Tên các tag cần xoá (cách nhau bởi dấu cách): ").split()
                if tags:
                    after(cmd_delete(wargs(tags=tags)))
            elif c == "5":
                t = ask("  Nhập 'vĩ_độ,kinh_độ[,độ_cao]' hoặc 'xoa' để xoá GPS: ")
                if t.lower() in ("xoa", "xóa", "x", "remove"):
                    after(cmd_gps(wargs(remove=True, coords=None, lat=None, lon=None, alt=None)))
                elif t:
                    after(cmd_gps(wargs(remove=False, coords=t, lat=None, lon=None, alt=None)))
            elif c == "6":
                cmd_date(argparse.Namespace(image=sess["path"], value=None, shift=None, offset=None,
                                            which="all", file_time=False, output=None, inplace=False, no_backup=True))
                t = ask("  Ngày mới (DD/MM/YYYY HH:MM) hoặc độ lệch (+7h, -1d…): ")
                if t:
                    is_shift = t[0] in "+-"
                    ft = ask("  Đồng bộ ngày sửa của file theo ngày chụp? [c/K]: ").lower() in ("c", "y")
                    after(cmd_date(wargs(value=None if is_shift else t, shift=t if is_shift else None,
                                         offset=None, which="all", file_time=ft)))
            elif c == "7":
                t = ask("  Comment mới (để trống = xoá): ")
                after(cmd_comment(wargs(text=t or None, remove=not t)))
            elif c == "8":
                if ask("  Xoá toàn bộ EXIF/XMP/IPTC/comment? [c/K]: ").lower() in ("c", "y"):
                    ns = wargs(remove_icc=False, remove_orientation=False)
                    ns.images = [sess["path"]]
                    after(cmd_strip(ns))
            elif c == "9":
                out = ask("  File JSON xuất ra (Enter = mặc định): ")
                cmd_export(argparse.Namespace(image=sess["path"], out=out or None))
            elif c == "10":
                f = ask("  Đường dẫn file JSON: ").strip('"')
                if f:
                    after(cmd_apply(wargs(json_file=f, merge=False)))
            elif c == "11":
                cmd_thumb(argparse.Namespace(image=sess["path"], out=None))
            elif c == "12":
                cmd_tags(argparse.Namespace(filter=ask("  Lọc theo tên (Enter = tất cả): ")))
            elif c == "13":
                pick()
            else:
                print(col("  Lựa chọn không hợp lệ.", RED))
        except ToolError as ex:
            print(col(f"  ✖ {ex}", RED))
        except (KeyboardInterrupt, EOFError):
            break
    print("Tạm biệt!")


# ════════════════════════════════════════════════════════════════════
#  CLI
# ════════════════════════════════════════════════════════════════════
def build_parser():
    p = argparse.ArgumentParser(
        prog="img_meta.py", formatter_class=argparse.RawDescriptionHelpFormatter,
        description="Xem, kiểm tra và sửa toàn bộ metadata ảnh (JPEG/PNG/WEBP ghi được; TIFF/HEIC/GIF… chỉ đọc).\n"
                    "Chạy không tham số để vào menu tương tác.",
        epilog=__doc__.split("Ví dụ:", 1)[1] if "Ví dụ:" in __doc__ else "")
    p.add_argument("--version", action="version", version=f"img_meta {VERSION}")
    p.add_argument("--no-color", action="store_true", help="Tắt màu")
    sub = p.add_subparsers(dest="cmd", metavar="LỆNH")

    w = argparse.ArgumentParser(add_help=False)
    w.add_argument("-o", "--output", help="File kết quả (mặc định: <tên>_edited.<đuôi>)")
    w.add_argument("-i", "--inplace", action="store_true", help="Ghi đè file gốc (tự tạo bản .bak)")
    w.add_argument("--no-backup", action="store_true", help="Không tạo .bak khi --inplace")

    s = sub.add_parser("view", help="Xem toàn bộ metadata")
    s.add_argument("images", nargs="+")
    s.add_argument("--json", action="store_true", help="In ra JSON")
    s.add_argument("--full", action="store_true", help="Không rút gọn giá trị dài")
    s.add_argument("--raw-xmp", action="store_true", help="In XMP dạng XML thô")
    s.add_argument("-v", "--verbose", action="store_true", help="Hiện kiểu dữ liệu của tag")
    s.set_defaults(fn=cmd_view)

    s = sub.add_parser("check", help="Kiểm tra quyền riêng tư & dấu hiệu chỉnh sửa")
    s.add_argument("images", nargs="+")
    s.set_defaults(fn=cmd_check)

    s = sub.add_parser("set", parents=[w], help="Sửa/thêm tag EXIF: TAG=GIÁ_TRỊ …")
    s.add_argument("image")
    s.add_argument("pairs", nargs="*", metavar="TAG=GIÁ_TRỊ")
    s.set_defaults(fn=cmd_set)

    s = sub.add_parser("delete", parents=[w], help="Xoá tag EXIF")
    s.add_argument("image")
    s.add_argument("tags", nargs="+", metavar="TAG")
    s.set_defaults(fn=cmd_delete)

    s = sub.add_parser("gps", parents=[w], help="Đặt / xem / xoá vị trí GPS")
    s.add_argument("image")
    s.add_argument("coords", nargs="?", help="'vĩ_độ,kinh_độ[,độ_cao]'")
    s.add_argument("--lat", type=float)
    s.add_argument("--lon", type=float)
    s.add_argument("--alt", type=float, help="Độ cao (m)")
    s.add_argument("--remove", action="store_true", help="Xoá toàn bộ GPS")
    s.set_defaults(fn=cmd_gps)

    s = sub.add_parser("date", parents=[w], help="Xem / đặt / dịch ngày chụp")
    s.add_argument("image")
    s.add_argument("value", nargs="?", help="Ngày mới: 'DD/MM/YYYY HH:MM[:SS]' | 'now'")
    s.add_argument("--shift", help="Dịch thời gian: +7h, -1d, +1d2h30m …")
    s.add_argument("--offset", help="Ghi múi giờ OffsetTime, vd +07:00")
    s.add_argument("--which", choices=["all", "original", "digitized", "modified"], default="all")
    s.add_argument("--file-time", action="store_true", help="Đặt ngày sửa của file = ngày chụp")
    s.set_defaults(fn=cmd_date)

    s = sub.add_parser("comment", parents=[w], help="Xem / sửa / xoá comment")
    s.add_argument("image")
    s.add_argument("text", nargs="?")
    s.add_argument("--remove", action="store_true")
    s.set_defaults(fn=cmd_comment)

    s = sub.add_parser("xmp", parents=[w], help="Xem / xuất / nạp / xoá XMP")
    s.add_argument("image")
    g = s.add_mutually_exclusive_group()
    g.add_argument("--export", metavar="FILE.xml")
    g.add_argument("--import", dest="import_file", metavar="FILE.xml")
    g.add_argument("--remove", action="store_true")
    s.set_defaults(fn=cmd_xmp)

    s = sub.add_parser("strip", parents=[w], help="Xoá sạch metadata (giữ Orientation & ICC để ảnh hiển thị đúng)")
    s.add_argument("images", nargs="+")
    s.add_argument("--remove-icc", action="store_true", help="Xoá cả ICC profile")
    s.add_argument("--remove-orientation", action="store_true", help="Xoá cả cờ xoay")
    s.set_defaults(fn=cmd_strip)

    s = sub.add_parser("export", help="Xuất metadata ra JSON (để sửa rồi apply)")
    s.add_argument("image")
    s.add_argument("out", nargs="?")
    s.set_defaults(fn=cmd_export)

    s = sub.add_parser("apply", parents=[w], help="Ghi metadata từ file JSON vào ảnh")
    s.add_argument("image")
    s.add_argument("json_file", metavar="FILE.json")
    s.add_argument("--merge", action="store_true", help="Chỉ cập nhật tag có trong JSON (không xoá tag khác)")
    s.set_defaults(fn=cmd_apply)

    s = sub.add_parser("thumb", help="Lưu thumbnail nhúng trong EXIF")
    s.add_argument("image")
    s.add_argument("out", nargs="?")
    s.set_defaults(fn=cmd_thumb)

    s = sub.add_parser("tags", help="Liệt kê tên tag EXIF")
    s.add_argument("filter", nargs="?")
    s.set_defaults(fn=cmd_tags)
    return p


def main(argv=None):
    global USE_COLOR
    argv = sys.argv[1:] if argv is None else argv
    if not argv:
        try:
            interactive()
        except (KeyboardInterrupt, EOFError):
            print()
        return 0
    p = build_parser()
    a = p.parse_args(argv)
    if a.no_color:
        USE_COLOR = False
    if not getattr(a, "fn", None):
        p.print_help()
        return 1
    try:
        a.fn(a)
        return 0
    except ToolError as ex:
        print(col(f"✖ {ex}", RED), file=sys.stderr)
        return 2
    except (PermissionError, OSError) as ex:
        print(col(f"✖ Lỗi file: {ex}", RED), file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
