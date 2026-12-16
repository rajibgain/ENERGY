const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const CANONICAL_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const DAILY_LABELS = new Set(['everyday', 'daily', 'all days']);

export function canonicalScheduleDay(day) {
  const normalized = String(day || '').trim().toLowerCase();
  if (DAILY_LABELS.has(normalized)) return 'Everyday';
  const index = WEEKDAYS.indexOf(normalized);
  return index >= 0 ? CANONICAL_DAYS[index] : '';
}

function scheduleToDaySegments(schedule) {
  const label = String(schedule?.day_of_week || '').trim().toLowerCase();
  const start = timeToMinutes(schedule?.start_time);
  const end = timeToMinutes(schedule?.end_time);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end === start) return [];
  const days = DAILY_LABELS.has(label) ? WEEKDAYS.map((_, index) => index) : [WEEKDAYS.indexOf(label)];
  const segments = [];
  for (const day of days) {
    if (day < 0) continue;
    if (end > start) {
      segments.push([day, start, end]);
    } else {
      segments.push([day, start, 24 * 60]);
      segments.push([(day + 1) % 7, 0, end]);
    }
  }
  return segments;
}

export function validateScheduleEntry(candidate, existingSchedules = []) {
  const canonicalDay = canonicalScheduleDay(candidate?.day_of_week);
  if (!canonicalDay) return 'Select a valid day of the week or Everyday.';
  const start = timeToMinutes(candidate?.start_time);
  const end = timeToMinutes(candidate?.end_time);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 'Enter valid start and end times.';
  if (start === end) return 'Start time and end time cannot be the same.';

  const newSegments = scheduleToDaySegments({ ...candidate, day_of_week: canonicalDay });
  for (const existing of existingSchedules) {
    const existingSegments = scheduleToDaySegments(existing);
    for (const [dayA, startA, endA] of newSegments) {
      for (const [dayB, startB, endB] of existingSegments) {
        if (dayA === dayB && Math.max(startA, startB) < Math.min(endA, endB)) {
          return `Schedule overlaps with existing ${existing.day_of_week} (${String(existing.start_time).slice(0, 5)}–${String(existing.end_time).slice(0, 5)}) window.`;
        }
      }
    }
  }
  return '';
}

export function slabCoversHour(slab, hour) {
  const start = Number(slab?.start_hour);
  const end = Number(slab?.end_hour);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
  if (start <= end) return hour >= start && hour <= end;
  return hour >= start || hour <= end;
}

export function timeToMinutes(value) {
  const [hours = '0', minutes = '0'] = String(value || '0:0').split(':');
  return Number(hours) * 60 + Number(minutes);
}

export function scheduledHoursPerDay(schedules = []) {
  const intervalsByDay = Array.from({ length: 7 }, () => []);
  for (const schedule of schedules) {
    const label = String(schedule.day_of_week || '').trim().toLowerCase();
    const start = timeToMinutes(schedule.start_time);
    let end = timeToMinutes(schedule.end_time);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end === start) continue;
    if (end < start) end += 24 * 60;
    const days = DAILY_LABELS.has(label) ? WEEKDAYS.map((_, index) => index) : [WEEKDAYS.indexOf(label)];
    for (const day of days) {
      if (day < 0) continue;
      if (end <= 24 * 60) intervalsByDay[day].push([start, end]);
      else {
        intervalsByDay[day].push([start, 24 * 60]);
        intervalsByDay[(day + 1) % 7].push([0, end - 24 * 60]);
      }
    }
  }

  const weeklyMinutes = intervalsByDay.reduce((total, intervals) => {
    const ordered = intervals.sort((left, right) => left[0] - right[0]);
    let dayMinutes = 0;
    let current = null;
    for (const interval of ordered) {
      if (!current) current = [...interval];
      else if (interval[0] <= current[1]) current[1] = Math.max(current[1], interval[1]);
      else {
        dayMinutes += current[1] - current[0];
        current = [...interval];
      }
    }
    if (current) dayMinutes += current[1] - current[0];
    return total + dayMinutes;
  }, 0);

  return weeklyMinutes / 60 / 7;
}

function applianceLoads(appliances = []) {
  return appliances.reduce((loads, appliance) => {
    const ratedWatts = Math.max(0, Number(appliance.power_watts || 0));
    const loadFactor = Math.min(1, Math.max(0.05, Number(appliance.load_factor ?? 1)));
    const standbyWatts = Math.min(ratedWatts, Math.max(0, Number(appliance.standby_watts || 0)));
    loads.ratedKw += ratedWatts / 1000;
    loads.activeKw += ratedWatts * loadFactor / 1000;
    loads.standbyKw += standbyWatts / 1000;
    return loads;
  }, { ratedKw: 0, activeKw: 0, standbyKw: 0 });
}

