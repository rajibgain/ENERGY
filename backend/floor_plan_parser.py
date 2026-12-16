"""Extract room bounding boxes, names, blocks, and areas from uploaded floor plan images."""

from __future__ import annotations

import io
import json
import os
import re
import subprocess  # nosec B404 - used strictly for local Windows WinRT OCR helper
import tempfile
from typing import Any

import numpy as np
from PIL import Image

_MAX_FLOOR_PLAN_PIXELS = 25_000_000
Image.MAX_IMAGE_PIXELS = _MAX_FLOOR_PLAN_PIXELS

_AREA_SQM_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(?:sq\.?\s*m|sqm|m2|m²)\b", re.IGNORECASE)
_AREA_SQFT_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(?:sq\.?\s*ft|sqft|ft2|ft²)\b", re.IGNORECASE)
_BLOCK_RE = re.compile(
    r"\b(block\s+[a-z0-9-]+|wing\s+[a-z0-9-]+|ground\s+floor|first\s+floor|second\s+floor|floor\s+\d+|[a-z]{2,}[a-z0-9-]*\s+block|[a-z]{2,}[a-z0-9-]*\s+wing)\b",
    re.IGNORECASE,
)

_OCR_POWERSHELL_SCRIPT = r"""
param([string]$ImgPath)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.Streams.RandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Await($op, $resultType) {
  $m = $asTaskGeneric.MakeGenericMethod($resultType)
  $t = $m.Invoke($null, @($op))
  $t.Wait()
  return $t.Result
}

$fs = [System.IO.File]::OpenRead($ImgPath)
try {
  $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($fs)
  $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if ($null -eq $engine) {
    Write-Output '[]'
    exit 0
  }
  $res = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $items = @()
  foreach ($line in $res.Lines) {
    $words = @($line.Words)
    if ($words.Count -eq 0) { continue }
    $minX = ($words | ForEach-Object { [double]$_.BoundingRect.X } | Measure-Object -Minimum).Minimum
    $minY = ($words | ForEach-Object { [double]$_.BoundingRect.Y } | Measure-Object -Minimum).Minimum
    $maxX = ($words | ForEach-Object { [double]$_.BoundingRect.X + [double]$_.BoundingRect.Width } | Measure-Object -Maximum).Maximum
    $maxY = ($words | ForEach-Object { [double]$_.BoundingRect.Y + [double]$_.BoundingRect.Height } | Measure-Object -Maximum).Maximum
    $items += [PSCustomObject]@{
      text = [string]$line.Text
      cx = ($minX + $maxX) / 2.0
      cy = ($minY + $maxY) / 2.0
    }
  }
  if ($items.Count -eq 0) { Write-Output '[]' } else { Write-Output ($items | ConvertTo-Json -Compress) }
} finally {
  $fs.Dispose()
}
"""


