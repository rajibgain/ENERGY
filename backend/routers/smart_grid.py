"""Smart Grid Telemetry, Feature Engineering, STLF Forecasting,
Hybrid Anomaly Detection, ToU Tariff Optimization, and Audit Report APIs for SyncSpace.
"""
from __future__ import annotations

import csv
import io
import math
from datetime import datetime, timezone
from pathlib import Path
from typing import List

import pandas as pd
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import Response
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

import crud
import ml_engine
import models
import report_generator
import schemas
from auth_security import AuthContext, require_roles
from database import get_db
from rate_limiter import upload_limiter

router = APIRouter(prefix="/api/v1", tags=["Smart Grid Forecasting & Anomaly Detection"])
MAX_TELEMETRY_CSV_BYTES = 10 * 1024 * 1024
MAX_TELEMETRY_CSV_ROWS = 20000


def _get_meter_or_404(db: Session, meter_id: int, organization_id: int) -> models.SmartMeter:
    meter = (
        db.query(models.SmartMeter)
        .filter(
            models.SmartMeter.id == meter_id,
            models.SmartMeter.organization_id == organization_id,
        )
        .first()
    )
    if not meter:
        raise HTTPException(status_code=404, detail="Smart meter not found in this organization.")
    return meter


def _resolve_meter_by_ref(db: Session, meter_ref: str, organization_id: int) -> models.SmartMeter:
    ref = meter_ref.strip()
    meter = (
        db.query(models.SmartMeter)
        .filter(
            models.SmartMeter.organization_id == organization_id,
            models.SmartMeter.meter_code == ref,
        )
        .first()
    )
    if meter:
        return meter
    if ref.isdigit():
        meter = (
            db.query(models.SmartMeter)
            .filter(
                models.SmartMeter.organization_id == organization_id,
                models.SmartMeter.id == int(ref),
            )
            .first()
        )
        if meter:
            return meter
    raise HTTPException(status_code=404, detail=f"Smart meter '{meter_ref}' not found in this organization.")


def _ensure_org_slabs(db: Session, org: models.Organization) -> list[models.TariffSlab]:
    slabs = (
        db.query(models.TariffSlab)
        .filter(models.TariffSlab.organization_id == org.id)
        .order_by(models.TariffSlab.start_hour.asc())
        .all()
    )
    if not slabs:
        defaults = ml_engine.default_tou_slabs(org)
        slabs = [models.TariffSlab(organization_id=org.id, **item) for item in defaults]
        db.add_all(slabs)
        db.commit()
        for s in slabs:
            db.refresh(s)
    return slabs


def _parse_utc_naive(raw_ts: datetime | str | None) -> datetime:
    if raw_ts is None:
        return datetime.now(timezone.utc).replace(tzinfo=None)
    if isinstance(raw_ts, datetime):
        if raw_ts.tzinfo is not None:
            return raw_ts.astimezone(timezone.utc).replace(tzinfo=None)
        return raw_ts
    parsed = pd.to_datetime(str(raw_ts).strip(), utc=True)
    if pd.isna(parsed):
        raise ValueError("Invalid timestamp")
    return parsed.tz_convert("UTC").tz_localize(None).to_pydatetime()


def _upsert_telemetry_rows(
    db: Session,
    organization_id: int,
    meter_id: int,
    rows: list[dict],
) -> tuple[int, int]:
    """Deduplicates by (meter_id, recorded_at) and writes rows cleanly."""
    if not rows:
        return 0, 0
    seen: dict[datetime, dict] = {}
    dedup_count = 0
    for row in rows:
        ts = row["recorded_at"]
        if ts in seen:
            dedup_count += 1
        seen[ts] = row

    timestamps = list(seen.keys())
    existing_map = {
        rec.recorded_at: rec
        for rec in db.query(models.TelemetryReading)
        .filter(
            models.TelemetryReading.meter_id == meter_id,
            models.TelemetryReading.recorded_at.in_(timestamps),
        )
        .all()
    }

    inserted = 0
    for ts, row in seen.items():
        if ts in existing_map:
            rec = existing_map[ts]
            rec.active_power_kw = row["active_power_kw"]
            rec.voltage_v = row["voltage_v"]
            rec.current_a = row["current_a"]
            rec.power_factor = row["power_factor"]
            rec.ambient_temp_c = row["ambient_temp_c"]
            rec.kwh_energy = row["kwh_energy"]
            rec.is_interpolated = row.get("is_interpolated", False)
            rec.source = row.get("source", "rest_stream")
            dedup_count += 1
        else:
            db.add(models.TelemetryReading(
                organization_id=organization_id,
                meter_id=meter_id,
                recorded_at=ts,
                active_power_kw=row["active_power_kw"],
                voltage_v=row["voltage_v"],
                current_a=row["current_a"],
                power_factor=row["power_factor"],
                ambient_temp_c=row["ambient_temp_c"],
                kwh_energy=row["kwh_energy"],
                is_interpolated=row.get("is_interpolated", False),
                source=row.get("source", "rest_stream"),
            ))
            inserted += 1
    db.commit()
    return inserted + len(existing_map), dedup_count