export function resolveEffectiveTariffRate(organization = {}) {
  const flatRate = Number(organization.tariff_rate ?? organization.flatTariffRate ?? organization.tariffRate ?? 0);
  if ((organization.tariff_mode ?? organization.tariffMode) !== 'time_of_use') return Number.isFinite(flatRate) ? flatRate : 0;

  const peakRate = Number(organization.peak_tariff_rate ?? organization.peakTariffRate ?? flatRate);
  const offpeakRate = Number(organization.offpeak_tariff_rate ?? organization.offpeakTariffRate ?? flatRate);
  const peakStart = timeToMinutes(organization.peak_start_time ?? organization.peakStartTime ?? '17:00');
  const peakEnd = timeToMinutes(organization.peak_end_time ?? organization.peakEndTime ?? '22:00');
  const peakMinutes = peakStart === peakEnd ? 0 : peakEnd > peakStart ? peakEnd - peakStart : 1440 - peakStart + peakEnd;
  const blended = (peakRate * peakMinutes + offpeakRate * (1440 - peakMinutes)) / 1440;
  return Number.isFinite(blended) ? blended : (Number.isFinite(flatRate) ? flatRate : 0);
}

export function roomEstimate(room, tariffRate = 8, carbonFactor = 0.82, operatingHours = 8) {
  const loads = applianceLoads(room.appliances || []);
  const scheduledHours = scheduledHoursPerDay(room.schedules || []);
  const idleHours = Math.max(0, operatingHours - scheduledHours);
  const avoidableKw = Math.max(0, loads.activeKw - loads.standbyKw);
  const wasteKwh = avoidableKw * idleHours;
  return {
    connectedKw: loads.ratedKw,
    activeLoadKw: loads.activeKw,
    standbyLoadKw: loads.standbyKw,
    modeledEnergyKwh: loads.activeKw * scheduledHours + loads.standbyKw * idleHours,
    scheduledHours,
    idleHours,
    wasteKwh,
    cost: wasteKwh * tariffRate,
    carbon: wasteKwh * carbonFactor,
  };
}

export function calculateWorkspaceDashboard(rooms, organization) {
  const tariff = resolveEffectiveTariffRate(organization);
  const carbonFactor = Number(organization.carbon_factor ?? organization.carbonFactor) || 0;
  const operatingHours = Number(organization.operating_hours ?? organization.operatingHours) || 0;
  const totals = rooms.reduce((summary, room) => {
    const estimate = roomEstimate(room, tariff, carbonFactor, operatingHours);
    summary.wastedEnergy += estimate.wasteKwh;
    summary.financialLoss += estimate.cost;
    summary.carbonFootprint += estimate.carbon;
    summary.efficiencyTotal += operatingHours > 0 ? Math.min(100, (estimate.scheduledHours / operatingHours) * 100) : 0;
    return summary;
  }, { wastedEnergy: 0, financialLoss: 0, carbonFootprint: 0, efficiencyTotal: 0 });

  return {
    total_rooms_analyzed: rooms.length,
    campus_wasted_energy_kwh: Number(totals.wastedEnergy.toFixed(2)),
    campus_financial_loss_inr: Number(totals.financialLoss.toFixed(2)),
    campus_carbon_footprint_kg: Number(totals.carbonFootprint.toFixed(2)),
    campus_efficiency_score: rooms.length ? Number((totals.efficiencyTotal / rooms.length).toFixed(1)) : 0,
  };
}

const PROFILE_WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function buildScheduleProfile(rooms = [], mode = 'today', referenceDay = null) {
  const today = referenceDay || new Date().toLocaleDateString('en-US', { weekday: 'long' });
  const days = mode === 'week' ? PROFILE_WEEKDAYS : [today];
  const capacity = rooms.reduce((total, room) => total + roomEstimate(room).connectedKw, 0);
  const segmentsByDay = Object.fromEntries(PROFILE_WEEKDAYS.map((day) => [day.toLowerCase(), []]));

  for (const room of rooms) {
    const roomKw = roomEstimate(room).activeLoadKw;
    for (const schedule of room.schedules || []) {
      const label = String(schedule.day_of_week || '').trim().toLowerCase();
      const start = timeToMinutes(schedule.start_time);
      const end = timeToMinutes(schedule.end_time);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start === end) continue;
      const targetDays = DAILY_LABELS.has(label)
        ? PROFILE_WEEKDAYS.map((_, idx) => idx)
        : [PROFILE_WEEKDAYS.findIndex((d) => d.toLowerCase() === label)];
      for (const dayIdx of targetDays) {
        if (dayIdx < 0) continue;
        if (end > start) {
          segmentsByDay[PROFILE_WEEKDAYS[dayIdx].toLowerCase()].push({ roomKw, start, end });
        } else {
          segmentsByDay[PROFILE_WEEKDAYS[dayIdx].toLowerCase()].push({ roomKw, start, end: 1440 });
          segmentsByDay[PROFILE_WEEKDAYS[(dayIdx + 1) % 7].toLowerCase()].push({ roomKw, start: 0, end });
        }
      }
    }
  }

  const points = Array.from({ length: 25 }, (_, hour) => {
    let scheduledKw = 0;
    for (const day of days) {
      const daySegments = segmentsByDay[day.toLowerCase()] || [];
      for (const seg of daySegments) {
        const activeMinutes = Math.max(0, Math.min((hour + 1) * 60, seg.end) - Math.max(hour * 60, seg.start));
        scheduledKw += seg.roomKw * Math.min(60, activeMinutes) / 60;
      }
    }
    return { hour, load: scheduledKw / days.length };
  });
  return { points, capacity, hasSchedules: rooms.some((room) => (room.schedules || []).length > 0) };
}
