"""Flexible timetable parser supporting CSV, TSV, TXT, JSON, ICS, and XLSX schedules."""

from __future__ import annotations

import csv
import io
import json
import re
import zipfile
import xml.etree.ElementTree as ET
from datetime import datetime
from typing import Iterable

DAY_ALIASES: dict[str, list[str]] = {
    "mon": ["Monday"],
    "monday": ["Monday"],
    "tue": ["Tuesday"],
    "tues": ["Tuesday"],
    "tuesday": ["Tuesday"],
    "wed": ["Wednesday"],
    "wednesday": ["Wednesday"],
    "thu": ["Thursday"],
    "thur": ["Thursday"],
    "thurs": ["Thursday"],
    "thursday": ["Thursday"],
    "fri": ["Friday"],
    "friday": ["Friday"],
    "sat": ["Saturday"],
    "saturday": ["Saturday"],
    "sun": ["Sunday"],
    "sunday": ["Sunday"],
    "weekday": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
    "weekdays": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
    "mon-fri": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
    "monday-friday": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
    "weekend": ["Saturday", "Sunday"],
    "weekends": ["Saturday", "Sunday"],
    "sat-sun": ["Saturday", "Sunday"],
    "everyday": ["Everyday"],
    "daily": ["Everyday"],
    "all": ["Everyday"],
}

ORDERED_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
DAY_INDEX = {d.lower(): i for i, d in enumerate(ORDERED_DAYS)}
SHORT_TO_FULL = {
    "mon": "Monday",
    "tue": "Tuesday",
    "tues": "Tuesday",
    "wed": "Wednesday",
    "thu": "Thursday",
    "thur": "Thursday",
    "thurs": "Thursday",
    "fri": "Friday",
    "sat": "Saturday",
    "sun": "Sunday",
}

_TIME_TOKEN_RE = re.compile(
    r"(?<![\d-])(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?\s*(am|pm)?(?![\d-])",
    re.IGNORECASE,
)
_TIME_RANGE_RE = re.compile(
    r"(?<![\d:-])(\d{1,2}(?::\d{2})?(?::\d{2})?\s*(?:am|pm)?)\s*(?:-|–|—|\bto\b)\s*(\d{1,2}(?::\d{2})?(?::\d{2})?\s*(?:am|pm)?)(?![\d:-])",
    re.IGNORECASE,
)
_HAS_EXPLICIT_TIME_UNIT_RE = re.compile(r"(:\d{2}|\b(?:am|pm))\b", re.IGNORECASE)
_MAX_XLSX_XML_BYTES = 10 * 1024 * 1024
_MAX_XLSX_TOTAL_BYTES = 25 * 1024 * 1024


def _expand_days(raw: str) -> list[str]:
    text = re.sub(r"\s+", " ", (raw or "").strip()).lower()
    if not text:
        return []
    if text in DAY_ALIASES:
        return DAY_ALIASES[text]

    # Handle range like "Mon - Thu" or "Monday to Friday"
    range_match = re.match(r"^([a-z]+)\s*(?:-|–|—|to)\s*([a-z]+)$", text)
    if range_match:
        start_day = SHORT_TO_FULL.get(range_match.group(1), range_match.group(1).title())
        end_day = SHORT_TO_FULL.get(range_match.group(2), range_match.group(2).title())
        if start_day.lower() in DAY_INDEX and end_day.lower() in DAY_INDEX:
            i1, i2 = DAY_INDEX[start_day.lower()], DAY_INDEX[end_day.lower()]
            if i1 <= i2:
                return ORDERED_DAYS[i1 : i2 + 1]
            return ORDERED_DAYS[i1:] + ORDERED_DAYS[: i2 + 1]

    # Handle comma/slash/ampersand separated days like "Mon, Wed, Fri"
    parts = [p.strip() for p in re.split(r"[,/&]+", text) if p.strip()]
    days: list[str] = []
    for part in parts:
        mapped = DAY_ALIASES.get(part)
        if mapped:
            for d in mapped:
                if d not in days:
                    days.append(d)
    return days