def _sync_anomalies_for_meter(
    db: Session,
    org_id: int,
    meter: models.SmartMeter,
    live_rows: list[dict] | None = None,
) -> int:
    readings = (
        db.query(models.TelemetryReading)
        .filter(
            models.TelemetryReading.organization_id == org_id,
            models.TelemetryReading.meter_id == meter.id,
        )
        .order_by(models.TelemetryReading.recorded_at.asc())
        .all()
    )
    if not readings and not live_rows:
        return 0

    prod_model = (
        db.query(models.MLModel)
        .filter(
            models.MLModel.organization_id == org_id,
            models.MLModel.meter_id == meter.id,
            models.MLModel.is_production.is_(True),
            models.MLModel.algorithm != "IsolationForest",
        )
        .order_by(models.MLModel.trained_at.desc())
        .first()
    )
    iso_model = (
        db.query(models.MLModel)
        .filter(
            models.MLModel.organization_id == org_id,
            models.MLModel.meter_id == meter.id,
            models.MLModel.algorithm == "IsolationForest",
        )
        .order_by(models.MLModel.trained_at.desc())
        .first()
    )

    iso_path = iso_model.artifact_path if iso_model else None
    res_std = prod_model.residual_std if prod_model else None

    if live_rows is not None:
        detected = ml_engine.detect_realtime_packet_anomalies(
            packets=live_rows,
            history_readings=readings,
            rated_capacity_kw=meter.rated_capacity_kw,
            iso_artifact_path=iso_path,
            residual_std=res_std,
        )
    else:
        batch_readings = [r for r in readings if getattr(r, "source", "") != "rest_stream"]
        stream_readings = [r for r in readings if getattr(r, "source", "") == "rest_stream"]
        detected = []
        if batch_readings:
            detected.extend(ml_engine.detect_hybrid_anomalies(
                readings=batch_readings,
                rated_capacity_kw=meter.rated_capacity_kw,
                model_artifact_path=prod_model.artifact_path if prod_model else None,
                iso_artifact_path=iso_path,
                residual_std=res_std,
            ))
        if stream_readings:
            prior_history = list(batch_readings)
            for r in stream_readings:
                pkt = {
                    "recorded_at": ml_engine._utc_naive(r.recorded_at),
                    "active_power_kw": float(r.active_power_kw),
                    "voltage_v": float(r.voltage_v if r.voltage_v is not None else 230.0),
                    "current_a": float(r.current_a if r.current_a is not None else 0.0),
                    "power_factor": float(r.power_factor if r.power_factor is not None else 0.95),
                    "ambient_temp_c": float(r.ambient_temp_c if r.ambient_temp_c is not None else 26.0),
                }
                detected.extend(ml_engine.detect_realtime_packet_anomalies(
                    packets=[pkt],
                    history_readings=prior_history,
                    rated_capacity_kw=meter.rated_capacity_kw,
                    iso_artifact_path=iso_path,
                    residual_std=res_std,
                ))
                prior_history.append(r)

    existing_keys = {
        (ml_engine._utc_naive(a.detected_at), a.anomaly_type)
        for a in db.query(models.AnomalyAlert)
        .filter(
            models.AnomalyAlert.organization_id == org_id,
            models.AnomalyAlert.meter_id == meter.id,
        )
        .all()
    }
    created = 0
    for item in detected:
        key = (ml_engine._utc_naive(item["detected_at"]), item["anomaly_type"])
        if key in existing_keys:
            continue
        existing_keys.add(key)
        db.add(models.AnomalyAlert(
            organization_id=org_id,
            meter_id=meter.id,
            detected_at=item["detected_at"],
            anomaly_type=item["anomaly_type"],
            severity=item["severity"],
            actual_kw=item["actual_kw"],
            expected_kw=item["expected_kw"],
            residual_kw=item["residual_kw"],
            anomaly_score=item["anomaly_score"],
            detection_method=item["detection_method"],
            status="open",
        ))
        created += 1
    if created:
        db.commit()
    return created


# Smart Meter Registry


@router.get("/meters/", response_model=List[schemas.SmartMeterView])
def list_smart_meters(
    context: AuthContext = Depends(require_roles("owner", "admin", "manager", "staff")),
    db: Session = Depends(get_db),
):
    return (
        db.query(models.SmartMeter)
        .filter(models.SmartMeter.organization_id == context.organization.id)
        .order_by(models.SmartMeter.created_at.asc())
        .all()
    )


@router.post("/meters/", response_model=schemas.SmartMeterView, status_code=201)
def create_smart_meter(
    payload: schemas.SmartMeterCreate,
    context: AuthContext = Depends(require_roles("owner", "admin", "manager")),
    db: Session = Depends(get_db),
):
    code = payload.meter_code.strip()
    existing = (
        db.query(models.SmartMeter)
        .filter(
            models.SmartMeter.organization_id == context.organization.id,
            models.SmartMeter.meter_code == code,
        )
        .first()
    )
    if existing:
        raise HTTPException(status_code=409, detail=f"Meter code '{code}' already exists in this organization.")

    if payload.room_id is not None and not crud.get_room(db, payload.room_id, context.organization.id):
        raise HTTPException(status_code=404, detail="Zone not found in this organization.")

    meter = models.SmartMeter(
        organization_id=context.organization.id,
        room_id=payload.room_id,
        meter_code=code,
        zone_name=payload.zone_name.strip(),
        meter_type=payload.meter_type,
        rated_capacity_kw=payload.rated_capacity_kw,
        location_tag=payload.location_tag.strip(),
        is_active=True,
    )
    db.add(meter)
    try:
        db.commit()
        db.refresh(meter)
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail=f"Meter code '{code}' already exists in this organization.")
    return meter


@router.patch("/meters/{meter_id}", response_model=schemas.SmartMeterView)
def update_smart_meter(
    meter_id: int,
    payload: schemas.SmartMeterUpdate,
    context: AuthContext = Depends(require_roles("owner", "admin", "manager")),
    db: Session = Depends(get_db),
):
    meter = _get_meter_or_404(db, meter_id, context.organization.id)
    updates = payload.model_dump(exclude_unset=True)
    for required_field in ("zone_name", "meter_type", "rated_capacity_kw", "location_tag", "is_active"):
        if required_field in updates and updates[required_field] is None:
            raise HTTPException(status_code=422, detail=f"{required_field.replace('_', ' ').title()} cannot be null.")
    if "room_id" in updates and updates["room_id"] is not None:
        if not crud.get_room(db, updates["room_id"], context.organization.id):
            raise HTTPException(status_code=404, detail="Zone not found in this organization.")
    for key, val in updates.items():
        if isinstance(val, str):
            val = val.strip()
        setattr(meter, key, val)
    db.commit()
    db.refresh(meter)
    return meter


