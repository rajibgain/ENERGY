"""add smart grid telemetry, stlf forecasting, anomaly detection, and tou tariff slabs

Revision ID: c3a9f1d2e8b4
Revises: b9412eb49a4d
Create Date: 2026-12-08
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "c3a9f1d2e8b4"
down_revision: Union[str, Sequence[str], None] = "b9412eb49a4d"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    existing = set(sa.inspect(op.get_bind()).get_table_names())

    if "smart_meters" not in existing:
        op.create_table(
            "smart_meters",
            sa.Column("id", sa.Integer(), nullable=False),
            sa.Column("organization_id", sa.Integer(), nullable=False),
            sa.Column("room_id", sa.Integer(), nullable=True),
            sa.Column("meter_code", sa.String(length=50), nullable=False),
            sa.Column("zone_name", sa.String(length=100), nullable=False),
            sa.Column("meter_type", sa.String(length=30), nullable=False),
            sa.Column("rated_capacity_kw", sa.Float(), nullable=False),
            sa.Column("location_tag", sa.String(length=100), nullable=False),
            sa.Column("is_active", sa.Boolean(), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.CheckConstraint(
                "meter_type IN ('main_incomer', 'hvac', 'lighting', 'lab_equipment')",
                name="ck_smart_meter_type",
            ),
            sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["room_id"], ["rooms.id"], ondelete="SET NULL"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("organization_id", "meter_code", name="uq_smart_meter_org_code"),
        )
        with op.batch_alter_table("smart_meters", schema=None) as batch_op:
            batch_op.create_index(batch_op.f("ix_smart_meters_id"), ["id"], unique=False)
            batch_op.create_index(batch_op.f("ix_smart_meters_meter_code"), ["meter_code"], unique=False)
            batch_op.create_index(batch_op.f("ix_smart_meters_organization_id"), ["organization_id"], unique=False)
            batch_op.create_index(batch_op.f("ix_smart_meters_room_id"), ["room_id"], unique=False)

    if "telemetry_readings" not in existing:
        op.create_table(
            "telemetry_readings",
            sa.Column("id", sa.Integer(), nullable=False),
            sa.Column("organization_id", sa.Integer(), nullable=False),
            sa.Column("meter_id", sa.Integer(), nullable=False),
            sa.Column("recorded_at", sa.DateTime(), nullable=False),
            sa.Column("active_power_kw", sa.Float(), nullable=False),
            sa.Column("voltage_v", sa.Float(), nullable=True),
            sa.Column("current_a", sa.Float(), nullable=True),
            sa.Column("power_factor", sa.Float(), nullable=True),
            sa.Column("ambient_temp_c", sa.Float(), nullable=True),
            sa.Column("kwh_energy", sa.Float(), nullable=False),
            sa.Column("is_interpolated", sa.Boolean(), nullable=False),
            sa.Column("source", sa.String(length=40), nullable=False),
            sa.ForeignKeyConstraint(["meter_id"], ["smart_meters.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("meter_id", "recorded_at", name="uq_telemetry_meter_ts"),
        )
        with op.batch_alter_table("telemetry_readings", schema=None) as batch_op:
            batch_op.create_index("ix_telemetry_org_meter_ts", ["organization_id", "meter_id", "recorded_at"], unique=False)
            batch_op.create_index(batch_op.f("ix_telemetry_readings_id"), ["id"], unique=False)
            batch_op.create_index(batch_op.f("ix_telemetry_readings_meter_id"), ["meter_id"], unique=False)
            batch_op.create_index(batch_op.f("ix_telemetry_readings_organization_id"), ["organization_id"], unique=False)
            batch_op.create_index(batch_op.f("ix_telemetry_readings_recorded_at"), ["recorded_at"], unique=False)

    if "ml_models" not in existing:
        op.create_table(
            "ml_models",
            sa.Column("id", sa.Integer(), nullable=False),
            sa.Column("organization_id", sa.Integer(), nullable=False),
            sa.Column("meter_id", sa.Integer(), nullable=True),
            sa.Column("model_name", sa.String(length=100), nullable=False),
            sa.Column("algorithm", sa.String(length=50), nullable=False),
            sa.Column("trained_at", sa.DateTime(), nullable=False),
            sa.Column("mape_score", sa.Float(), nullable=True),
            sa.Column("rmse_score", sa.Float(), nullable=True),
            sa.Column("r2_score", sa.Float(), nullable=True),
            sa.Column("horizon_1h_mape", sa.Float(), nullable=True),
            sa.Column("horizon_24h_mape", sa.Float(), nullable=True),
            sa.Column("horizon_hours", sa.Integer(), nullable=False),
            sa.Column("training_samples", sa.Integer(), nullable=False),
            sa.Column("residual_std", sa.Float(), nullable=False),
            sa.Column("artifact_path", sa.String(length=400), nullable=False),
            sa.Column("is_production", sa.Boolean(), nullable=False),
            sa.ForeignKeyConstraint(["meter_id"], ["smart_meters.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
        )
        with op.batch_alter_table("ml_models", schema=None) as batch_op:
            batch_op.create_index(batch_op.f("ix_ml_models_id"), ["id"], unique=False)
            batch_op.create_index(batch_op.f("ix_ml_models_meter_id"), ["meter_id"], unique=False)
            batch_op.create_index(batch_op.f("ix_ml_models_organization_id"), ["organization_id"], unique=False)

    if "load_forecasts" not in existing:
        op.create_table(
            "load_forecasts",
            sa.Column("id", sa.Integer(), nullable=False),
            sa.Column("organization_id", sa.Integer(), nullable=False),
            sa.Column("meter_id", sa.Integer(), nullable=False),
            sa.Column("model_id", sa.Integer(), nullable=True),
            sa.Column("target_timestamp", sa.DateTime(), nullable=False),
            sa.Column("horizon_step", sa.Integer(), nullable=False),
            sa.Column("predicted_kw", sa.Float(), nullable=False),
            sa.Column("lower_bound_kw", sa.Float(), nullable=False),
            sa.Column("upper_bound_kw", sa.Float(), nullable=False),
            sa.Column("tariff_rate", sa.Float(), nullable=False),
            sa.Column("projected_cost", sa.Float(), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.ForeignKeyConstraint(["meter_id"], ["smart_meters.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["model_id"], ["ml_models.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
        )
        with op.batch_alter_table("load_forecasts", schema=None) as batch_op:
            batch_op.create_index("ix_forecast_org_meter_target", ["organization_id", "meter_id", "target_timestamp"], unique=False)
            batch_op.create_index(batch_op.f("ix_load_forecasts_id"), ["id"], unique=False)
            batch_op.create_index(batch_op.f("ix_load_forecasts_meter_id"), ["meter_id"], unique=False)
            batch_op.create_index(batch_op.f("ix_load_forecasts_organization_id"), ["organization_id"], unique=False)
            batch_op.create_index(batch_op.f("ix_load_forecasts_target_timestamp"), ["target_timestamp"], unique=False)

    if "anomaly_alerts" not in existing:
        op.create_table(
            "anomaly_alerts",
            sa.Column("id", sa.Integer(), nullable=False),
            sa.Column("organization_id", sa.Integer(), nullable=False),
            sa.Column("meter_id", sa.Integer(), nullable=False),
            sa.Column("detected_at", sa.DateTime(), nullable=False),
            sa.Column("anomaly_type", sa.String(length=40), nullable=False),
            sa.Column("severity", sa.String(length=15), nullable=False),
            sa.Column("actual_kw", sa.Float(), nullable=False),
            sa.Column("expected_kw", sa.Float(), nullable=False),
            sa.Column("residual_kw", sa.Float(), nullable=False),
            sa.Column("anomaly_score", sa.Float(), nullable=False),
            sa.Column("detection_method", sa.String(length=40), nullable=False),
            sa.Column("status", sa.String(length=20), nullable=False),
            sa.Column("resolution_note", sa.String(length=1000), nullable=True),
            sa.Column("resolved_by_id", sa.Integer(), nullable=True),
            sa.Column("resolved_at", sa.DateTime(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.CheckConstraint(
                "anomaly_type IN ('peak_spike', 'phantom_load', 'voltage_sag', 'sensor_drop', 'power_factor_drop', 'baseline_drift')",
                name="ck_anomaly_type",
            ),
            sa.CheckConstraint("severity IN ('low', 'medium', 'high', 'critical')", name="ck_anomaly_severity"),
            sa.CheckConstraint("status IN ('open', 'acknowledged', 'resolved')", name="ck_anomaly_status"),
            sa.ForeignKeyConstraint(["meter_id"], ["smart_meters.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["resolved_by_id"], ["users.id"], ondelete="SET NULL"),
            sa.PrimaryKeyConstraint("id"),
        )
        with op.batch_alter_table("anomaly_alerts", schema=None) as batch_op:
            batch_op.create_index("ix_anomaly_org_meter_detected", ["organization_id", "meter_id", "detected_at"], unique=False)
            batch_op.create_index(batch_op.f("ix_anomaly_alerts_detected_at"), ["detected_at"], unique=False)
            batch_op.create_index(batch_op.f("ix_anomaly_alerts_id"), ["id"], unique=False)
            batch_op.create_index(batch_op.f("ix_anomaly_alerts_meter_id"), ["meter_id"], unique=False)
            batch_op.create_index(batch_op.f("ix_anomaly_alerts_organization_id"), ["organization_id"], unique=False)

    if "tariff_slabs" not in existing:
        op.create_table(
            "tariff_slabs",
            sa.Column("id", sa.Integer(), nullable=False),
            sa.Column("organization_id", sa.Integer(), nullable=False),
            sa.Column("slab_name", sa.String(length=60), nullable=False),
            sa.Column("start_hour", sa.Integer(), nullable=False),
            sa.Column("end_hour", sa.Integer(), nullable=False),
            sa.Column("rate_per_kwh", sa.Float(), nullable=False),
            sa.Column("is_peak", sa.Boolean(), nullable=False),
            sa.CheckConstraint("start_hour >= 0 AND start_hour <= 23", name="ck_tariff_slab_start_hour"),
            sa.CheckConstraint("end_hour >= 0 AND end_hour <= 23", name="ck_tariff_slab_end_hour"),
            sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
        )
        with op.batch_alter_table("tariff_slabs", schema=None) as batch_op:
            batch_op.create_index(batch_op.f("ix_tariff_slabs_id"), ["id"], unique=False)
            batch_op.create_index(batch_op.f("ix_tariff_slabs_organization_id"), ["organization_id"], unique=False)


def downgrade() -> None:
    op.drop_table("tariff_slabs")
    op.drop_table("anomaly_alerts")
    op.drop_table("load_forecasts")
    op.drop_table("ml_models")
    op.drop_table("telemetry_readings")
    op.drop_table("smart_meters")
