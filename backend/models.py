from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Time,
    UniqueConstraint,
)
from sqlalchemy.orm import deferred, relationship

from database import Base


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class Organization(Base):
    __tablename__ = "organizations"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), nullable=False)
    organization_type = Column(String(60), nullable=False, default="Other")
    state = Column(String(80), nullable=False, default="Maharashtra")
    tariff_rate = Column(Float, nullable=False, default=8.0)
    tariff_mode = Column(String(20), nullable=False, default="flat")
    peak_tariff_rate = Column(Float, nullable=False, default=8.0)
    offpeak_tariff_rate = Column(Float, nullable=False, default=8.0)
    peak_start_time = Column(Time, nullable=False, default=lambda: datetime.strptime("17:00", "%H:%M").time())
    peak_end_time = Column(Time, nullable=False, default=lambda: datetime.strptime("22:00", "%H:%M").time())
    carbon_factor = Column(Float, nullable=False, default=0.82)
    operating_hours = Column(Float, nullable=False, default=8.0)
    bbps_partner = Column(String(80), nullable=False, default="Setu")
    payment_portal_url = Column(String(500), nullable=False, default="")
    created_at = Column(DateTime, nullable=False, default=utc_now)

    memberships = relationship("Membership", back_populates="organization", cascade="all, delete-orphan")

    @property
    def effective_tariff_rate(self):
        if self.tariff_mode != "time_of_use":
            return self.tariff_rate
        start = self.peak_start_time.hour * 60 + self.peak_start_time.minute
        end = self.peak_end_time.hour * 60 + self.peak_end_time.minute
        peak_minutes = 0 if start == end else (end - start) % (24 * 60)
        return (self.peak_tariff_rate * peak_minutes + self.offpeak_tariff_rate * (24 * 60 - peak_minutes)) / (24 * 60)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String(254), nullable=False, unique=True, index=True)
    full_name = Column(String(120), nullable=False)
    password_hash = Column(String(256), nullable=False)
    google_sub = Column(String(255), nullable=True, unique=True, index=True)
    is_active = Column(Boolean, nullable=False, default=True)
    # Incrementing this value invalidates every session and reset token issued
    # against the prior credential version (password resets and logout).
    session_version = Column(Integer, nullable=False, default=0, server_default="0")
    created_at = Column(DateTime, nullable=False, default=utc_now)

    memberships = relationship("Membership", back_populates="user", cascade="all, delete-orphan")


class Membership(Base):
    __tablename__ = "memberships"
    __table_args__ = (
        UniqueConstraint("user_id", "organization_id", name="uq_membership_user_org"),
        CheckConstraint("role IN ('owner', 'admin', 'manager', 'staff')", name="ck_membership_role"),
    )

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    organization_id = Column(Integer, ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    role = Column(String(20), nullable=False, default="staff")
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime, nullable=False, default=utc_now)

    user = relationship("User", back_populates="memberships")
    organization = relationship("Organization", back_populates="memberships")


class Invitation(Base):
    __tablename__ = "invitations"

    id = Column(Integer, primary_key=True, index=True)
    organization_id = Column(Integer, ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    email = Column(String(254), nullable=False, index=True)
    role = Column(String(20), nullable=False)
    token_hash = Column(String(64), nullable=False, unique=True, index=True)
    created_by_id = Column(Integer, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    expires_at = Column(DateTime, nullable=False)
    accepted_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, default=utc_now)


class Site(Base):
    __tablename__ = "sites"

    id = Column(Integer, primary_key=True, index=True)
    organization_id = Column(Integer, ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(120), nullable=False)
    address = Column(String(240), nullable=False, default="")
    city = Column(String(100), nullable=False, default="")
    state = Column(String(80), nullable=False, default="")
    latitude = Column(Float, nullable=True)
    longitude = Column(Float, nullable=True)
    schematic_filename = Column(String(180), nullable=True)
    schematic_content_type = Column(String(80), nullable=True)
    schematic_data = deferred(Column(LargeBinary, nullable=True))

    rooms = relationship("Room", back_populates="site")

    @property
    def has_schematic(self):
        return bool(self.schematic_filename)


class Room(Base):
    __tablename__ = "rooms"

    id = Column(Integer, primary_key=True, index=True)
    organization_id = Column(Integer, ForeignKey("organizations.id"), nullable=False, index=True)
    site_id = Column(Integer, ForeignKey("sites.id", ondelete="SET NULL"), nullable=True, index=True)
    name = Column(String(120), nullable=False, index=True)
    block = Column(String(120), nullable=False)
    zone_type = Column(String(60), nullable=False, default="general")
    area_sqm = Column(Float, nullable=True)

    site = relationship("Site", back_populates="rooms")
    appliances = relationship("Appliance", back_populates="room", cascade="all, delete-orphan")
    schedules = relationship("Schedule", back_populates="room", cascade="all, delete-orphan")


class Appliance(Base):
    __tablename__ = "appliances"
    __table_args__ = (
        CheckConstraint("load_factor >= 0.05 AND load_factor <= 1.0", name="ck_appliance_load_factor"),
        CheckConstraint("standby_watts >= 0 AND standby_watts <= power_watts * load_factor", name="ck_appliance_standby_watts"),
    )

    id = Column(Integer, primary_key=True, index=True)
    room_id = Column(Integer, ForeignKey("rooms.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(120), nullable=False)
    power_watts = Column(Float, nullable=False)
    load_factor = Column(Float, nullable=False, default=1.0)
    standby_watts = Column(Float, nullable=False, default=0.0)

    room = relationship("Room", back_populates="appliances")


class ApplianceTemplate(Base):
    __tablename__ = "appliance_templates"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), nullable=False, unique=True, index=True)
    category = Column(String(60), nullable=False, default="General")
    power_watts = Column(Float, nullable=False)
    load_factor = Column(Float, nullable=False, default=1.0)
    standby_watts = Column(Float, nullable=False, default=0.0)
    region = Column(String(30), nullable=False, default="IN")
    is_default = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime, nullable=False, default=utc_now)


