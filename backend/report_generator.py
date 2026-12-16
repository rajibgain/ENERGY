"""Downloadable PDF & CSV Energy Audit Report generator for SyncSpace."""
from __future__ import annotations

import csv
import html
import io
from datetime import datetime, timezone
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


def _sanitize_csv_cell(value: Any) -> str:
    text = str(value if value is not None else "")
    stripped = text.lstrip()
    if (stripped and stripped[0] in ("=", "+", "-", "@")) or (text and text[0] in ("\t", "\r", "\n")):
        return "'" + text
    return text


def build_audit_pdf(
    organization: Any,
    meters: list[Any],
    models_list: list[Any],
    forecasts: list[Any],
    anomalies: list[Any],
    tariff_projection: dict[str, Any] | None = None,
) -> bytes:
    """Renders a structured multi-section SyncSpace Energy Audit & Load Forecast PDF."""
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=16 * mm,
        rightMargin=16 * mm,
        topMargin=16 * mm,
        bottomMargin=16 * mm,
        title=f"SyncSpace Energy Audit Report - {organization.name}",
    )

    styles = getSampleStyleSheet()
    forest = colors.HexColor("#19362a")
    sage = colors.HexColor("#e8efe2")
    border_col = colors.HexColor("#cfd6c7")
    muted = colors.HexColor("#566055")

    title_style = ParagraphStyle(
        "SyncTitle", parent=styles["Heading1"], fontSize=18, textColor=forest, spaceAfter=4
    )
    subtitle_style = ParagraphStyle(
        "SyncSub", parent=styles["Normal"], fontSize=9.5, textColor=muted, spaceAfter=12
    )
    h2_style = ParagraphStyle(
        "SyncH2", parent=styles["Heading2"], fontSize=12, textColor=forest, spaceBefore=10, spaceAfter=6
    )
    body_style = ParagraphStyle(
        "SyncBody", parent=styles["Normal"], fontSize=9, textColor=colors.HexColor("#222a24"), leading=13
    )

    story = []
    now_str = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    story.append(Paragraph(f"SyncSpace AI — Energy Audit & Load Forecast Report", title_style))
    story.append(
        Paragraph(
            f"Organization: <b>{html.escape(str(organization.name), quote=True)}</b> "
            f"({html.escape(str(organization.organization_type), quote=True)}, "
            f"{html.escape(str(organization.state), quote=True)}) "
            f"| Generated: {now_str}",
            subtitle_style,
        )
    )

    # 1. Executive Summary
    total_forecast_kwh = round(sum(float(f.predicted_kw) for f in forecasts), 2)
    total_forecast_cost = round(sum(float(f.projected_cost) for f in forecasts), 2)
    open_anomalies = sum(1 for a in anomalies if a.status == "open")
    prod_model = next((m for m in models_list if m.is_production), None)

    summary_rows = [
        ["Metric", "Value", "Notes"],
        ["Smart Meters Active", str(sum(1 for m in meters if m.is_active)), f"{len(meters)} total registered meters"],
        [
            "Production STLF Model",
            f"{prod_model.algorithm}" if prod_model else "Not trained",
            f"MAPE {prod_model.mape_score:.2f}% | RMSE {prod_model.rmse_score:.2f} kW | R2 {prod_model.r2_score:.3f}"
            if prod_model and prod_model.mape_score is not None
            else "Run model training to populate",
        ],
        [
            "Projected Demand Horizon",
            f"{total_forecast_kwh:,.1f} kWh",
            f"{len(forecasts)} hourly steps | Est. cost INR {total_forecast_cost:,.0f}",
        ],
        [
            "Anomaly Surveillance",
            f"{len(anomalies)} total ({open_anomalies} open)",
            "Hybrid Isolation Forest + 3-sigma residual detector",
        ],
    ]
    story.append(Paragraph("1. Executive Summary", h2_style))
    t_summary = Table(summary_rows, colWidths=[48 * mm, 45 * mm, 85 * mm])
    t_summary.setStyle(
        TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), forest),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("FONTSIZE", (0, 0), (-1, -1), 8.5),
            ("GRID", (0, 0), (-1, -1), 0.5, border_col),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, sage]),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("PADDING", (0, 0), (-1, -1), 5),
        ])
    )
    story.append(t_summary)
    story.append(Spacer(1, 6))

    # 2. Smart Meters
    story.append(Paragraph("2. Registered Smart Meters", h2_style))
    if meters:
        meter_rows = [["Code", "Zone Name", "Type", "Capacity (kW)", "Location", "Status"]]
        for m in meters[:20]:
            meter_rows.append([
                m.meter_code,
                m.zone_name[:28],
                m.meter_type,
                f"{m.rated_capacity_kw:.1f}",
                (m.location_tag or "—")[:24],
                "Active" if m.is_active else "Inactive",
            ])
        t_meters = Table(meter_rows, colWidths=[24 * mm, 44 * mm, 26 * mm, 24 * mm, 40 * mm, 20 * mm])
        t_meters.setStyle(
            TableStyle([
                ("BACKGROUND", (0, 0), (-1, 0), forest),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 8),
                ("GRID", (0, 0), (-1, -1), 0.4, border_col),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, sage]),
                ("PADDING", (0, 0), (-1, -1), 4),
            ])
        )
        story.append(t_meters)
    else:
        story.append(Paragraph("No smart meters registered yet.", body_style))

    # 3. ML Forecasting Model Benchmark
    story.append(Paragraph("3. Short-Term Load Forecasting Model Evaluation", h2_style))
    if models_list:
        model_rows = [["Model", "Algorithm", "MAPE (%)", "RMSE (kW)", "R2", "1h MAPE", "24h MAPE", "Prod"]]
        for m in models_list[:12]:
            model_rows.append([
                m.model_name[:26],
                m.algorithm,
                f"{m.mape_score:.2f}" if m.mape_score is not None else "—",
                f"{m.rmse_score:.2f}" if m.rmse_score is not None else "—",
                f"{m.r2_score:.3f}" if m.r2_score is not None else "—",
                f"{m.horizon_1h_mape:.2f}%" if m.horizon_1h_mape is not None else "—",
                f"{m.horizon_24h_mape:.2f}%" if m.horizon_24h_mape is not None else "—",
                "YES" if m.is_production else "no",
            ])
        t_models = Table(model_rows, colWidths=[40 * mm, 28 * mm, 18 * mm, 20 * mm, 16 * mm, 20 * mm, 20 * mm, 16 * mm])
        t_models.setStyle(
            TableStyle([
                ("BACKGROUND", (0, 0), (-1, 0), forest),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 7.8),
                ("GRID", (0, 0), (-1, -1), 0.4, border_col),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, sage]),
                ("PADDING", (0, 0), (-1, -1), 4),
            ])
        )
        story.append(t_models)
    else:
        story.append(Paragraph("No trained STLF models recorded yet.", body_style))

    # 4. ToU Tariff & Peak-Shaving Recommendations
    if tariff_projection and tariff_projection.get("slab_breakdown"):
        story.append(Paragraph("4. Time-of-Use (ToU) Cost Projection & Load Shifting", h2_style))
        slab_rows = [["Slab", "Window", "Rate (INR/kWh)", "Peak", "Forecast kWh", "Forecast Cost (INR)"]]
        for s in tariff_projection["slab_breakdown"]:
            slab_rows.append([
                str(s["slab_name"])[:24],
                s["hours_range"],
                f"{s['rate_per_kwh']:.2f}",
                "Peak" if s["is_peak"] else "Off/Normal",
                f"{s['forecast_kwh']:.1f}",
                f"{s['forecast_cost']:.0f}",
            ])
        t_slabs = Table(slab_rows, colWidths=[40 * mm, 28 * mm, 28 * mm, 24 * mm, 26 * mm, 32 * mm])
        t_slabs.setStyle(
            TableStyle([
                ("BACKGROUND", (0, 0), (-1, 0), forest),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 8),
                ("GRID", (0, 0), (-1, -1), 0.4, border_col),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, sage]),
                ("PADDING", (0, 0), (-1, -1), 4),
            ])
        )
        story.append(t_slabs)
        for rec in tariff_projection.get("recommendations", [])[:3]:
            story.append(Spacer(1, 3))
            story.append(
                Paragraph(
                    f"<b>Recommendation:</b> {html.escape(str(rec['title']), quote=True)} "
                    f"({html.escape(str(rec['from_window']), quote=True)} to {html.escape(str(rec['to_window']), quote=True)}) — "
                    f"Est. savings <b>INR {rec['estimated_monthly_savings_inr']:,.0f}/month</b>.",
                    body_style,
                )
            )

    # 5. Anomaly Alerts Log
    story.append(Paragraph("5. Detected Anomalies & Resolution Log", h2_style))
    if anomalies:
        anom_rows = [["Timestamp", "Type", "Severity", "Actual kW", "Expected kW", "Score", "Status"]]
        for a in anomalies[:25]:
            ts_str = a.detected_at.strftime("%Y-%m-%d %H:%M") if hasattr(a.detected_at, "strftime") else str(a.detected_at)[:16]
            anom_rows.append([
                ts_str,
                a.anomaly_type,
                a.severity.upper(),
                f"{a.actual_kw:.2f}",
                f"{a.expected_kw:.2f}",
                f"{a.anomaly_score:.2f}",
                a.status,
            ])
        t_anom = Table(anom_rows, colWidths=[34 * mm, 30 * mm, 20 * mm, 22 * mm, 24 * mm, 18 * mm, 30 * mm])
        t_anom.setStyle(
            TableStyle([
                ("BACKGROUND", (0, 0), (-1, 0), forest),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 7.8),
                ("GRID", (0, 0), (-1, -1), 0.4, border_col),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, sage]),
                ("PADDING", (0, 0), (-1, -1), 4),
            ])
        )
        story.append(t_anom)
    else:
        story.append(Paragraph("No anomalies recorded for this organization.", body_style))

    doc.build(story)
    return buf.getvalue()


