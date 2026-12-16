from datetime import date, datetime, time, timezone
import math
from typing import Literal, Optional
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


Role = Literal["owner", "admin", "manager", "staff"]
_CANONICAL_SCHEDULE_DAYS = {
    "monday": "Monday",
    "tuesday": "Tuesday",
    "wednesday": "Wednesday",
    "thursday": "Thursday",
    "friday": "Friday",
    "saturday": "Saturday",
    "sunday": "Sunday",
    "everyday": "Everyday",
    "daily": "Daily",
    "all days": "All days",
}


def canonical_schedule_day(value: str) -> str:
    cleaned = str(value or "").strip()
    return _CANONICAL_SCHEDULE_DAYS.get(cleaned.lower(), cleaned)


def _ensure_utc(value: Optional[datetime]) -> Optional[datetime]:
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def _strip_non_empty(value: Optional[str], field_label: str, min_length: int = 1) -> Optional[str]:
    if value is None:
        return None
    cleaned = value.strip()
    if len(cleaned) < min_length:
        raise ValueError(f"{field_label} must be at least {min_length} non-whitespace character(s).")
    return cleaned


def _require_finite(value: Optional[float], field_label: str) -> Optional[float]:
    if value is not None and not math.isfinite(value):
        raise ValueError(f"{field_label} must be a finite number.")
    return value


def validate_strong_password(value: str) -> str:
    checks = {
        "12 or more characters": len(value) >= 12,
        "a lowercase letter": any("a" <= char <= "z" for char in value),
        "an uppercase letter": any("A" <= char <= "Z" for char in value),
        "a number": any("0" <= char <= "9" for char in value),
        "a symbol": any(not char.isspace() and (not char.isascii() or not char.isalnum()) for char in value),
    }
    missing = [requirement for requirement, passed in checks.items() if not passed]
    if missing:
        raise ValueError("Password must include " + ", ".join(missing) + ".")
    return value


class OrganizationView(BaseModel):
    id: int
    name: str
    organization_type: str
    state: str
    tariff_rate: float
    tariff_mode: Literal["flat", "time_of_use"] = "flat"
    peak_tariff_rate: float = 8.0
    offpeak_tariff_rate: float = 8.0
    peak_start_time: time = time(17, 0)
    peak_end_time: time = time(22, 0)
    effective_tariff_rate: float = 8.0
    carbon_factor: float
    operating_hours: float
    bbps_partner: str = "Setu"
    payment_portal_url: str = ""

    model_config = ConfigDict(from_attributes=True)


class OrganizationUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    organization_type: Optional[str] = Field(default=None, min_length=2, max_length=60)
    state: Optional[str] = Field(default=None, min_length=2, max_length=80)
    tariff_rate: Optional[float] = Field(default=None, ge=0, le=1000)
    tariff_mode: Optional[Literal["flat", "time_of_use"]] = None
    peak_tariff_rate: Optional[float] = Field(default=None, ge=0, le=1000)
    offpeak_tariff_rate: Optional[float] = Field(default=None, ge=0, le=1000)
    peak_start_time: Optional[time] = None
    peak_end_time: Optional[time] = None
    carbon_factor: Optional[float] = Field(default=None, ge=0, le=3)
    operating_hours: Optional[float] = Field(default=None, gt=0, le=24)
    bbps_partner: Optional[str] = Field(default=None, min_length=2, max_length=80)
    payment_portal_url: Optional[str] = Field(default=None, max_length=500)

    @field_validator("name", "organization_type", "state", "bbps_partner")
    @classmethod
    def org_update_text_not_blank(cls, value, info):
        return _strip_non_empty(value, info.field_name.replace("_", " ").title(), min_length=2)

    @field_validator("tariff_rate", "peak_tariff_rate", "offpeak_tariff_rate", "carbon_factor", "operating_hours")
    @classmethod
    def org_update_floats_finite(cls, value, info):
        return _require_finite(value, info.field_name.replace("_", " ").title())

    @field_validator("payment_portal_url")
    @classmethod
    def provider_url_requires_https(cls, value):
        if value is None:
            return value
        cleaned = value.strip()
        if not cleaned:
            return ""
        parsed = urlsplit(cleaned)
        if parsed.scheme.lower() != "https" or not parsed.netloc or parsed.username or parsed.password:
            raise ValueError("The provider bill-pay URL must be a valid HTTPS URL.")
        return cleaned