@router.delete("/meters/{meter_id}", status_code=204)
def delete_smart_meter(
    meter_id: int,
    context: AuthContext = Depends(require_roles("owner", "admin", "manager")),
    db: Session = Depends(get_db),
):
    meter = _get_meter_or_404(db, meter_id, context.organization.id)
    artifact_paths = [
        row.artifact_path
        for row in db.query(models.MLModel)
        .filter(
            models.MLModel.organization_id == context.organization.id,
            models.MLModel.meter_id == meter.id,
        )
        .all()
    ]
    db.delete(meter)
    db.commit()
    artifacts_root = Path(ml_engine.ML_ARTIFACTS_DIR).resolve()
    for raw_path in artifact_paths:
        if not raw_path:
            continue
        try:
            resolved = Path(raw_path).resolve()
            if artifacts_root in resolved.parents:
                resolved.unlink(missing_ok=True)
        except OSError:
            pass


# Telemetry Ingestion, CSV Importer & Simulator


@router.post("/telemetry/ingest", response_model=schemas.TelemetryIngestResponse)
def ingest_telemetry(
    payload: schemas.TelemetryBatchIn | schemas.TelemetryPacketIn,
    context: AuthContext = Depends(require_roles("owner", "admin", "manager")),
    db: Session = Depends(get_db),
):
    packets = payload.packets if isinstance(payload, schemas.TelemetryBatchIn) else [payload]
    grouped: dict[int, list[dict]] = {}
    meters_by_id: dict[int, models.SmartMeter] = {}
    meter_cache: dict[str, models.SmartMeter] = {}

    for pkt in packets:
        ref = pkt.meter_id.strip()
        meter = meter_cache.get(ref)
        if meter is None:
            meter = _resolve_meter_by_ref(db, ref, context.organization.id)
            meter_cache[ref] = meter
        meters_by_id[meter.id] = meter
        ts = _parse_utc_naive(pkt.timestamp)
        voltage = float(pkt.voltage_v)
        pf = float(pkt.power_factor)
        current = float(pkt.current_a) if pkt.current_a is not None else round(
            (pkt.active_power_kw * 1000.0) / max(voltage * pf, 1.0), 3
        )
        grouped.setdefault(meter.id, []).append({
            "recorded_at": ts,
            "active_power_kw": round(float(pkt.active_power_kw), 4),
            "voltage_v": round(voltage, 2),
            "current_a": round(current, 3),
            "power_factor": round(pf, 3),
            "ambient_temp_c": round(float(pkt.ambient_temp_c), 2),
            "kwh_energy": round(float(pkt.active_power_kw), 4),
            "is_interpolated": False,
            "source": pkt.source,
        })

    total_ingested = 0
    total_dedup = 0
    total_anomalies = 0
    for mid, rows in grouped.items():
        ing, dedup = _upsert_telemetry_rows(db, context.organization.id, mid, rows)
        total_ingested += ing
        total_dedup += dedup
        total_anomalies += _sync_anomalies_for_meter(
            db, context.organization.id, meters_by_id[mid], live_rows=rows
        )

    return schemas.TelemetryIngestResponse(
        ingested_count=total_ingested,
        deduplicated_count=total_dedup,
        anomalies_detected=total_anomalies,
        message=f"Ingested {total_ingested} telemetry packet(s); flagged {total_anomalies} anomaly alert(s).",
    )


