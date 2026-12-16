import io
import zipfile

from PIL import Image, ImageDraw

from floor_plan_parser import extract_rooms_from_floor_plan, parse_room_details_from_lines
from timetable_parser import parse_any_timetable


def test_floor_plan_parser_extracts_rooms_from_image():
    img = Image.new("RGB", (400, 300), "#ffffff")
    draw = ImageDraw.Draw(img)
    draw.rectangle([20, 20, 380, 280], outline="#111111", width=6)
    draw.line([200, 20, 200, 280], fill="#111111", width=6)
    draw.line([20, 150, 380, 150], fill="#111111", width=6)
    buf = io.BytesIO()
    img.save(buf, format="PNG")

    rooms = extract_rooms_from_floor_plan(buf.getvalue(), "image/png")
    assert len(rooms) >= 4
    assert all(r["name"] and r["block"] and len(r["appliances"]) >= 1 for r in rooms)


def test_timetable_parser_handles_csv_json_ics_text_and_xlsx():
    # 1. Flexible CSV with 12h time and short day
    csv_bytes = b"Day,From,To\nMon,9:00 AM,1:30 PM\nTue-Wed,14:00,16:00\n"
    csv_slots = parse_any_timetable(csv_bytes, "schedule.csv")
    assert ("Monday", "09:00:00", "13:30:00") in csv_slots
    assert ("Tuesday", "14:00:00", "16:00:00") in csv_slots
    assert ("Wednesday", "14:00:00", "16:00:00") in csv_slots

    # 2. JSON array
    json_bytes = b'[{"day": "Friday", "start": "10am", "end": "12:30pm"}]'
    json_slots = parse_any_timetable(json_bytes, "timetable.json")
    assert json_slots == [("Friday", "10:00:00", "12:30:00")]

    # 3. ICS calendar
    ics_bytes = (
        b"BEGIN:VCALENDAR\nBEGIN:VEVENT\n"
        b"DTSTART:20261214T090000\nDTEND:20261214T110000\n"
        b"END:VEVENT\nEND:VCALENDAR\n"
    )
    ics_slots = parse_any_timetable(ics_bytes, "classes.ics")
    assert ics_slots == [("Monday", "09:00:00", "11:00:00")]

    # 4. Free-form text
    txt_bytes = b"Mon-Fri 09:00 - 17:00\nSat 10:00 AM to 2:00 PM\n"
    txt_slots = parse_any_timetable(txt_bytes, "notes.txt")
    assert len(txt_slots) == 6
    assert ("Saturday", "10:00:00", "14:00:00") in txt_slots

    # 5. Minimal XLSX zip
    xlsx_buf = io.BytesIO()
    with zipfile.ZipFile(xlsx_buf, "w") as zf:
        zf.writestr(
            "xl/sharedStrings.xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            "<si><t>Day</t></si><si><t>Start</t></si><si><t>End</t></si>"
            "<si><t>Thursday</t></si><si><t>09:00</t></si><si><t>12:00</t></si>"
            "</sst>",
        )
        zf.writestr(
            "xl/worksheets/sheet1.xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
            '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>'
            '<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" t="s"><v>4</v></c><c r="C2" t="s"><v>5</v></c></row>'
            "</sheetData></worksheet>",
        )
    xlsx_slots = parse_any_timetable(xlsx_buf.getvalue(), "timetable.xlsx")
    assert xlsx_slots == [("Thursday", "09:00:00", "12:00:00")]