def _normalize_time(raw: str) -> str | None:
    text = (raw or "").strip()
    if not text:
        return None
    # Handle 4-digit compact like 0900 or 1730
    compact = re.match(r"^(\d{2})(\d{2})$", text)
    if compact:
        h, m = int(compact.group(1)), int(compact.group(2))
        if 0 <= h <= 23 and 0 <= m <= 59:
            return f"{h:02d}:{m:02d}:00"

    m = _TIME_TOKEN_RE.search(text)
    if not m:
        return None
    hour = int(m.group(1))
    minute = int(m.group(2) or 0)
    second = int(m.group(3) or 0)
    ampm = (m.group(4) or "").lower()

    if ampm:
        if hour < 1 or hour > 12:
            return None
        if ampm == "pm" and hour != 12:
            hour += 12
        elif ampm == "am" and hour == 12:
            hour = 0
    if not (0 <= hour <= 23 and 0 <= minute <= 59 and 0 <= second <= 59):
        return None
    return f"{hour:02d}:{minute:02d}:{second:02d}"


def _rows_from_dicts(rows: Iterable[dict]) -> list[tuple[str, str, str]]:
    out: list[tuple[str, str, str]] = []
    day_keys = ("day_of_week", "day", "weekday", "days", "day_name")
    start_keys = ("start_time", "start", "from", "open", "begin", "start_at")
    end_keys = ("end_time", "end", "to", "close", "finish", "end_at")
    range_keys = ("time", "slot", "hours", "timing", "period", "schedule")

    for raw_row in rows:
        if not isinstance(raw_row, dict):
            continue
        norm = {str(k).strip().lower().replace(" ", "_"): str(v).strip() for k, v in raw_row.items() if k is not None and v is not None}
        day_val = next((norm[k] for k in day_keys if norm.get(k)), "")
        start_val = next((norm[k] for k in start_keys if norm.get(k)), "")
        end_val = next((norm[k] for k in end_keys if norm.get(k)), "")

        if not (start_val and end_val):
            range_val = next((norm[k] for k in range_keys if norm.get(k)), "")
            rm = _TIME_RANGE_RE.search(range_val)
            if rm:
                start_val, end_val = rm.group(1), rm.group(2)

        days = _expand_days(day_val)
        st = _normalize_time(start_val)
        et = _normalize_time(end_val)
        if days and st and et and st != et:
            for d in days:
                out.append((d, st, et))
    return out


def _parse_ics(text: str) -> list[tuple[str, str, str]]:
    out: list[tuple[str, str, str]] = []
    dtstart: str | None = None
    dtend: str | None = None
    in_event = False

    def _ics_dt(val: str) -> datetime | None:
        clean = val.strip().rstrip("Z")
        for fmt in ("%Y%m%dT%H%M%S", "%Y%m%dT%H%M"):
            try:
                return datetime.strptime(clean, fmt)
            except ValueError:
                continue
        return None

    for line in text.splitlines():
        line = line.strip()
        if line == "BEGIN:VEVENT":
            in_event = True
            dtstart = dtend = None
        elif line == "END:VEVENT" and in_event:
            if dtstart and dtend:
                s_dt, e_dt = _ics_dt(dtstart), _ics_dt(dtend)
                if s_dt and e_dt:
                    st = s_dt.strftime("%H:%M:%S")
                    et = e_dt.strftime("%H:%M:%S")
                    if st != et:
                        out.append((s_dt.strftime("%A"), st, et))
            in_event = False
        elif in_event and line.startswith("DTSTART"):
            dtstart = line.split(":", 1)[-1]
        elif in_event and line.startswith("DTEND"):
            dtend = line.split(":", 1)[-1]
    return out


def _read_xlsx_xml_bounded(zf: zipfile.ZipFile, member_name: str, remaining_budget: list[int]) -> ET.Element:
    info = zf.getinfo(member_name)
    if info.file_size > _MAX_XLSX_XML_BYTES or info.file_size > remaining_budget[0]:
        raise ValueError("Spreadsheet XML entry exceeds safe size limit.")
    with zf.open(info) as stream:
        raw = stream.read(min(_MAX_XLSX_XML_BYTES, remaining_budget[0]) + 1)
    if len(raw) > _MAX_XLSX_XML_BYTES or len(raw) > remaining_budget[0]:
        raise ValueError("Spreadsheet XML entry exceeds decompressed limit.")
    remaining_budget[0] -= len(raw)
    upper_head = raw[:4096].upper()
    if b"<!DOCTYPE" in upper_head or b"<!ENTITY" in upper_head:
        raise ValueError("Unsafe XML declarations are not allowed in spreadsheets.")
    return ET.fromstring(raw)  # nosec B314 - DTD/ENTITY declarations explicitly rejected and size bounded above