@router.post("/telemetry/upload-csv", response_model=schemas.TelemetryIngestResponse)
def upload_telemetry_csv(
    meter_id: int = Query(..., gt=0),
    file: UploadFile = File(...),
    context: AuthContext = Depends(require_roles("owner", "admin", "manager")),
    db: Session = Depends(get_db),
):
    upload_limiter.check(str(context.user.id))
    meter = _get_meter_or_404(db, meter_id, context.organization.id)

    if file.size is not None and file.size > MAX_TELEMETRY_CSV_BYTES:
        raise HTTPException(status_code=413, detail="CSV files must be 10 MB or smaller.")

    content = file.file.read(MAX_TELEMETRY_CSV_BYTES + 1)
    if len(content) > MAX_TELEMETRY_CSV_BYTES:
        raise HTTPException(status_code=413, detail="CSV files must be 10 MB or smaller.")

    parsed_rows = []
    try:
        text = content.decode("utf-8-sig")
        reader = csv.DictReader(io.StringIO(text))
        if not reader.fieldnames:
            raise HTTPException(status_code=422, detail="The telemetry CSV file is empty.")

        header_map = {h.strip().lower(): h for h in reader.fieldnames}
        ts_key = next((k for k in ("timestamp", "recorded_at", "datetime", "time", "date") if k in header_map), None)
        pwr_key = next((k for k in ("active_power_kw", "power_kw", "kw", "kwh", "kwh_reading", "load_kw") if k in header_map), None)
        if not ts_key or not pwr_key:
            raise HTTPException(
                status_code=422,
                detail="CSV must include 'timestamp' (or 'recorded_at') and 'active_power_kw' (or 'kwh') columns.",
            )

        v_key = next((k for k in ("voltage_v", "voltage") if k in header_map), None)
        c_key = next((k for k in ("current_a", "current") if k in header_map), None)
        pf_key = next((k for k in ("power_factor", "pf") if k in header_map), None)
        temp_key = next((k for k in ("ambient_temp_c", "temperature", "temp_c") if k in header_map), None)

        for idx, row in enumerate(reader, start=2):
            if idx > MAX_TELEMETRY_CSV_ROWS + 1:
                raise HTTPException(status_code=413, detail=f"CSV may contain at most {MAX_TELEMETRY_CSV_ROWS} telemetry rows.")
            raw_ts = (row.get(header_map[ts_key]) or "").strip()
            raw_pwr = (row.get(header_map[pwr_key]) or "").strip()
            if not raw_ts or not raw_pwr:
                continue
            try:
                ts = _parse_utc_naive(raw_ts)
                pwr = float(raw_pwr.replace(",", ""))
                if not math.isfinite(pwr) or pwr < 0:
                    continue

                raw_v = (row.get(header_map[v_key]) or "").strip() if v_key else ""
                voltage = float(raw_v) if raw_v else 230.0
                raw_pf = (row.get(header_map[pf_key]) or "").strip() if pf_key else ""
                pf = float(raw_pf) if raw_pf else 0.95
                if not math.isfinite(voltage) or voltage < 0 or not math.isfinite(pf):
                    continue
                pf = max(0.0, min(1.0, pf))

                raw_c = (row.get(header_map[c_key]) or "").strip() if c_key else ""
                current = float(raw_c) if raw_c else (pwr * 1000.0) / max(voltage * pf, 1.0)
                raw_t = (row.get(header_map[temp_key]) or "").strip() if temp_key else ""
                temp = float(raw_t) if raw_t else 26.0
                if not math.isfinite(current) or current < 0 or not math.isfinite(temp) or temp < -50 or temp > 100:
                    continue
            except (ValueError, TypeError, OverflowError):
                continue

            parsed_rows.append({
                "recorded_at": ts,
                "active_power_kw": round(pwr, 4),
                "voltage_v": round(voltage, 2),
                "current_a": round(current, 3),
                "power_factor": round(pf, 3),
                "ambient_temp_c": round(temp, 2),
                "kwh_energy": round(pwr, 4),
                "is_interpolated": False,
                "source": "csv_upload",
            })
    except HTTPException:
        raise
    except (UnicodeDecodeError, csv.Error) as exc:
        raise HTTPException(status_code=422, detail="Could not read telemetry CSV file.") from exc

    if not parsed_rows:
        raise HTTPException(status_code=422, detail="No valid telemetry rows found in the CSV file.")

    # Fill missing hourly intervals via linear interpolation before persisting
    raw_df = pd.DataFrame(parsed_rows).drop_duplicates(subset=["recorded_at"], keep="last").sort_values("recorded_at")
    dedup_count = len(parsed_rows) - len(raw_df)
    raw_df["hour_bucket"] = raw_df["recorded_at"].dt.floor("h")
    hourly = raw_df.groupby("hour_bucket", as_index=True).agg({
        "active_power_kw": "mean",
        "voltage_v": "mean",
        "current_a": "mean",
        "power_factor": "mean",
        "ambient_temp_c": "mean",
    }).sort_index()
    hourly["kwh_energy"] = hourly["active_power_kw"]
    span_hours = (hourly.index.max() - hourly.index.min()).total_seconds() / 3600.0
    if span_hours > ml_engine.MAX_TELEMETRY_SPAN_HOURS:
        raise HTTPException(status_code=422, detail="Telemetry CSV time span cannot exceed 366 days.")
    full_idx = pd.date_range(start=hourly.index.min(), end=hourly.index.max(), freq="1h")
    missing_mask = ~full_idx.isin(hourly.index)
    interpolated_count = int(missing_mask.sum())
    hourly = hourly.reindex(full_idx).interpolate(method="linear", limit_direction="both")

    clean_rows = []
    for i, (ts, r) in enumerate(hourly.iterrows()):
        clean_rows.append({
            "recorded_at": ts.to_pydatetime(),
            "active_power_kw": round(float(r["active_power_kw"]), 4),
            "voltage_v": round(float(r["voltage_v"]), 2),
            "current_a": round(float(r["current_a"]), 3),
            "power_factor": round(float(r["power_factor"]), 3),
            "ambient_temp_c": round(float(r["ambient_temp_c"]), 2),
            "kwh_energy": round(float(r["kwh_energy"]), 4),
            "is_interpolated": bool(missing_mask[i]),
            "source": "csv_upload",
        })

    ingested, extra_dedup = _upsert_telemetry_rows(db, context.organization.id, meter.id, clean_rows)
    anomalies_created = _sync_anomalies_for_meter(db, context.organization.id, meter)

    return schemas.TelemetryIngestResponse(
        ingested_count=ingested,
        interpolated_count=interpolated_count,
        deduplicated_count=dedup_count + extra_dedup,
        anomalies_detected=anomalies_created,
        message=(
            f"Imported {ingested} hourly telemetry points ({interpolated_count} interpolated gaps, "
            f"{anomalies_created} anomalies flagged)."
        ),
    )


@router.post("/telemetry/simulate/{meter_id}", response_model=schemas.TelemetryIngestResponse)
def simulate_meter_telemetry(
    meter_id: int,
    payload: schemas.TelemetrySimulateRequest,
    context: AuthContext = Depends(require_roles("owner", "admin", "manager")),
    db: Session = Depends(get_db),
):
    meter = _get_meter_or_404(db, meter_id, context.organization.id)
    rows = ml_engine.generate_synthetic_telemetry(
        rated_capacity_kw=meter.rated_capacity_kw,
        meter_type=meter.meter_type,
        days=payload.days,
        inject_anomalies=payload.inject_anomalies,
        anomaly_profile=payload.anomaly_profile,
        seed=42 + meter.id,
    )
    ingested, dedup = _upsert_telemetry_rows(db, context.organization.id, meter.id, rows)
    anomalies_created = _sync_anomalies_for_meter(db, context.organization.id, meter)
    return schemas.TelemetryIngestResponse(
        ingested_count=ingested,
        deduplicated_count=dedup,
        anomalies_detected=anomalies_created,
        message=f"Simulated {ingested} hourly readings for {meter.meter_code}; detected {anomalies_created} anomaly alert(s).",
    )