def build_audit_csv(
    organization: Any,
    meters: list[Any],
    forecasts: list[Any],
    anomalies: list[Any],
) -> str:
    """Renders a formula-safe CSV audit export combining forecasts and anomaly records."""
    meter_map = {m.id: m.meter_code for m in meters}
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "record_type",
        "organization",
        "meter_code",
        "timestamp",
        "primary_kw",
        "expected_or_lower_kw",
        "upper_bound_kw",
        "category_or_type",
        "severity_or_rate",
        "status_or_cost",
        "note",
    ])

    for f in forecasts:
        writer.writerow([
            "forecast",
            _sanitize_csv_cell(organization.name),
            _sanitize_csv_cell(meter_map.get(f.meter_id, f.meter_id)),
            f.target_timestamp.isoformat() if hasattr(f.target_timestamp, "isoformat") else str(f.target_timestamp),
            round(float(f.predicted_kw), 4),
            round(float(f.lower_bound_kw), 4),
            round(float(f.upper_bound_kw), 4),
            f"horizon_step_{f.horizon_step}",
            round(float(f.tariff_rate), 2),
            round(float(f.projected_cost), 2),
            "",
        ])

    for a in anomalies:
        writer.writerow([
            "anomaly",
            _sanitize_csv_cell(organization.name),
            _sanitize_csv_cell(meter_map.get(a.meter_id, a.meter_id)),
            a.detected_at.isoformat() if hasattr(a.detected_at, "isoformat") else str(a.detected_at),
            round(float(a.actual_kw), 4),
            round(float(a.expected_kw), 4),
            "",
            _sanitize_csv_cell(a.anomaly_type),
            _sanitize_csv_cell(a.severity),
            _sanitize_csv_cell(a.status),
            _sanitize_csv_cell(a.resolution_note or ""),
        ])

    return output.getvalue()