class UserView(BaseModel):
    id: int
    email: str
    full_name: str

    model_config = ConfigDict(from_attributes=True)


class SessionView(BaseModel):
    user: UserView
    organization: OrganizationView
    role: Role


class RegisterRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    full_name: str = Field(min_length=2, max_length=120)
    password: str = Field(min_length=12, max_length=128)
    organization_name: str = Field(min_length=2, max_length=120)
    organization_type: str = Field(default="Other", min_length=2, max_length=60)
    state: str = Field(default="Maharashtra", min_length=2, max_length=80)

    @field_validator("password")
    @classmethod
    def password_meets_strength_rules(cls, value):
        return validate_strong_password(value)

    @field_validator("full_name", "organization_name", "organization_type", "state")
    @classmethod
    def required_text_not_blank(cls, value, info):
        return _strip_non_empty(value, info.field_name.replace("_", " ").title(), min_length=2)


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=128)


class ForgotPasswordRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)


class ResetPasswordRequest(BaseModel):
    token: str = Field(min_length=10)
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("new_password")
    @classmethod
    def password_meets_rules(cls, value):
        return validate_strong_password(value)


class GoogleLoginRequest(BaseModel):
    credential: str = Field(min_length=100, max_length=8192)


class GoogleRegisterRequest(GoogleLoginRequest):
    organization_name: str = Field(min_length=2, max_length=120)
    organization_type: str = Field(default="Other", min_length=2, max_length=60)
    state: str = Field(default="Maharashtra", min_length=2, max_length=80)

    @field_validator("organization_name", "organization_type", "state")
    @classmethod
    def google_org_text_not_blank(cls, value, info):
        return _strip_non_empty(value, info.field_name.replace("_", " ").title(), min_length=2)


class AdvisorHistoryMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=2000)


class AdvisorChatRequest(BaseModel):
    question: str = Field(min_length=1, max_length=1200)
    history: list[AdvisorHistoryMessage] = Field(default_factory=list, max_length=10)

    @field_validator("question")
    @classmethod
    def question_has_text(cls, value):
        if not value.strip():
            raise ValueError("Enter a question for the energy advisor.")
        return value


class InvitationRegisterRequest(BaseModel):
    token: str = Field(min_length=24, max_length=128)
    email: str = Field(min_length=3, max_length=254)
    full_name: str = Field(min_length=2, max_length=120)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("full_name")
    @classmethod
    def full_name_not_blank(cls, value):
        return _strip_non_empty(value, "Full name", min_length=2)