@router.get("/telemetry/readings/{meter_id}", response_model=List[schemas.TelemetryReadingView])
def get_meter_telemetry_readings(
    meter_id: int,
    limit: int = Query(168, ge=1, le=2000),
    context: AuthContext = Depends(require_roles("owner", "admin", "manager", "staff")),
    db: Session = Depends(get_db),
):
    _get_meter_or_404(db, meter_id, context.organization.id)
    rows = (
        db.query(models.TelemetryReading)
        .filter(
            models.TelemetryReading.organization_id == context.organization.id,
            models.TelemetryReading.meter_id == meter_id,
        )
        .order_by(models.TelemetryReading.recorded_at.desc())
        .limit(limit)
        .all()
    )
    return list(reversed(rows))


# Feature Engineering Inspection


@router.get("/ml/features/{meter_id}", response_model=schemas.FeatureMatrixSummaryView)
def inspect_feature_matrix(
    meter_id: int,
    sample_size: int = Query(12, ge=1, le=72),
    context: AuthContext = Depends(require_roles("owner", "admin", "manager", "staff")),
    db: Session = Depends(get_db),
):
    meter = _get_meter_or_404(db, meter_id, context.organization.id)
    readings = (
        db.query(models.TelemetryReading)
        .filter(
            models.TelemetryReading.organization_id == context.organization.id,
            models.TelemetryReading.meter_id == meter.id,
        )
        .order_by(models.TelemetryReading.recorded_at.asc())
        .all()
    )
    try:
        df, total_raw, interpolated = ml_engine.build_hourly_feature_frame(readings)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if df.empty:
        return schemas.FeatureMatrixSummaryView(
            meter_id=meter.id,
            meter_code=meter.meter_code,
            total_raw_points=0,
            hourly_points=0,
            interpolated_points=0,
            feature_columns=ml_engine.FEATURE_COLUMNS,
            samples=[],
        )

    tail = df.tail(sample_size)
    samples = []
    for ts, row in tail.iterrows():
        samples.append(schemas.FeatureRowSample(
            timestamp=ts.strftime("%Y-%m-%d %H:%M"),
            active_power_kw=round(float(row["active_power_kw"]), 3),
            hour_sin=round(float(row["hour_sin"]), 4),
            hour_cos=round(float(row["hour_cos"]), 4),
            dow_sin=round(float(row["dow_sin"]), 4),
            dow_cos=round(float(row["dow_cos"]), 4),
            is_weekend=int(row["is_weekend"]),
            lag_1h=round(float(row["lag_1h"]), 3),
            lag_24h=round(float(row["lag_24h"]), 3),
            lag_168h=round(float(row["lag_168h"]), 3),
            roll_mean_3h=round(float(row["roll_mean_3h"]), 3),
            roll_mean_24h=round(float(row["roll_mean_24h"]), 3),
            roll_std_24h=round(float(row["roll_std_24h"]), 3),
            ambient_temp_c=round(float(row["ambient_temp_c"]), 2),
            cooling_degree_c=round(float(row["cooling_degree_c"]), 2),
        ))

    return schemas.FeatureMatrixSummaryView(
        meter_id=meter.id,
        meter_code=meter.meter_code,
        total_raw_points=total_raw,
        hourly_points=len(df),
        interpolated_points=interpolated,
        feature_columns=ml_engine.FEATURE_COLUMNS,
        samples=samples,
    )


# Short-Term Load Forecasting (STLF) & Model Registry


