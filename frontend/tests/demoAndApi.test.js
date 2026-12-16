import assert from 'node:assert/strict';
import test from 'node:test';
import { errorMessage } from '../src/services/api.js';
import {
  buildDemoBillAnalytics,
  buildDemoSmartGridState,
  DEMO_BILLS,
  DEMO_SESSION,
  DEMO_SMART_METERS,
  DEMO_TARIFF_SLABS,
} from '../src/data/demoWorkspace.js';

test('errorMessage formats FastAPI Pydantic 422 array payloads cleanly into strings', () => {
  const pydanticError = {
    response: {
      data: {
        detail: [
          { type: 'greater_than', loc: ['body', 'area_sqm'], msg: 'Input should be greater than 0' },
          { type: 'value_error', loc: ['body', 'start_time'], msg: 'Value error, Schedule start and end times cannot be identical.' },
        ],
      },
    },
  };
  const formatted = errorMessage(pydanticError);
  assert.equal(typeof formatted, 'string');
  assert.match(formatted, /area_sqm: Input should be greater than 0/);
  assert.match(formatted, /start_time: Schedule start and end times cannot be identical\./);
  assert.ok(!formatted.includes('Value error,'));
});

test('buildDemoSmartGridState slices 24h ToU slab cost accurately across 7-day horizons', () => {
  const state24 = buildDemoSmartGridState(DEMO_SMART_METERS[0], 24);
  const state168 = buildDemoSmartGridState(DEMO_SMART_METERS[0], 168);
  assert.equal(state24.forecastResponse.forecast_series.length, 24);
  assert.equal(state168.forecastResponse.forecast_series.length, 168);
  // Daily projection stays anchored to next 24h instead of inflating by 7x
  assert.equal(state168.tariffProjection.projected_daily_cost_inr, state24.tariffProjection.projected_daily_cost_inr);
  assert.equal(state168.tariffProjection.slabs.length, DEMO_TARIFF_SLABS.length);

  const sensorDrop = buildDemoSmartGridState(DEMO_SMART_METERS[0], 24, { anomalyProfile: 'sensor_drop' });
  assert.ok(sensorDrop.anomalies.some((item) => item.anomaly_type === 'sensor_drop'));
});

test('buildDemoBillAnalytics incorporates newly added bills and updates linear regression forecast', () => {
  const base = buildDemoBillAnalytics(DEMO_BILLS, DEMO_SESSION.organization);
  const currentMonth = base.billTrends[base.billTrends.length - 1].month;
  const added = buildDemoBillAnalytics(
    [
      ...DEMO_BILLS,
      { id: 9999, amount: 250000, dueDate: `${currentMonth}-15`, status: 'due' },
    ],
    DEMO_SESSION.organization,
  );
  const baseMonthTotal = base.billTrends.find((m) => m.month === currentMonth).total_amount;
  const updatedMonthTotal = added.billTrends.find((m) => m.month === currentMonth).total_amount;
  assert.equal(updatedMonthTotal, baseMonthTotal + 250000);
  assert.ok(added.forecast.predicted_amount > base.forecast.predicted_amount);
});
