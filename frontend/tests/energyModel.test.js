import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildScheduleProfile,
  calculateWorkspaceDashboard,
  canonicalScheduleDay,
  resolveEffectiveTariffRate,
  roomEstimate,
  scheduledHoursPerDay,
  slabCoversHour,
  validateScheduleEntry,
} from '../src/utils/energyModel.js';

test('roomEstimate matches exact 4.5 kW / 2h benchmark', () => {
  const room = {
    appliances: [{ name: 'Lab Bench', power_watts: 4500, load_factor: 1.0, standby_watts: 0 }],
    schedules: [{ day_of_week: 'Everyday', start_time: '09:00', end_time: '15:00' }],
  };
  const estimate = roomEstimate(room, 8, 0.82, 8);
  assert.equal(estimate.connectedKw, 4.5);
  assert.equal(estimate.scheduledHours, 6);
  assert.equal(estimate.idleHours, 2);
  assert.equal(estimate.wasteKwh, 9.0);
  assert.equal(estimate.cost, 72.0);
  assert.ok(Math.abs(estimate.carbon - 7.38) < 1e-6);
});

test('scheduledHoursPerDay merges overlapping intervals and handles overnight windows', () => {
  const overlapping = scheduledHoursPerDay([
    { day_of_week: 'Everyday', start_time: '09:00', end_time: '12:00' },
    { day_of_week: 'Everyday', start_time: '11:00', end_time: '14:00' },
  ]);
  assert.equal(overlapping, 5);

  const overnight = scheduledHoursPerDay([
    { day_of_week: 'Everyday', start_time: '22:00', end_time: '06:00' },
  ]);
  assert.equal(overnight, 8);
});

test('resolveEffectiveTariffRate weights time-of-use peak and off-peak windows', () => {
  const rate = resolveEffectiveTariffRate({
    tariff_mode: 'time_of_use',
    peak_tariff_rate: 12,
    offpeak_tariff_rate: 6,
    peak_start_time: '18:00',
    peak_end_time: '22:00', // 4h peak (1/6 of day)
  });
  // (12 * 4 + 6 * 20) / 24 = 168 / 24 = 7
  assert.equal(rate, 7);
});

test('calculateWorkspaceDashboard aggregates portfolio totals', () => {
  const rooms = [
    {
      appliances: [{ name: 'AC', power_watts: 2000, load_factor: 0.5, standby_watts: 0 }],
      schedules: [{ day_of_week: 'Everyday', start_time: '09:00', end_time: '13:00' }],
    },
  ];
  const dash = calculateWorkspaceDashboard(rooms, {
    tariff_rate: 8,
    carbon_factor: 0.82,
    operating_hours: 8,
  });
  assert.equal(dash.total_rooms_analyzed, 1);
  assert.equal(dash.campus_wasted_energy_kwh, 4);
  assert.equal(dash.campus_financial_loss_inr, 32);
  assert.equal(dash.campus_carbon_footprint_kg, 3.28);
  assert.equal(dash.campus_efficiency_score, 50);
});

test('buildScheduleProfile renders overnight schedules across midnight boundary', () => {
  const rooms = [
    {
      appliances: [{ name: 'Server AC', power_watts: 2000, load_factor: 1.0, standby_watts: 0 }],
      schedules: [{ day_of_week: 'Monday', start_time: '22:00', end_time: '06:00' }],
    },
  ];
  const monday = buildScheduleProfile(rooms, 'today', 'Monday');
  const tuesday = buildScheduleProfile(rooms, 'today', 'Tuesday');
  assert.equal(monday.hasSchedules, true);
  assert.equal(monday.points[22].load, 2);
  assert.equal(monday.points[23].load, 2);
  assert.equal(tuesday.points[0].load, 2);
  assert.equal(tuesday.points[5].load, 2);
  assert.equal(tuesday.points[6].load, 0);
});


test('validateScheduleEntry rejects zero-duration, invalid day, and weekday/overnight overlaps', () => {
  assert.equal(canonicalScheduleDay('everyday'), 'Everyday');
  assert.equal(canonicalScheduleDay('friDAY'), 'Friday');

  assert.match(
    validateScheduleEntry({ day_of_week: 'Monday', start_time: '09:00', end_time: '09:00' }, []),
    /cannot be the same/i,
  );
  assert.match(
    validateScheduleEntry({ day_of_week: 'Funday', start_time: '09:00', end_time: '10:00' }, []),
    /valid day/i,
  );
  assert.match(
    validateScheduleEntry(
      { day_of_week: 'Everyday', start_time: '16:00', end_time: '18:00' },
      [{ day_of_week: 'Monday', start_time: '17:00', end_time: '19:00' }],
    ),
    /overlaps/i,
  );
  assert.match(
    validateScheduleEntry(
      { day_of_week: 'Tuesday', start_time: '01:00', end_time: '04:00' },
      [{ day_of_week: 'Monday', start_time: '22:00', end_time: '03:00' }],
    ),
    /overlaps/i,
  );
  assert.equal(
    validateScheduleEntry(
      { day_of_week: 'Wednesday', start_time: '09:00', end_time: '17:00' },
      [{ day_of_week: 'Monday', start_time: '09:00', end_time: '17:00' }],
    ),
    '',
  );
});

test('slabCoversHour handles regular and overnight wrap-around tariff windows', () => {
  const daySlab = { start_hour: 9, end_hour: 17 };
  assert.equal(slabCoversHour(daySlab, 9), true);
  assert.equal(slabCoversHour(daySlab, 17), true);
  assert.equal(slabCoversHour(daySlab, 18), false);

  const nightSlab = { start_hour: 22, end_hour: 5 };
  assert.equal(slabCoversHour(nightSlab, 23), true);
  assert.equal(slabCoversHour(nightSlab, 2), true);
  assert.equal(slabCoversHour(nightSlab, 12), false);
});