class Schedule(Base):
    __tablename__ = "schedules"
    __table_args__ = (
        UniqueConstraint("room_id", "day_of_week", "start_time", "end_time", name="uq_schedule_slot"),
    )

    id = Column(Integer, primary_key=True, index=True)
    room_id = Column(Integer, ForeignKey("rooms.id", ondelete="CASCADE"), nullable=False, index=True)
    day_of_week = Column(String(24), nullable=False)
    start_time = Column(Time, nullable=False)
    end_time = Column(Time, nullable=False)

    room = relationship("Room", back_populates="schedules")


class BillRecord(Base):
    __tablename__ = "bill_records"

    id = Column(Integer, primary_key=True, index=True)
    organization_id = Column(Integer, ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    biller = Column(String(120), nullable=False)
    state = Column(String(80), nullable=False)
    site = Column(String(120), nullable=False, default="Portfolio")
    reference = Column(String(80), nullable=False, default="—")
    amount = Column(Float, nullable=False)
    due_date = Column(Date, nullable=False)
    status = Column(String(16), nullable=False, default="due")
    paid_date = Column(Date, nullable=True)
    payment_reference = Column(String(100), nullable=True)
    created_by_id = Column(Integer, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    created_at = Column(DateTime, nullable=False, default=utc_now)
    updated_at = Column(DateTime, nullable=False, default=utc_now, onupdate=utc_now)


class MeterReading(Base):
    __tablename__ = "meter_readings"
    __table_args__ = (
        Index("ix_meter_org_room_timestamp", "organization_id", "room_id", "timestamp"),
    )

    id = Column(Integer, primary_key=True, index=True)
    organization_id = Column(Integer, ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    room_id = Column(Integer, ForeignKey("rooms.id", ondelete="SET NULL"), nullable=True, index=True)
    timestamp = Column(DateTime, nullable=False, index=True)
    kwh_reading = Column(Float, nullable=False)
    interval_minutes = Column(Integer, nullable=False, default=60)
    source = Column(String(60), nullable=False, default="csv_upload")
    uploaded_by_id = Column(Integer, ForeignKey("users.id", ondelete="RESTRICT"), nullable=True)
    uploaded_at = Column(DateTime, nullable=False, default=utc_now)


class AuditTask(Base):
    __tablename__ = "audit_tasks"

    id = Column(Integer, primary_key=True, index=True)
    organization_id = Column(Integer, ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(200), nullable=False)
    description = Column(String(1000), nullable=False, default="")
    assigned_to = Column(String(120), nullable=True)
    due_date = Column(Date, nullable=True)
    status = Column(String(20), nullable=False, default="open")  # open, in_progress, completed, cancelled
    priority = Column(String(20), nullable=False, default="medium")  # low, medium, high, critical
    room_id = Column(Integer, ForeignKey("rooms.id", ondelete="SET NULL"), nullable=True)
    before_reading_kwh = Column(Float, nullable=True)
    after_reading_kwh = Column(Float, nullable=True)
    verified_savings_kwh = Column(Float, nullable=True)
    verified_savings_inr = Column(Float, nullable=True)
    created_by_id = Column(Integer, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    created_at = Column(DateTime, nullable=False, default=utc_now)
    updated_at = Column(DateTime, nullable=False, default=utc_now, onupdate=utc_now)
    completed_at = Column(DateTime, nullable=True)