@router.post("/forecasts/train/{meter_id}", response_model=schemas.ForecastSeriesResponse)
def train_stlf_models(
    meter_id: int,
    horizon_hours: int = Query(24, ge=1, le=168),
    context: AuthContext = Depends(require_roles("owner", "admin", "manager")),
    db: Session = Depends(get_db),
):
    meter = _get_meter_or_404(db, meter_id, context.organization.id)
    readings = (
        db.query(models.TelemetryReading)
        .filter(
            models.TelemetryReading.organization_id == context.organization.id,
            models.TelemetryReading.meter_id == meter.id,
        )
        .order_by(models.TelemetryReading.recorded_at.asc())
        .all()
    )
    try:
        trained = ml_engine.train_and_evaluate_stlf(
            readings=readings,
            organization_id=context.organization.id,
            meter_id=meter.id,
            meter_code=meter.meter_code,
            horizon_hours=horizon_hours,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    # Clear prior models/forecasts for this meter and record fresh evaluation run
    db.query(models.LoadForecast).filter(
        models.LoadForecast.organization_id == context.organization.id,
        models.LoadForecast.meter_id == meter.id,
    ).delete()
    db.query(models.MLModel).filter(
        models.MLModel.organization_id == context.organization.id,
        models.MLModel.meter_id == meter.id,
    ).delete()
    db.flush()

    saved_models: list[models.MLModel] = []
    prod_model: models.MLModel | None = None
    for m_info in trained["models"]:
        row = models.MLModel(
            organization_id=context.organization.id,
            meter_id=meter.id,
            **m_info,
        )
        db.add(row)
        db.flush()
        saved_models.append(row)
        if row.is_production:
            prod_model = row

    # Record IsolationForest entry in registry as well
    iso_row = models.MLModel(
        organization_id=context.organization.id,
        meter_id=meter.id,
        model_name=f"{meter.meter_code} · IsolationForest",
        algorithm="IsolationForest",
        horizon_hours=horizon_hours,
        training_samples=len(trained["feature_frame"]),
        residual_std=0.0,
        artifact_path=trained["isolation_forest_path"],
        is_production=True,
    )
    db.add(iso_row)
    db.flush()

    slabs = _ensure_org_slabs(db, context.organization)
    if prod_model is not None:
        forecast_points = ml_engine.generate_forecasts_from_artifact(
            df=trained["feature_frame"],
            artifact_path=prod_model.artifact_path,
            residual_std=prod_model.residual_std,
            horizon_hours=horizon_hours,
            slabs=slabs,
            fallback_rate=context.organization.effective_tariff_rate,
        )
        for pt in forecast_points:
            db.add(models.LoadForecast(
                organization_id=context.organization.id,
                meter_id=meter.id,
                model_id=prod_model.id,
                **pt,
            ))

    db.commit()
    _sync_anomalies_for_meter(db, context.organization.id, meter)
    return get_meter_forecasts(meter_id=meter.id, horizon_hours=horizon_hours, context=context, db=db)


@router.post("/forecasts/generate/{meter_id}", response_model=schemas.ForecastSeriesResponse)
def generate_meter_forecast(
    meter_id: int,
    horizon_hours: int = Query(24, ge=1, le=168),
    context: AuthContext = Depends(require_roles("owner", "admin", "manager")),
    db: Session = Depends(get_db),
):
    meter = _get_meter_or_404(db, meter_id, context.organization.id)
    prod_model = (
        db.query(models.MLModel)
        .filter(
            models.MLModel.organization_id == context.organization.id,
            models.MLModel.meter_id == meter.id,
            models.MLModel.is_production.is_(True),
            models.MLModel.algorithm != "IsolationForest",
        )
        .order_by(models.MLModel.trained_at.desc())
        .first()
    )
    if not prod_model:
        return train_stlf_models(meter_id=meter.id, horizon_hours=horizon_hours, context=context, db=db)

    readings = (
        db.query(models.TelemetryReading)
        .filter(
            models.TelemetryReading.organization_id == context.organization.id,
            models.TelemetryReading.meter_id == meter.id,
        )
        .order_by(models.TelemetryReading.recorded_at.asc())
        .all()
    )
    try:
        df, _, _ = ml_engine.build_hourly_feature_frame(readings)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if df.empty:
        raise HTTPException(status_code=422, detail="No telemetry readings available for forecasting.")

    slabs = _ensure_org_slabs(db, context.organization)
    try:
        forecast_points = ml_engine.generate_forecasts_from_artifact(
            df=df,
            artifact_path=prod_model.artifact_path,
            residual_std=prod_model.residual_std,
            horizon_hours=horizon_hours,
            slabs=slabs,
            fallback_rate=context.organization.effective_tariff_rate,
        )
    except FileNotFoundError:
        return train_stlf_models(meter_id=meter.id, horizon_hours=horizon_hours, context=context, db=db)
    db.query(models.LoadForecast).filter(
        models.LoadForecast.organization_id == context.organization.id,
        models.LoadForecast.meter_id == meter.id,
    ).delete()
    for pt in forecast_points:
        db.add(models.LoadForecast(
            organization_id=context.organization.id,
            meter_id=meter.id,
            model_id=prod_model.id,
            **pt,
        ))
    prod_model.horizon_hours = horizon_hours
    db.commit()
    return get_meter_forecasts(meter_id=meter.id, horizon_hours=horizon_hours, context=context, db=db)


@router.post("/ml/models/{model_id}/promote", response_model=schemas.MLModelView)
def promote_ml_model(
    model_id: int,
    context: AuthContext = Depends(require_roles("owner", "admin", "manager")),
    db: Session = Depends(get_db),
):
    target = (
        db.query(models.MLModel)
        .filter(
            models.MLModel.id == model_id,
            models.MLModel.organization_id == context.organization.id,
        )
        .first()
    )
    if not target or target.algorithm == "IsolationForest":
        raise HTTPException(status_code=404, detail="Forecasting model not found.")

    siblings = (
        db.query(models.MLModel)
        .filter(
            models.MLModel.organization_id == context.organization.id,
            models.MLModel.meter_id == target.meter_id,
            models.MLModel.algorithm != "IsolationForest",
        )
        .all()
    )
    for sib in siblings:
        sib.is_production = (sib.id == target.id)
    db.commit()
    db.refresh(target)
    return target


@router.get("/forecasts/{meter_id}", response_model=schemas.ForecastSeriesResponse)
def get_meter_forecasts(
    meter_id: int,
    horizon_hours: int = Query(168, ge=1, le=168),
    context: AuthContext = Depends(require_roles("owner", "admin", "manager", "staff")),
    db: Session = Depends(get_db),
):
    meter = _get_meter_or_404(db, meter_id, context.organization.id)
    models_list = (
        db.query(models.MLModel)
        .filter(
            models.MLModel.organization_id == context.organization.id,
            models.MLModel.meter_id == meter.id,
            models.MLModel.algorithm != "IsolationForest",
        )
        .order_by(models.MLModel.rmse_score.asc())
        .all()
    )
    prod_model = next((m for m in models_list if m.is_production), None)

    actual_rows = list(reversed(
        db.query(models.TelemetryReading)
        .filter(
            models.TelemetryReading.organization_id == context.organization.id,
            models.TelemetryReading.meter_id == meter.id,
        )
        .order_by(models.TelemetryReading.recorded_at.desc())
        .limit(72)
        .all()
    ))

    forecast_rows = (
        db.query(models.LoadForecast)
        .filter(
            models.LoadForecast.organization_id == context.organization.id,
            models.LoadForecast.meter_id == meter.id,
        )
        .order_by(models.LoadForecast.horizon_step.asc())
        .limit(horizon_hours)
        .all()
    )

    total_kwh = round(sum(float(f.predicted_kw) for f in forecast_rows), 2)
    total_cost = round(sum(float(f.projected_cost) for f in forecast_rows), 2)

    return schemas.ForecastSeriesResponse(
        meter=meter,
        production_model=prod_model,
        models=models_list,
        actual_series=actual_rows,
        forecast_series=[
            schemas.LoadForecastPointView(
                target_timestamp=f.target_timestamp,
                horizon_step=f.horizon_step,
                predicted_kw=f.predicted_kw,
                lower_bound_kw=f.lower_bound_kw,
                upper_bound_kw=f.upper_bound_kw,
                tariff_rate=f.tariff_rate,
                projected_cost=f.projected_cost,
            )
            for f in forecast_rows
        ],
        total_projected_kwh=total_kwh,
        total_projected_cost=total_cost,
    )


# Hybrid Anomaly Detection & Evaluation Benchmark


@router.get("/anomalies/", response_model=List[schemas.AnomalyAlertView])
def list_anomalies(
    meter_id: int | None = Query(None),
    status: str | None = Query("all"),
    context: AuthContext = Depends(require_roles("owner", "admin", "manager", "staff")),
    db: Session = Depends(get_db),
):
    query = db.query(models.AnomalyAlert).filter(models.AnomalyAlert.organization_id == context.organization.id)
    if meter_id is not None:
        query = query.filter(models.AnomalyAlert.meter_id == meter_id)
    if status and status != "all":
        query = query.filter(models.AnomalyAlert.status == status)

    alerts = query.order_by(models.AnomalyAlert.detected_at.desc()).limit(250).all()
    meters = {
        m.id: m
        for m in db.query(models.SmartMeter).filter(models.SmartMeter.organization_id == context.organization.id).all()
    }
    output = []
    for a in alerts:
        m = meters.get(a.meter_id)
        output.append(schemas.AnomalyAlertView(
            id=a.id,
            organization_id=a.organization_id,
            meter_id=a.meter_id,
            meter_code=m.meter_code if m else None,
            zone_name=m.zone_name if m else None,
            detected_at=a.detected_at,
            anomaly_type=a.anomaly_type,
            severity=a.severity,
            actual_kw=a.actual_kw,
            expected_kw=a.expected_kw,
            residual_kw=a.residual_kw,
            anomaly_score=a.anomaly_score,
            detection_method=a.detection_method,
            status=a.status,
            resolution_note=a.resolution_note,
            resolved_at=a.resolved_at,
        ))
    return output


@router.post("/anomalies/scan/{meter_id}", response_model=List[schemas.AnomalyAlertView])
def scan_meter_anomalies(
    meter_id: int,
    context: AuthContext = Depends(require_roles("owner", "admin", "manager")),
    db: Session = Depends(get_db),
):
    meter = _get_meter_or_404(db, meter_id, context.organization.id)
    _sync_anomalies_for_meter(db, context.organization.id, meter)
    return list_anomalies(meter_id=meter.id, status="all", context=context, db=db)


@router.patch("/anomalies/{alert_id}", response_model=schemas.AnomalyAlertView)
def resolve_anomaly(
    alert_id: int,
    payload: schemas.AnomalyResolveRequest,
    context: AuthContext = Depends(require_roles("owner", "admin", "manager")),
    db: Session = Depends(get_db),
):
    alert = (
        db.query(models.AnomalyAlert)
        .filter(
            models.AnomalyAlert.id == alert_id,
            models.AnomalyAlert.organization_id == context.organization.id,
        )
        .first()
    )
    if not alert:
        raise HTTPException(status_code=404, detail="Anomaly alert not found.")

    alert.status = payload.status
    if payload.resolution_note.strip():
        alert.resolution_note = payload.resolution_note.strip()
    if payload.status == "resolved":
        alert.resolved_by_id = context.user.id
        alert.resolved_at = models.utc_now()
    db.commit()
    db.refresh(alert)

    meter = _get_meter_or_404(db, alert.meter_id, context.organization.id)
    return schemas.AnomalyAlertView(
        id=alert.id,
        organization_id=alert.organization_id,
        meter_id=alert.meter_id,
        meter_code=meter.meter_code,
        zone_name=meter.zone_name,
        detected_at=alert.detected_at,
        anomaly_type=alert.anomaly_type,
        severity=alert.severity,
        actual_kw=alert.actual_kw,
        expected_kw=alert.expected_kw,
        residual_kw=alert.residual_kw,
        anomaly_score=alert.anomaly_score,
        detection_method=alert.detection_method,
        status=alert.status,
        resolution_note=alert.resolution_note,
        resolved_at=alert.resolved_at,
    )


@router.post("/anomalies/benchmark/{meter_id}", response_model=schemas.AnomalyBenchmarkResult)
def run_anomaly_benchmark(
    meter_id: int,
    context: AuthContext = Depends(require_roles("owner", "admin", "manager", "staff")),
    db: Session = Depends(get_db),
):
    meter = _get_meter_or_404(db, meter_id, context.organization.id)
    readings = (
        db.query(models.TelemetryReading)
        .filter(
            models.TelemetryReading.organization_id == context.organization.id,
            models.TelemetryReading.meter_id == meter.id,
        )
        .order_by(models.TelemetryReading.recorded_at.asc())
        .all()
    )
    metrics = ml_engine.evaluate_anomaly_benchmark(readings=readings, rated_capacity_kw=meter.rated_capacity_kw)
    return schemas.AnomalyBenchmarkResult(meter_id=meter.id, meter_code=meter.meter_code, **metrics)


# Time-of-Use (ToU) Tariff Slabs & Optimization


@router.get("/tariffs/slabs/", response_model=List[schemas.TariffSlabView])
def list_tariff_slabs(
    context: AuthContext = Depends(require_roles("owner", "admin", "manager", "staff")),
    db: Session = Depends(get_db),
):
    return _ensure_org_slabs(db, context.organization)


@router.post("/tariffs/slabs/", response_model=schemas.TariffSlabView, status_code=201)
def create_tariff_slab(
    payload: schemas.TariffSlabCreate,
    context: AuthContext = Depends(require_roles("owner", "admin", "manager")),
    db: Session = Depends(get_db),
):
    slab = models.TariffSlab(
        organization_id=context.organization.id,
        slab_name=payload.slab_name.strip(),
        start_hour=payload.start_hour,
        end_hour=payload.end_hour,
        rate_per_kwh=payload.rate_per_kwh,
        is_peak=payload.is_peak,
    )
    db.add(slab)
    db.commit()
    db.refresh(slab)
    return slab


@router.delete("/tariffs/slabs/{slab_id}", status_code=204)
def delete_tariff_slab(
    slab_id: int,
    context: AuthContext = Depends(require_roles("owner", "admin", "manager")),
    db: Session = Depends(get_db),
):
    slab = (
        db.query(models.TariffSlab)
        .filter(
            models.TariffSlab.id == slab_id,
            models.TariffSlab.organization_id == context.organization.id,
        )
        .first()
    )
    if not slab:
        raise HTTPException(status_code=404, detail="Tariff slab not found.")
    db.delete(slab)
    db.commit()


@router.get("/tariffs/projection/{meter_id}", response_model=schemas.TariffProjectionResponse)
def get_tariff_projection(
    meter_id: int,
    context: AuthContext = Depends(require_roles("owner", "admin", "manager", "staff")),
    db: Session = Depends(get_db),
):
    meter = _get_meter_or_404(db, meter_id, context.organization.id)
    slabs = _ensure_org_slabs(db, context.organization)
    readings = (
        db.query(models.TelemetryReading)
        .filter(
            models.TelemetryReading.organization_id == context.organization.id,
            models.TelemetryReading.meter_id == meter.id,
        )
        .order_by(models.TelemetryReading.recorded_at.asc())
        .all()
    )
    forecasts = (
        db.query(models.LoadForecast)
        .filter(
            models.LoadForecast.organization_id == context.organization.id,
            models.LoadForecast.meter_id == meter.id,
        )
        .order_by(models.LoadForecast.horizon_step.asc())
        .all()
    )
    projection = ml_engine.compute_tariff_projection(
        readings=readings,
        forecasts=forecasts,
        slabs=slabs,
        fallback_rate=context.organization.effective_tariff_rate,
    )
    return schemas.TariffProjectionResponse(
        meter_id=meter.id,
        meter_code=meter.meter_code,
        slabs=slabs,
        **projection,
    )


# Downloadable Energy Audit Reports (PDF & CSV)


@router.get("/reports/audit.pdf")
def download_audit_pdf(
    meter_id: int | None = Query(None),
    context: AuthContext = Depends(require_roles("owner", "admin", "manager", "staff")),
    db: Session = Depends(get_db),
):
    org = context.organization
    meters = (
        db.query(models.SmartMeter)
        .filter(models.SmartMeter.organization_id == org.id)
        .order_by(models.SmartMeter.created_at.asc())
        .all()
    )
    if meter_id is not None:
        selected_meter = next((m for m in meters if m.id == meter_id), None)
        if not selected_meter:
            raise HTTPException(status_code=404, detail="Smart meter not found in this organization.")
    else:
        selected_meter = meters[0] if meters else None

    models_q = db.query(models.MLModel).filter(
        models.MLModel.organization_id == org.id,
        models.MLModel.algorithm != "IsolationForest",
    )
    forecasts_q = db.query(models.LoadForecast).filter(models.LoadForecast.organization_id == org.id)
    anomalies_q = db.query(models.AnomalyAlert).filter(models.AnomalyAlert.organization_id == org.id)

    if selected_meter:
        models_q = models_q.filter(models.MLModel.meter_id == selected_meter.id)
        forecasts_q = forecasts_q.filter(models.LoadForecast.meter_id == selected_meter.id)
        anomalies_q = anomalies_q.filter(models.AnomalyAlert.meter_id == selected_meter.id)

    models_list = models_q.order_by(models.MLModel.rmse_score.asc()).all()
    forecasts = forecasts_q.order_by(models.LoadForecast.horizon_step.asc()).all()
    anomalies = anomalies_q.order_by(models.AnomalyAlert.detected_at.desc()).all()

    tariff_projection = None
    if selected_meter:
        slabs = _ensure_org_slabs(db, org)
        readings = (
            db.query(models.TelemetryReading)
            .filter(
                models.TelemetryReading.organization_id == org.id,
                models.TelemetryReading.meter_id == selected_meter.id,
            )
            .order_by(models.TelemetryReading.recorded_at.asc())
            .all()
        )
        tariff_projection = ml_engine.compute_tariff_projection(
            readings=readings,
            forecasts=forecasts,
            slabs=slabs,
            fallback_rate=org.effective_tariff_rate,
        )

    pdf_bytes = report_generator.build_audit_pdf(
        organization=org,
        meters=meters,
        models_list=models_list,
        forecasts=forecasts,
        anomalies=anomalies,
        tariff_projection=tariff_projection,
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": 'attachment; filename="syncspace-energy-audit-report.pdf"',
            "Cache-Control": "no-store",
        },
    )