def test_upload_and_replace_floor_plan_auto_allocates_rooms(auth_client):
    site_res = auth_client.post(
        "/api/v1/sites/",
        json={"name": "Canal South Road", "address": "12 Canal Rd", "city": "Kolkata", "state": "West Bengal"},
    )
    assert site_res.status_code == 201
    site_id = site_res.json()["id"]

    # Add one manual room first to confirm floor-plan allocation still runs alongside existing rooms
    manual_res = auth_client.post(
        "/api/v1/rooms/",
        json={
            "name": "Lecture Hall 101",
            "block": "Main Block",
            "site_id": site_id,
            "zone_type": "classroom",
            "area_sqm": 85.0,
            "appliances": [{"name": "LED Tube", "power_watts": 40.0, "load_factor": 1.0, "standby_watts": 0.0}],
        },
    )
    assert manual_res.status_code == 201

    # Floor plan 1: 2 rooms
    img1 = Image.new("RGB", (400, 300), "#ffffff")
    d1 = ImageDraw.Draw(img1)
    d1.rectangle([20, 20, 380, 280], outline="#111111", width=6)
    d1.line([200, 20, 200, 280], fill="#111111", width=6)
    b1 = io.BytesIO()
    img1.save(b1, format="PNG")

    up1 = auth_client.post(
        f"/api/v1/sites/{site_id}/schematic/",
        files={"file": ("plan_v1.png", b1.getvalue(), "image/png")},
    )
    assert up1.status_code == 200
    assert up1.json()["schematic_filename"] == "plan_v1.png"

    rooms_after_v1 = [r for r in auth_client.get("/api/v1/rooms/").json() if r["site_id"] == site_id]
    names_v1 = {r["name"] for r in rooms_after_v1}
    assert "Lecture Hall 101" in names_v1
    assert len(rooms_after_v1) >= 3  # Lecture Hall 101 + 2 auto-detected rooms

    # Replace floor plan with plan 2: 4 rooms
    img2 = Image.new("RGB", (400, 300), "#ffffff")
    d2 = ImageDraw.Draw(img2)
    d2.rectangle([20, 20, 380, 280], outline="#111111", width=6)
    d2.line([200, 20, 200, 280], fill="#111111", width=6)
    d2.line([20, 150, 380, 150], fill="#111111", width=6)
    b2 = io.BytesIO()
    img2.save(b2, format="PNG")

    up2 = auth_client.post(
        f"/api/v1/sites/{site_id}/schematic/",
        files={"file": ("plan_v2.png", b2.getvalue(), "image/png")},
    )
    assert up2.status_code == 200
    assert up2.json()["schematic_filename"] == "plan_v2.png"

    rooms_after_v2 = [r for r in auth_client.get("/api/v1/rooms/").json() if r["site_id"] == site_id]
    names_v2 = {r["name"] for r in rooms_after_v2}
    assert "Lecture Hall 101" in names_v2
    assert len(rooms_after_v2) >= 5  # Lecture Hall 101 + 4 newly allocated rooms


def test_parse_room_details_from_lines_extracts_name_block_and_area():
    name, block, area = parse_room_details_from_lines(
        ["Physics Lab", "65 sqm | Block A"],
        default_name="Room 1",
        default_block="North Wing",
        default_area=50.0,
    )
    assert name == "Physics Lab"
    assert block == "Block A"
    assert area == 65.0


def test_delete_single_room_and_delete_entire_block(auth_client):
    site_res = auth_client.post(
        "/api/v1/sites/",
        json={"name": "Block Delete Campus", "address": "", "city": "Kolkata", "state": "West Bengal"},
    )
    assert site_res.status_code == 201
    site_id = site_res.json()["id"]

    for name, block in [("Lab 1", "Block A"), ("Lab 2", "Block A"), ("Office 1", "Block B")]:
        r = auth_client.post(
            "/api/v1/rooms/",
            json={
                "name": name,
                "block": block,
                "site_id": site_id,
                "zone_type": "office",
                "area_sqm": 40.0,
                "appliances": [{"name": "LED Tube", "power_watts": 40.0, "load_factor": 1.0, "standby_watts": 0.0}],
            },
        )
        assert r.status_code == 201

    rooms = [r for r in auth_client.get("/api/v1/rooms/").json() if r["site_id"] == site_id]
    lab1 = next(r for r in rooms if r["name"] == "Lab 1")

    # Delete a single room
    del_room = auth_client.delete(f"/api/v1/rooms/{lab1['id']}/")
    assert del_room.status_code == 204
    remaining = [r for r in auth_client.get("/api/v1/rooms/").json() if r["site_id"] == site_id]
    assert {r["name"] for r in remaining} == {"Lab 2", "Office 1"}

    # Delete an entire block (Block A -> removes Lab 2, keeps Office 1 in Block B)
    del_block = auth_client.delete(f"/api/v1/sites/{site_id}/blocks/", params={"block": "Block A"})
    assert del_block.status_code == 200
    assert del_block.json()["deleted_count"] == 1
    after_block = [r for r in auth_client.get("/api/v1/rooms/").json() if r["site_id"] == site_id]
    assert {r["name"] for r in after_block} == {"Office 1"}


def test_timetable_parser_rejects_numeric_dates_and_unsafe_xlsx_dtd():
    assert parse_any_timetable(b"foo,bar\n1-2,3-4\n", "missing.csv") == []
    assert parse_any_timetable(b"Room 10-12 and 2026-10-12\n", "notes.txt") == []
    assert parse_any_timetable(b"09:00 - 17:00\n", "bare.txt") == [("Everyday", "09:00:00", "17:00:00")]

    dtd_xlsx = io.BytesIO()
    with zipfile.ZipFile(dtd_xlsx, "w") as zf:
        zf.writestr(
            "xl/worksheets/sheet1.xml",
            '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe "bar">]><worksheet><sheetData/></worksheet>',
        )
    assert parse_any_timetable(dtd_xlsx.getvalue(), "evil.xlsx") == []