class InvitationCreate(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    role: Literal["admin", "manager", "staff"]


class InvitationView(BaseModel):
    id: int
    email: str
    role: Role
    expires_at: datetime

    model_config = ConfigDict(from_attributes=True)


class SiteFields(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    address: str = Field(default="", max_length=240)
    city: str = Field(default="", max_length=100)
    state: str = Field(min_length=2, max_length=80)
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)

    @field_validator("name", "state")
    @classmethod
    def site_required_text(cls, value, info):
        return _strip_non_empty(value, info.field_name.title(), min_length=2)

    @field_validator("address", "city")
    @classmethod
    def site_optional_text(cls, value):
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def coordinates_are_a_pair(self):
        _require_finite(self.latitude, "Latitude")
        _require_finite(self.longitude, "Longitude")
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Enter both latitude and longitude to place a map pin.")
        return self


class SiteCreate(SiteFields):
    pass


class SiteUpdate(SiteFields):
    pass


class SiteView(SiteFields):
    id: int
    has_schematic: bool = False
    schematic_filename: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class MemberView(BaseModel):
    id: int
    role: Role
    is_active: bool
    user: UserView
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class MemberRoleUpdate(BaseModel):
    role: Literal["admin", "manager", "staff"]


class ApplianceBase(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    power_watts: float = Field(gt=0, le=10_000_000)
    load_factor: float = Field(default=1.0, ge=0.05, le=1.0)
    standby_watts: float = Field(default=0.0, ge=0, le=10_000_000)

    @field_validator("name")
    @classmethod
    def name_not_blank(cls, value):
        return _strip_non_empty(value, "Equipment name", min_length=1)

    @model_validator(mode="after")
    def standby_cannot_exceed_rated_power(self):
        _require_finite(self.power_watts, "Power watts")
        _require_finite(self.load_factor, "Load factor")
        _require_finite(self.standby_watts, "Standby watts")
        if self.standby_watts > self.power_watts * self.load_factor:
            raise ValueError("Standby watts cannot exceed the estimated active load.")
        return self


class ApplianceCreate(ApplianceBase):
    pass


class Appliance(ApplianceBase):
    id: int
    room_id: int

    model_config = ConfigDict(from_attributes=True)


class ApplianceTemplateView(BaseModel):
    id: int
    name: str
    category: str
    power_watts: float
    load_factor: float
    standby_watts: float
    region: str = "IN"
    is_default: bool = True

    model_config = ConfigDict(from_attributes=True)


class ScheduleBase(BaseModel):
    day_of_week: str = Field(min_length=2, max_length=24)
    start_time: time
    end_time: time

    @field_validator("day_of_week")
    @classmethod
    def valid_day_label(cls, value):
        cleaned = _strip_non_empty(value, "Day of week", min_length=2)
        canonical = _CANONICAL_SCHEDULE_DAYS.get(cleaned.lower())
        if not canonical:
            raise ValueError("Day of week must be a weekday (Monday–Sunday) or Everyday/Daily.")
        return canonical

    @model_validator(mode="after")
    def non_zero_schedule_duration(self):
        if self.start_time == self.end_time:
            raise ValueError("Schedule start and end times cannot be identical.")
        return self


class ScheduleCreate(ScheduleBase):
    pass


class Schedule(ScheduleBase):
    id: int
    room_id: int

    model_config = ConfigDict(from_attributes=True)


class RoomBase(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    block: str = Field(min_length=1, max_length=120)
    site_id: Optional[int] = Field(default=None, gt=0)
    zone_type: str = Field(default="general", max_length=60)
    area_sqm: Optional[float] = Field(default=None, gt=0, le=1_000_000)

    @field_validator("name", "block", "zone_type")
    @classmethod
    def room_text_not_blank(cls, value, info):
        return _strip_non_empty(value, info.field_name.replace("_", " ").title(), min_length=1)

    @field_validator("area_sqm")
    @classmethod
    def room_area_finite(cls, value):
        return _require_finite(value, "Floor area")


class RoomCreate(RoomBase):
    appliances: list[ApplianceBase] = Field(default_factory=list, max_length=50)


class RoomUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    block: Optional[str] = Field(default=None, min_length=1, max_length=120)
    site_id: Optional[int] = Field(default=None, gt=0)
    zone_type: Optional[str] = Field(default=None, min_length=1, max_length=60)
    area_sqm: Optional[float] = Field(default=None, gt=0, le=1_000_000)

    @field_validator("name", "block", "zone_type")
    @classmethod
    def room_update_text_not_blank(cls, value, info):
        return _strip_non_empty(value, info.field_name.replace("_", " ").title(), min_length=1)

    @field_validator("area_sqm")
    @classmethod
    def room_update_area_finite(cls, value):
        return _require_finite(value, "Floor area")


class RoomSiteUpdate(BaseModel):
    site_id: int = Field(gt=0)


class Room(RoomBase):
    id: int
    appliances: list[Appliance] = Field(default_factory=list)
    schedules: list[Schedule] = Field(default_factory=list)

    model_config = ConfigDict(from_attributes=True)


class BillCreate(BaseModel):
    biller: str = Field(min_length=2, max_length=120)
    state: str = Field(min_length=2, max_length=80)
    site: str = Field(default="Portfolio", min_length=1, max_length=120)
    reference: str = Field(default="—", max_length=80)
    amount: float = Field(gt=0, le=1_000_000_000)
    due_date: date

    @field_validator("biller", "state")
    @classmethod
    def bill_required_text(cls, value, info):
        return _strip_non_empty(value, info.field_name.title(), min_length=2)

    @field_validator("site")
    @classmethod
    def bill_site_not_blank(cls, value):
        return _strip_non_empty(value, "Site", min_length=1)

    @field_validator("amount")
    @classmethod
    def bill_amount_finite(cls, value):
        return _require_finite(value, "Amount")


class BillPaymentRecord(BaseModel):
    payment_reference: str = Field(min_length=2, max_length=100)

    @field_validator("payment_reference")
    @classmethod
    def payment_ref_not_blank(cls, value):
        return _strip_non_empty(value, "Payment reference", min_length=2)


class BillStatusUpdate(BaseModel):
    status: Literal["due", "void"]


class BillView(BaseModel):
    id: int
    biller: str
    state: str
    site: str
    reference: str
    amount: float
    due_date: date
    status: str
    paid_date: Optional[date] = None
    payment_reference: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


# Meter Readings


class MeterReadingView(BaseModel):
    id: int
    organization_id: int
    room_id: Optional[int] = None
    timestamp: datetime
    kwh_reading: float
    interval_minutes: int
    source: str
    uploaded_at: datetime

    model_config = ConfigDict(from_attributes=True)


class MeterUploadResponse(BaseModel):
    message: str
    imported_count: int
    warnings: list[str] = Field(default_factory=list)


class ModeledVsMeasuredItem(BaseModel):
    period: str
    modeled_kwh: float
    measured_kwh: float
    difference_kwh: float
    difference_pct: float


class ModeledVsMeasuredSummary(BaseModel):
    monthly_data: list[ModeledVsMeasuredItem]
    total_modeled_kwh: float
    total_measured_kwh: float
    net_gap_kwh: float


# Audit Tasks


class AuditTaskCreate(BaseModel):
    title: str = Field(min_length=2, max_length=200)
    description: str = Field(default="", max_length=1000)
    assigned_to: Optional[str] = Field(default=None, max_length=120)
    due_date: Optional[date] = None
    priority: Literal["low", "medium", "high", "critical"] = "medium"
    room_id: Optional[int] = Field(default=None, gt=0)

    @field_validator("title")
    @classmethod
    def title_not_blank(cls, value):
        return _strip_non_empty(value, "Task title", min_length=2)


class AuditTaskUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=2, max_length=200)
    description: Optional[str] = Field(default=None, max_length=1000)
    assigned_to: Optional[str] = Field(default=None, max_length=120)
    due_date: Optional[date] = None
    priority: Optional[Literal["low", "medium", "high", "critical"]] = None
    status: Optional[Literal["open", "in_progress", "completed", "cancelled"]] = None
    room_id: Optional[int] = Field(default=None, gt=0)
    before_reading_kwh: Optional[float] = Field(default=None, ge=0, le=1_000_000_000)
    after_reading_kwh: Optional[float] = Field(default=None, ge=0, le=1_000_000_000)

    @field_validator("title")
    @classmethod
    def update_title_not_blank(cls, value):
        return _strip_non_empty(value, "Task title", min_length=2)

    @field_validator("before_reading_kwh", "after_reading_kwh")
    @classmethod
    def readings_finite(cls, value, info):
        return _require_finite(value, info.field_name)


class AuditTaskView(BaseModel):
    id: int
    organization_id: int
    title: str
    description: str
    assigned_to: Optional[str] = None
    due_date: Optional[date] = None
    status: str
    priority: str
    room_id: Optional[int] = None
    before_reading_kwh: Optional[float] = None
    after_reading_kwh: Optional[float] = None
    verified_savings_kwh: Optional[float] = None
    verified_savings_inr: Optional[float] = None
    created_by_id: int
    created_at: datetime
    updated_at: datetime
    completed_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


# Analytics, Forecasting & Benchmarks


class BillTrendItem(BaseModel):
    month: str
    total_amount: float
    bill_count: int
    avg_amount: float
    rolling_avg: Optional[float] = None
    is_anomaly: bool = False


class HistoricalMonthAmount(BaseModel):
    month: str
    amount: float


class BillForecastView(BaseModel):
    historical_months: list[HistoricalMonthAmount]
    predicted_month: str
    predicted_amount: float
    predicted_kwh: float
    confidence_r2: float
    trend: Literal["increasing", "decreasing", "stable"]


class BenchmarkComparisonView(BaseModel):
    room_id: int
    room_name: str
    zone_type: str
    area_sqm: float
    annual_modeled_kwh: float
    epi_kwh_sqm_year: float
    benchmark_epi: float
    benchmark_label: str
    benchmark_type: Literal["statutory_code", "indicative_space"] = "indicative_space"
    climate_zone: str = "Composite / Warm-Humid Standard"
    rating: Literal["efficient", "standard", "inefficient"]
    percentage_difference: float
    source_citation: str
    benchmark_year: int


# Smart Grid Telemetry, STLF Forecasting, Hybrid Anomalies & ToU Slabs


MeterType = Literal["main_incomer", "hvac", "lighting", "lab_equipment"]
AnomalyType = Literal["peak_spike", "phantom_load", "voltage_sag", "sensor_drop", "power_factor_drop", "baseline_drift"]
AnomalySeverity = Literal["low", "medium", "high", "critical"]
AnomalyStatus = Literal["open", "acknowledged", "resolved"]


class SmartMeterCreate(BaseModel):
    meter_code: str = Field(min_length=2, max_length=50)
    zone_name: str = Field(min_length=2, max_length=100)
    meter_type: MeterType = "main_incomer"
    rated_capacity_kw: float = Field(gt=0, le=100_000, default=50.0)
    location_tag: str = Field(default="", max_length=100)
    room_id: Optional[int] = Field(default=None, gt=0)

    @field_validator("meter_code", "zone_name")
    @classmethod
    def meter_text_not_blank(cls, value, info):
        return _strip_non_empty(value, info.field_name.replace("_", " ").title(), min_length=2)

    @field_validator("rated_capacity_kw")
    @classmethod
    def meter_capacity_finite(cls, value):
        return _require_finite(value, "Rated capacity")


class SmartMeterUpdate(BaseModel):
    zone_name: Optional[str] = Field(default=None, min_length=2, max_length=100)
    meter_type: Optional[MeterType] = None
    rated_capacity_kw: Optional[float] = Field(default=None, gt=0, le=100_000)
    location_tag: Optional[str] = Field(default=None, max_length=100)
    room_id: Optional[int] = Field(default=None, gt=0)
    is_active: Optional[bool] = None

    @field_validator("zone_name")
    @classmethod
    def meter_update_zone_not_blank(cls, value):
        return _strip_non_empty(value, "Zone name", min_length=2)

    @field_validator("rated_capacity_kw")
    @classmethod
    def meter_update_capacity_finite(cls, value):
        return _require_finite(value, "Rated capacity")


class SmartMeterView(BaseModel):
    id: int
    organization_id: int
    room_id: Optional[int] = None
    meter_code: str
    zone_name: str
    meter_type: MeterType
    rated_capacity_kw: float
    location_tag: str
    is_active: bool
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class TelemetryPacketIn(BaseModel):
    meter_id: str = Field(min_length=1, max_length=50, description="Meter code or numeric ID")
    timestamp: Optional[datetime] = None
    active_power_kw: float = Field(ge=0, le=1_000_000)
    voltage_v: float = Field(default=230.0, ge=0, le=100_000)
    current_a: Optional[float] = Field(default=None, ge=0, le=100_000)
    power_factor: float = Field(default=0.95, ge=0.0, le=1.0)
    ambient_temp_c: float = Field(default=26.0, ge=-40, le=80)
    source: str = Field(default="rest_stream", max_length=40)

    @field_validator("meter_id")
    @classmethod
    def telemetry_meter_not_blank(cls, value):
        return _strip_non_empty(value, "Meter ID", min_length=1)

    @field_validator("active_power_kw", "voltage_v", "current_a", "power_factor", "ambient_temp_c")
    @classmethod
    def telemetry_values_finite(cls, value, info):
        return _require_finite(value, info.field_name)


class TelemetryBatchIn(BaseModel):
    packets: list[TelemetryPacketIn] = Field(min_length=1, max_length=5000)


class TelemetryReadingView(BaseModel):
    id: int
    meter_id: int
    recorded_at: datetime
    active_power_kw: float
    voltage_v: Optional[float] = None
    current_a: Optional[float] = None
    power_factor: Optional[float] = None
    ambient_temp_c: Optional[float] = None
    kwh_energy: float
    is_interpolated: bool
    source: str

    @field_validator("recorded_at")
    @classmethod
    def recorded_at_utc(cls, value):
        return _ensure_utc(value)

    model_config = ConfigDict(from_attributes=True)


class TelemetrySimulateRequest(BaseModel):
    days: int = Field(default=14, ge=2, le=60)
    inject_anomalies: bool = True
    anomaly_profile: Literal["mixed", "hvac_surge", "phantom_load", "voltage_sag", "sensor_drop"] = "mixed"


class TelemetryIngestResponse(BaseModel):
    ingested_count: int
    interpolated_count: int = 0
    deduplicated_count: int = 0
    anomalies_detected: int = 0
    message: str


class FeatureRowSample(BaseModel):
    timestamp: str
    active_power_kw: float
    hour_sin: float
    hour_cos: float
    dow_sin: float
    dow_cos: float
    is_weekend: int
    lag_1h: float
    lag_24h: float
    lag_168h: float
    roll_mean_3h: float
    roll_mean_24h: float
    roll_std_24h: float
    ambient_temp_c: float
    cooling_degree_c: float


class FeatureMatrixSummaryView(BaseModel):
    meter_id: int
    meter_code: str
    total_raw_points: int
    hourly_points: int
    interpolated_points: int
    feature_columns: list[str]
    samples: list[FeatureRowSample]


class MLModelView(BaseModel):
    id: int
    organization_id: int
    meter_id: Optional[int] = None
    model_name: str
    algorithm: str
    trained_at: datetime
    mape_score: Optional[float] = None
    rmse_score: Optional[float] = None
    r2_score: Optional[float] = None
    horizon_1h_mape: Optional[float] = None
    horizon_24h_mape: Optional[float] = None
    horizon_hours: int
    training_samples: int
    residual_std: float
    is_production: bool

    @field_validator("trained_at")
    @classmethod
    def trained_at_utc(cls, value):
        return _ensure_utc(value)

    model_config = ConfigDict(from_attributes=True)


class LoadForecastPointView(BaseModel):
    target_timestamp: datetime
    horizon_step: int
    predicted_kw: float
    lower_bound_kw: float
    upper_bound_kw: float
    tariff_rate: float
    projected_cost: float

    @field_validator("target_timestamp")
    @classmethod
    def target_ts_utc(cls, value):
        return _ensure_utc(value)


class ForecastSeriesResponse(BaseModel):
    meter: SmartMeterView
    production_model: Optional[MLModelView] = None
    models: list[MLModelView] = Field(default_factory=list)
    actual_series: list[TelemetryReadingView] = Field(default_factory=list)
    forecast_series: list[LoadForecastPointView] = Field(default_factory=list)
    total_projected_kwh: float = 0.0
    total_projected_cost: float = 0.0


class AnomalyAlertView(BaseModel):
    id: int
    organization_id: int
    meter_id: int
    meter_code: Optional[str] = None
    zone_name: Optional[str] = None
    detected_at: datetime
    anomaly_type: AnomalyType
    severity: AnomalySeverity
    actual_kw: float
    expected_kw: float
    residual_kw: float
    anomaly_score: float
    detection_method: str
    status: AnomalyStatus
    resolution_note: Optional[str] = None
    resolved_at: Optional[datetime] = None

    @field_validator("detected_at", "resolved_at")
    @classmethod
    def alert_timestamps_utc(cls, value):
        return _ensure_utc(value)

    model_config = ConfigDict(from_attributes=True)


class AnomalyResolveRequest(BaseModel):
    status: Literal["acknowledged", "resolved"]
    resolution_note: str = Field(default="", max_length=1000)


class AnomalyBenchmarkResult(BaseModel):
    meter_id: int
    meter_code: str
    test_window_hours: int
    injected_anomalies: int
    true_positives: int
    false_positives: int
    false_negatives: int
    precision: float
    recall: float
    f1_score: float
    avg_detection_latency_minutes: float
    injected_types: list[str]


class TariffSlabCreate(BaseModel):
    slab_name: str = Field(min_length=2, max_length=60)
    start_hour: int = Field(ge=0, le=23)
    end_hour: int = Field(ge=0, le=23)
    rate_per_kwh: float = Field(ge=0, le=1000)
    is_peak: bool = False

    @field_validator("slab_name")
    @classmethod
    def slab_name_not_blank(cls, value):
        return _strip_non_empty(value, "Slab name", min_length=2)

    @field_validator("rate_per_kwh")
    @classmethod
    def slab_rate_finite(cls, value):
        return _require_finite(value, "Rate per kWh")


class TariffSlabView(TariffSlabCreate):
    id: int
    organization_id: int

    model_config = ConfigDict(from_attributes=True)


class SlabBreakdownItem(BaseModel):
    slab_name: str
    hours_range: str
    rate_per_kwh: float
    is_peak: bool
    actual_kwh: float
    actual_cost: float
    forecast_kwh: float
    forecast_cost: float


class LoadShiftRecommendation(BaseModel):
    title: str
    from_window: str
    to_window: str
    shiftable_kwh_per_day: float
    estimated_daily_savings_inr: float
    estimated_monthly_savings_inr: float
    rationale: str


class TariffProjectionResponse(BaseModel):
    meter_id: int
    meter_code: str
    slabs: list[TariffSlabView]
    slab_breakdown: list[SlabBreakdownItem]
    projected_daily_cost_inr: float
    projected_monthly_cost_inr: float
    peak_share_pct: float
    recommendations: list[LoadShiftRecommendation]