def _parse_xlsx(content: bytes) -> list[list[str]]:
    with zipfile.ZipFile(io.BytesIO(content)) as zf:
        budget = [_MAX_XLSX_TOTAL_BYTES]
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            root = _read_xlsx_xml_bounded(zf, "xl/sharedStrings.xml", budget)
            for si in root.iter():
                if si.tag.endswith("}si"):
                    parts = [t.text or "" for t in si.iter() if t.tag.endswith("}t")]
                    shared_strings.append("".join(parts))

        sheet_names = sorted(n for n in zf.namelist() if n.startswith("xl/worksheets/sheet") and n.endswith(".xml"))
        if not sheet_names:
            return []
        sheet_root = _read_xlsx_xml_bounded(zf, sheet_names[0], budget)
        rows: list[list[str]] = []
        for row_el in sheet_root.iter():
            if not row_el.tag.endswith("}row"):
                continue
            row_vals: list[str] = []
            for cell in row_el:
                if not cell.tag.endswith("}c"):
                    continue
                ctype = cell.attrib.get("t", "")
                val_text = ""
                for child in cell:
                    if child.tag.endswith("}v") and child.text is not None:
                        val_text = child.text
                    elif child.tag.endswith("}is"):
                        val_text = "".join(t.text or "" for t in child.iter() if t.tag.endswith("}t"))
                if ctype == "s" and val_text.isdigit():
                    idx = int(val_text)
                    val_text = shared_strings[idx] if idx < len(shared_strings) else ""
                row_vals.append(val_text.strip())
            if any(row_vals):
                rows.append(row_vals)
        return rows


def _parse_freeform_lines(text: str) -> list[tuple[str, str, str]]:
    out: list[tuple[str, str, str]] = []
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        rm = _TIME_RANGE_RE.search(line)
        if not rm:
            continue
        raw_start, raw_end = rm.group(1), rm.group(2)
        st = _normalize_time(raw_start)
        et = _normalize_time(raw_end)
        if not (st and et and st != et):
            continue
        has_explicit_time = bool(_HAS_EXPLICIT_TIME_UNIT_RE.search(raw_start) and _HAS_EXPLICIT_TIME_UNIT_RE.search(raw_end))
        day_segment = line[: rm.start()].strip(" :,-|\t")
        days = _expand_days(day_segment)
        if not days:
            # Try scanning individual words before the time range
            for token in re.split(r"[\s,|]+", day_segment):
                for d in _expand_days(token):
                    if d not in days:
                        days.append(d)
        if not days:
            # Avoid turning bare date/numeric tokens like "1-2" or "2026-10-12" into Everyday schedules
            if not has_explicit_time:
                continue
            days = ["Everyday"]
        for d in days:
            out.append((d, st, et))
    return out


def parse_any_timetable(content: bytes, filename: str = "") -> list[tuple[str, str, str]]:
    """Parse timetable slots from CSV, TSV, TXT, JSON, ICS, or XLSX into (day_of_week, start_time, end_time)."""
    lower_name = (filename or "").lower()

    if lower_name.endswith(".xlsx") or content[:2] == b"PK":
        try:
            grid = _parse_xlsx(content)
            if len(grid) >= 2:
                headers = [h.strip() for h in grid[0]]
                dicts = [dict(zip(headers, row)) for row in grid[1:]]
                parsed = _rows_from_dicts(dicts)
                if parsed:
                    return parsed
            text_lines = "\n".join(" ".join(r) for r in grid)
            parsed = _parse_freeform_lines(text_lines)
            if parsed:
                return parsed
        except Exception:
            pass

    text = content.decode("utf-8-sig", errors="replace").strip()
    if not text:
        return []

    if lower_name.endswith(".ics") or "BEGIN:VEVENT" in text:
        parsed = _parse_ics(text)
        if parsed:
            return parsed

    if lower_name.endswith(".json") or text.startswith("[") or text.startswith("{"):
        try:
            data = json.loads(text)
            if isinstance(data, list):
                items = data
            elif isinstance(data, dict):
                items = data.get("schedules", data.get("timetable", [data]))
            else:
                items = []
            parsed = _rows_from_dicts(items)
            if parsed:
                return parsed
        except Exception:
            pass

    # Try CSV/TSV/semicolon-delimited table
    for delim in (",", "\t", ";", "|"):
        if delim in text.splitlines()[0]:
            try:
                reader = csv.DictReader(io.StringIO(text), delimiter=delim)
                if reader.fieldnames and len(reader.fieldnames) >= 2:
                    parsed = _rows_from_dicts(reader)
                    if parsed:
                        return parsed
            except Exception:
                pass

    return _parse_freeform_lines(text)