def _run_windows_ocr(img: Image.Image) -> list[dict[str, Any]]:
    """Run Windows built-in WinRT OCR on an image and return [{text, cx, cy}] in original image coordinates."""
    if os.name != "nt":
        return []
    w, h = img.size
    if w <= 0 or h <= 0:
        return []
    scale = 2.0 if max(w, h) < 1800 else 1.0
    ocr_img = img.resize((int(round(w * scale)), int(round(h * scale))), Image.Resampling.BICUBIC) if scale != 1.0 else img

    tmp_img = None
    tmp_ps1 = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
            tmp_img = tf.name
        ocr_img.save(tmp_img, format="PNG")

        with tempfile.NamedTemporaryFile("w", suffix=".ps1", delete=False, encoding="utf-8") as psf:
            tmp_ps1 = psf.name
            psf.write(_OCR_POWERSHELL_SCRIPT)

        ps_exe = os.path.join(
            os.environ.get("SystemRoot", r"C:\Windows"),
            "System32",
            "WindowsPowerShell",
            "v1.0",
            "powershell.exe",
        )
        if not os.path.isfile(ps_exe):
            return []

        proc = subprocess.run(  # nosec B603 - fixed internal script and temporary image path only
            [ps_exe, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", tmp_ps1, "-ImgPath", tmp_img],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        raw = (proc.stdout or "").strip()
        if not raw:
            return []
        parsed = json.loads(raw)
        if isinstance(parsed, dict):
            parsed = [parsed]
        if not isinstance(parsed, list):
            return []
        out: list[dict[str, Any]] = []
        for item in parsed:
            text = str(item.get("text") or "").strip()
            if not text:
                continue
            out.append({
                "text": text,
                "cx": float(item.get("cx", 0.0)) / scale,
                "cy": float(item.get("cy", 0.0)) / scale,
            })
        return out
    except Exception:
        return []
    finally:
        for p in (tmp_img, tmp_ps1):
            if p and os.path.exists(p):
                try:
                    os.unlink(p)
                except OSError:
                    pass


def _connected_components_boxes(interior_mask: np.ndarray) -> list[tuple[int, int, int, int, int]]:
    """Find bounding boxes (x1, y1, x2, y2, pixel_area) of 4-connected True regions."""
    h, w = interior_mask.shape
    visited = np.zeros((h, w), dtype=bool)
    boxes: list[tuple[int, int, int, int, int]] = []

    for y in range(h):
        row = interior_mask[y]
        if not row.any():
            continue
        for x in range(w):
            if not row[x] or visited[y, x]:
                continue
            stack = [(y, x)]
            visited[y, x] = True
            min_x = max_x = x
            min_y = max_y = y
            area = 0
            touches_border = False

            while stack:
                cy, cx = stack.pop()
                area += 1
                if cy == 0 or cx == 0 or cy == h - 1 or cx == w - 1:
                    touches_border = True
                if cx < min_x:
                    min_x = cx
                if cx > max_x:
                    max_x = cx
                if cy < min_y:
                    min_y = cy
                if cy > max_y:
                    max_y = cy

                if cy > 0 and interior_mask[cy - 1, cx] and not visited[cy - 1, cx]:
                    visited[cy - 1, cx] = True
                    stack.append((cy - 1, cx))
                if cy + 1 < h and interior_mask[cy + 1, cx] and not visited[cy + 1, cx]:
                    visited[cy + 1, cx] = True
                    stack.append((cy + 1, cx))
                if cx > 0 and interior_mask[cy, cx - 1] and not visited[cy, cx - 1]:
                    visited[cy, cx - 1] = True
                    stack.append((cy, cx - 1))
                if cx + 1 < w and interior_mask[cy, cx + 1] and not visited[cy, cx + 1]:
                    visited[cy, cx + 1] = True
                    stack.append((cy, cx + 1))

            if not touches_border:
                boxes.append((min_x, min_y, max_x, max_y, area))

    return boxes


def _classify_room_from_name(name: str, area_sqm: float, aspect_ratio: float) -> tuple[str, list[dict[str, Any]]]:
    lower = name.lower()
    if any(k in lower for k in ("corridor", "hallway", "passage", "lobby")):
        return "general", [
            {"name": "LED Tube", "power_watts": 120.0, "load_factor": 1.0, "standby_watts": 0.0},
        ]
    if any(k in lower for k in ("server", "it ", "data", "network")):
        return "it_datacenter", [
            {"name": "Server Rack", "power_watts": 2200.0, "load_factor": 0.9, "standby_watts": 150.0},
            {"name": "1.5-ton Split AC", "power_watts": 1500.0, "load_factor": 0.75, "standby_watts": 5.0},
        ]
    if any(k in lower for k in ("lab", "workshop")):
        return "lab", [
            {"name": "1.5-ton Split AC", "power_watts": 1500.0, "load_factor": 0.6, "standby_watts": 5.0},
            {"name": "LED Tube", "power_watts": 160.0, "load_factor": 1.0, "standby_watts": 0.0},
            {"name": "Desktop Computer", "power_watts": 200.0, "load_factor": 0.8, "standby_watts": 10.0},
        ]
    if any(k in lower for k in ("lecture", "class", "seminar", "auditorium", "hall")):
        return "classroom", [
            {"name": "1.5-ton Split AC", "power_watts": 3000.0, "load_factor": 0.6, "standby_watts": 10.0},
            {"name": "Standard Ceiling Fan", "power_watts": 300.0, "load_factor": 0.85, "standby_watts": 0.0},
            {"name": "LED Tube", "power_watts": 240.0, "load_factor": 1.0, "standby_watts": 0.0},
        ]
    if any(k in lower for k in ("conference", "meeting", "board")):
        return "office", [
            {"name": "1.5-ton Split AC", "power_watts": 1500.0, "load_factor": 0.6, "standby_watts": 5.0},
            {"name": "LED Tube", "power_watts": 120.0, "load_factor": 1.0, "standby_watts": 0.0},
        ]
    if any(k in lower for k in ("utility", "meter", "electrical", "storage", "store")):
        return "warehouse", [
            {"name": "LED Tube", "power_watts": 40.0, "load_factor": 1.0, "standby_watts": 0.0},
        ]
    if aspect_ratio > 3.2 or aspect_ratio < 0.31:
        return "general", [
            {"name": "LED Tube", "power_watts": 80.0, "load_factor": 1.0, "standby_watts": 0.0},
        ]
    zone_type = "classroom" if area_sqm >= 75 else "office"
    return zone_type, [
        {"name": "LED Tube", "power_watts": 80.0, "load_factor": 1.0, "standby_watts": 0.0},
        {"name": "Standard Ceiling Fan", "power_watts": 150.0, "load_factor": 0.85, "standby_watts": 0.0},
    ]


def parse_room_details_from_lines(
    lines: list[str],
    default_name: str,
    default_block: str,
    default_area: float,
) -> tuple[str, str, float]:
    """Extract (name, block, area_sqm) from OCR text lines inside a room bounding box."""
    cleaned_lines = [re.sub(r"\s+", " ", line).strip() for line in lines if line and line.strip()]
    if not cleaned_lines:
        return default_name, default_block, default_area

    joined = " | ".join(cleaned_lines)
    area_sqm = default_area
    m_sqm = _AREA_SQM_RE.search(joined)
    m_sqft = _AREA_SQFT_RE.search(joined)
    if m_sqm:
        parsed = float(m_sqm.group(1))
        if 1.0 <= parsed <= 100000.0:
            area_sqm = round(parsed, 1)
    elif m_sqft:
        parsed = float(m_sqft.group(1)) * 0.092903
        if 1.0 <= parsed <= 100000.0:
            area_sqm = round(parsed, 1)

    block = default_block
    m_block = _BLOCK_RE.search(joined)
    if m_block:
        block = re.sub(r"\s+", " ", m_block.group(1)).strip().title()

    # Pick the best candidate line for room name (prefer lines without area/block metadata)
    name = ""
    for line in cleaned_lines:
        candidate = _AREA_SQM_RE.sub("", line)
        candidate = _AREA_SQFT_RE.sub("", candidate)
        candidate = _BLOCK_RE.sub("", candidate)
        candidate = candidate.strip(" |,-:•()")
        if len(candidate) >= 2 and not candidate.isdigit():
            name = candidate[:120]
            break

    if not name:
        name = default_name
    elif name.upper().startswith("MAIN CORRIDOR"):
        name = "Main Corridor"

    return name, block, area_sqm


def extract_rooms_from_floor_plan(content: bytes, content_type: str) -> list[dict[str, Any]]:
    """Detect enclosed rooms and extract OCR names, blocks, and areas from a floor plan image."""
    if content_type == "application/pdf":
        return [
            {
                "name": "Main Hall (Floor Plan)",
                "block": "Ground Floor",
                "zone_type": "classroom",
                "area_sqm": 80.0,
                "appliances": [
                    {"name": "LED Tube", "power_watts": 40.0, "load_factor": 1.0, "standby_watts": 0.0},
                    {"name": "1.5-ton Split AC", "power_watts": 1500.0, "load_factor": 0.6, "standby_watts": 5.0},
                ],
            },
            {
                "name": "Office Wing (Floor Plan)",
                "block": "Ground Floor",
                "zone_type": "office",
                "area_sqm": 50.0,
                "appliances": [
                    {"name": "LED Tube", "power_watts": 40.0, "load_factor": 1.0, "standby_watts": 0.0},
                    {"name": "Standard Ceiling Fan", "power_watts": 75.0, "load_factor": 0.85, "standby_watts": 0.0},
                ],
            },
        ]

    try:
        orig_img = Image.open(io.BytesIO(content))
        orig_w, orig_h = orig_img.size
        if orig_w <= 0 or orig_h <= 0 or orig_w * orig_h > _MAX_FLOOR_PLAN_PIXELS:
            return []
        gray_img = orig_img.convert("L")
    except Exception:
        return []

    ocr_items = _run_windows_ocr(orig_img.convert("RGB"))

    max_dim = 220
    scale = min(max_dim / orig_w, max_dim / orig_h, 1.0)
    nw = max(40, int(round(orig_w * scale)))
    nh = max(40, int(round(orig_h * scale)))
    resized = gray_img.resize((nw, nh), Image.Resampling.BILINEAR)
    arr = np.asarray(resized, dtype=np.uint8)

    # Walls are darker than interior spaces; adaptive threshold handles light & dark blueprints.
    wall_thresh = min(185, max(95, int(np.percentile(arr, 18)) + 30))
    interior = arr > wall_thresh

    raw_boxes = _connected_components_boxes(interior)
    total_pixels = nw * nh
    min_area = max(45, int(total_pixels * 0.012))
    max_area = int(total_pixels * 0.55)

    valid_boxes = [
        b for b in raw_boxes
        if min_area <= b[4] <= max_area and (b[2] - b[0]) >= 8 and (b[3] - b[1]) >= 8
    ]

    # Sort top-to-bottom, left-to-right into logical floor rows
    valid_boxes.sort(key=lambda b: (b[1] // max(1, nh // 4), b[0]))
    valid_boxes = valid_boxes[:16]

    if not valid_boxes:
        return [
            {
                "name": "Room 1 (Floor Plan)",
                "block": "Ground Floor",
                "zone_type": "office",
                "area_sqm": 50.0,
                "appliances": [
                    {"name": "LED Tube", "power_watts": 40.0, "load_factor": 1.0, "standby_watts": 0.0},
                ],
            }
        ]

    median_area = float(np.median([b[4] for b in valid_boxes])) or 1.0
    rooms: list[dict[str, Any]] = []
    for idx, (x1, y1, x2, y2, px_area) in enumerate(valid_boxes, start=1):
        box_w = max(1, x2 - x1)
        box_h = max(1, y2 - y1)
        aspect = box_w / box_h
        default_area = round(max(15.0, min(160.0, 50.0 * (px_area / median_area))), 1)
        cy = (y1 + y2) / 2.0
        default_block = "North Wing" if cy < nh * 0.5 else "South Wing"
        default_name = f"Corridor {idx}" if (aspect > 3.2 or aspect < 0.31) else f"Room {idx}"

        # Map OCR lines whose center falls inside this room's original-resolution bounding box
        ox1 = (x1 / nw) * orig_w
        oy1 = (y1 / nh) * orig_h
        ox2 = (x2 / nw) * orig_w
        oy2 = (y2 / nh) * orig_h
        box_lines = [
            item["text"]
            for item in sorted(ocr_items, key=lambda it: (it["cy"], it["cx"]))
            if ox1 <= item["cx"] <= ox2 and oy1 <= item["cy"] <= oy2
        ]

        name, block, area_sqm = parse_room_details_from_lines(
            box_lines,
            default_name=default_name,
            default_block=default_block,
            default_area=default_area,
        )
        zone_type, appliances = _classify_room_from_name(name, area_sqm, aspect)

        rooms.append({
            "name": name,
            "block": block,
            "zone_type": zone_type,
            "area_sqm": area_sqm,
            "appliances": appliances,
        })

    return rooms
