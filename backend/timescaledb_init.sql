-- Optional PostgreSQL 16 + TimescaleDB Initialization Script for SyncSpace
-- Run after `alembic upgrade head` on a TimescaleDB-enabled PostgreSQL database
-- to convert `telemetry_readings` into a time-partitioned hypertable and create
-- a continuous aggregate for hourly load rollups.

CREATE EXTENSION IF NOT EXISTS timescaledb;

-- Convert telemetry_readings into a hypertable partitioned by recorded_at.
-- Note: TimescaleDB requires partitioning column in any unique constraint/PK.
-- Drop id-only primary key if migrating an existing table, or create composite PK.
SELECT create_hypertable(
    'telemetry_readings',
    by_range('recorded_at'),
    if_not_exists => TRUE,
    migrate_data => TRUE
);

-- Continuous aggregate for fast hourly demand & power-quality summaries
CREATE MATERIALIZED VIEW IF NOT EXISTS telemetry_hourly_rollup
WITH (timescaledb.continuous) AS
SELECT
    time_bucket('1 hour', recorded_at) AS bucket_hour,
    organization_id,
    meter_id,
    AVG(active_power_kw) AS avg_power_kw,
    MAX(active_power_kw) AS peak_power_kw,
    AVG(voltage_v) AS avg_voltage_v,
    AVG(power_factor) AS avg_power_factor,
    SUM(kwh_energy) AS total_kwh
FROM telemetry_readings
GROUP BY bucket_hour, organization_id, meter_id
WITH NO DATA;

SELECT add_continuous_aggregate_policy(
    'telemetry_hourly_rollup',
    start_offset => INTERVAL '7 days',
    end_offset => INTERVAL '1 hour',
    schedule_interval => INTERVAL '1 hour',
    if_not_exists => TRUE
);