@router.get("/reports/audit.csv")
def download_audit_csv(
    meter_id: int | None = Query(None),
    context: AuthContext = Depends(require_roles("owner", "admin", "manager", "staff")),
    db: Session = Depends(get_db),
):
    org = context.organization
    meters = (
        db.query(models.SmartMeter)
        .filter(models.SmartMeter.organization_id == org.id)
        .all()
    )
    forecasts_q = db.query(models.LoadForecast).filter(models.LoadForecast.organization_id == org.id)
    anomalies_q = db.query(models.AnomalyAlert).filter(models.AnomalyAlert.organization_id == org.id)
    if meter_id is not None:
        selected_meter = next((m for m in meters if m.id == meter_id), None)
        if not selected_meter:
            raise HTTPException(status_code=404, detail="Smart meter not found in this organization.")
        meters = [selected_meter]
        forecasts_q = forecasts_q.filter(models.LoadForecast.meter_id == meter_id)
        anomalies_q = anomalies_q.filter(models.AnomalyAlert.meter_id == meter_id)

    csv_text = report_generator.build_audit_csv(
        organization=org,
        meters=meters,
        forecasts=forecasts_q.order_by(models.LoadForecast.horizon_step.asc()).all(),
        anomalies=anomalies_q.order_by(models.AnomalyAlert.detected_at.desc()).all(),
    )
    return Response(
        content=("\ufeff" + csv_text).encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="syncspace-energy-audit-export.csv"',
            "Cache-Control": "no-store",
        },
    )
