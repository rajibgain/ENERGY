"""Standalone Python Smart Meter Telemetry Simulator for SyncSpace.

Streams realistic JSON telemetry packets (meter_id, timestamp, active_power_kw,
voltage_v, current_a, power_factor, ambient_temp_c) to the SyncSpace REST API
for live streaming demos, with optional anomaly injection.

Usage example:
    python telemetry_simulator.py --api http://127.0.0.1:8000 --email owner@org.com --password "..." --meter MTR-MAIN-01 --interval 2
"""
from __future__ import annotations

import argparse
import math
import random
import time
from datetime import datetime, timezone

import requests


def build_packet(
    meter_code: str,
    rated_kw: float,
    step: int,
    inject_fault: str | None = None,
) -> dict:
    now = datetime.now(timezone.utc)
    hour = now.hour
    diurnal = 0.30 + 0.60 * max(0.0, math.sin(math.pi * (hour - 6) / 14.0)) if 6 <= hour <= 20 else 0.22
    temp = 27.0 + 5.0 * math.sin(2.0 * math.pi * (hour - 9) / 24.0) + random.uniform(-0.4, 0.4)
    power = max(0.5, rated_kw * diurnal * (1.0 + max(0.0, temp - 25.0) * 0.02) + random.uniform(-1.5, 1.5))
    voltage = 230.0 + random.uniform(-2.0, 2.0)
    pf = min(0.99, max(0.84, 0.95 + random.uniform(-0.015, 0.015)))

    if inject_fault == "spike" and step % 5 == 0:
        power *= 1.85
    elif inject_fault == "voltage_sag" and step % 5 == 0:
        voltage = 193.0
        pf = 0.74
    elif inject_fault == "sensor_drop" and step % 5 == 0:
        power = 0.0

    current = (power * 1000.0) / max(voltage * pf, 1.0)
    return {
        "meter_id": meter_code,
        "timestamp": now.isoformat(),
        "active_power_kw": round(power, 3),
        "voltage_v": round(voltage, 2),
        "current_a": round(current, 3),
        "power_factor": round(pf, 3),
        "ambient_temp_c": round(temp, 2),
        "source": "rest_stream",
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="SyncSpace live smart-meter telemetry simulator")
    parser.add_argument("--api", default="http://127.0.0.1:8000", help="Base URL of SyncSpace FastAPI service")
    parser.add_argument("--email", required=True, help="Account email for SyncSpace login")
    parser.add_argument("--password", required=True, help="Account password")
    parser.add_argument("--meter", default="MTR-MAIN-01", help="Smart meter code")
    parser.add_argument("--rated-kw", type=float, default=60.0, help="Rated meter capacity in kW")
    parser.add_argument("--interval", type=float, default=3.0, help="Seconds between telemetry packets")
    parser.add_argument("--count", type=int, default=10, help="Number of packets to send (0 = infinite)")
    parser.add_argument("--fault", choices=["none", "spike", "voltage_sag", "sensor_drop"], default="none")
    args = parser.parse_args()

    base = args.api.rstrip("/")
    session = requests.Session()
    login_resp = session.post(f"{base}/api/v1/auth/login", json={"email": args.email, "password": args.password}, timeout=10)
    login_resp.raise_for_status()
    print(f"Authenticated to {base} as {args.email}")

    step = 0
    while args.count == 0 or step < args.count:
        step += 1
        pkt = build_packet(args.meter, args.rated_kw, step, None if args.fault == "none" else args.fault)
        resp = session.post(f"{base}/api/v1/telemetry/ingest", json=pkt, timeout=10)
        print(f"[{step}] {pkt['timestamp']} | {pkt['active_power_kw']} kW | {pkt['voltage_v']} V -> {resp.status_code} {resp.json()}")
        if args.count == 0 or step < args.count:
            time.sleep(args.interval)


if __name__ == "__main__":
    main()
