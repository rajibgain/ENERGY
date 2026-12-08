import { calculateWorkspaceDashboard } from '../utils/energyModel';

const localDate = (offsetDays = 0) => {
  const value = new Date();
  value.setDate(value.getDate() + offsetDays);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const DEMO_SESSION = {
  isDemo: true,
  role: 'owner',
  user: { id: 9001, email: 'demo@syncspace.local', full_name: 'Aarav Mehta' },
  organization: {
    id: 9001,
    name: 'Northstar Institute of Technology',
    organization_type: 'Education',
    state: 'West Bengal',
    tariff_rate: 8.5,
    carbon_factor: 0.82,
    operating_hours: 12,
    bbps_partner: 'Setu',
    payment_portal_url: '',
  },
};

export const DEMO_SITES = [
  {
    id: 9501,
    name: 'North Campus',
    address: 'Illustrative campus location',
    city: 'Kharagpur',
    state: 'West Bengal',
    latitude: 22.3149,
    longitude: 87.3105,
    has_schematic: false,
    schematic_filename: null,
  },
  {
    id: 9502,
    name: 'City Innovation Centre',
    address: 'Illustrative city location',
    city: 'Kolkata',
    state: 'West Bengal',
    latitude: 22.5726,
    longitude: 88.3639,
    has_schematic: false,
    schematic_filename: null,
  },
];

export const DEMO_ROOMS = [
  {
    id: 901,
    name: 'Engineering Labs',
    site_id: 9501,
    block: 'Innovation Block · North Campus',
    appliances: [
      { id: 9011, name: 'Split AC units · 6', power_watts: 24000 },
      { id: 9012, name: 'Workstation cluster · 32', power_watts: 18400 },
      { id: 9013, name: 'Laboratory lighting', power_watts: 5200 },
    ],
    schedules: [{ id: 9101, day_of_week: 'Everyday', start_time: '09:00:00', end_time: '17:00:00' }],
  },
  {
    id: 902,
    name: 'Library & Learning Commons',
    site_id: 9501,
    block: 'Knowledge Block · North Campus',
    appliances: [
      { id: 9021, name: 'Central air conditioning', power_watts: 18500 },
      { id: 9022, name: 'Lighting circuits', power_watts: 7200 },
      { id: 9023, name: 'Public workstations', power_watts: 5600 },
    ],
    schedules: [{ id: 9102, day_of_week: 'Everyday', start_time: '08:00:00', end_time: '21:00:00' }],
  },
  {
    id: 903,
    name: 'Central HVAC Plant',
    site_id: 9501,
    block: 'Utilities Yard · North Campus',
    appliances: [
      { id: 9031, name: 'Chiller plant', power_watts: 54000 },
      { id: 9032, name: 'Primary water pumps', power_watts: 18000 },
      { id: 9033, name: 'Ventilation fans', power_watts: 12500 },
    ],
    schedules: [{ id: 9103, day_of_week: 'Everyday', start_time: '07:00:00', end_time: '21:00:00' }],
  },
  {
    id: 904,
    name: 'Administration Building',
    site_id: 9501,
    block: 'Civic Block · North Campus',
    appliances: [
      { id: 9041, name: 'Office air conditioning', power_watts: 11500 },
      { id: 9042, name: 'Desktop computers', power_watts: 5800 },
      { id: 9043, name: 'Lighting', power_watts: 2400 },
    ],
    schedules: [{ id: 9104, day_of_week: 'Everyday', start_time: '09:00:00', end_time: '17:00:00' }],
  },
  {
    id: 905,
    name: 'Auditorium',
    site_id: 9501,
    block: 'Arts & Events Block · North Campus',
    appliances: [
      { id: 9051, name: 'Stage and house lighting', power_watts: 9200 },
      { id: 9052, name: 'Air conditioning', power_watts: 24800 },
      { id: 9053, name: 'Audio and projection', power_watts: 6000 },
    ],
    schedules: [
      { id: 9105, day_of_week: 'Friday', start_time: '16:00:00', end_time: '21:00:00' },
      { id: 9106, day_of_week: 'Saturday', start_time: '10:00:00', end_time: '16:00:00' },
    ],
  },
  {
    id: 906,
    name: 'Dining Hall',
    site_id: 9501,
    block: 'Commons Block · North Campus',
    appliances: [
      { id: 9061, name: 'Kitchen equipment', power_watts: 10000 },
      { id: 9062, name: 'Dining area cooling', power_watts: 7500 },
      { id: 9063, name: 'Lighting', power_watts: 2000 },
    ],
    schedules: [{ id: 9107, day_of_week: 'Everyday', start_time: '07:00:00', end_time: '20:00:00' }],
  },
  {
    id: 907,
    name: 'Digital Research Centre',
    site_id: 9502,
    block: 'Digital Block · City Innovation Centre',
    appliances: [
      { id: 9071, name: 'Server racks', power_watts: 11000 },
      { id: 9072, name: 'Cooling and ventilation', power_watts: 8000 },
    ],
    schedules: [{ id: 9108, day_of_week: 'Everyday', start_time: '00:00:00', end_time: '23:59:00' }],
  },
];

export const DEMO_BILLS = [
  {
    id: 9201,
    biller: 'West Bengal State Electricity Distribution Company Limited (WBSEDCL)',
    state: 'West Bengal',
    site: 'North Campus',
    reference: 'WB-••••-4821',
    amount: 86420,
    dueDate: localDate(9),
    status: 'due',
    paidDate: null,
    paymentReference: null,
  },
  {
    id: 9202,
    biller: 'CESC Limited',
    state: 'West Bengal',
    site: 'City Innovation Centre',
    reference: 'CE-••••-1730',
    amount: 74230,
    dueDate: localDate(-12),
    status: 'paid',
    paidDate: localDate(-15),
    paymentReference: 'DEMO-TXN-64018',
  },
];

export const DEMO_TEAM = [
  { id: 9301, role: 'owner', is_active: true, user: DEMO_SESSION.user, created_at: localDate(-90) },
  { id: 9302, role: 'manager', is_active: true, user: { id: 9302, email: 'priya@northstar.example', full_name: 'Priya Sen' }, created_at: localDate(-45) },
  { id: 9303, role: 'staff', is_active: true, user: { id: 9303, email: 'kabir@northstar.example', full_name: 'Kabir Das' }, created_at: localDate(-21) },
];

export const DEMO_APPLIANCE_TEMPLATES = [
  { id: 1, name: '1.5-ton Split AC', category: 'HVAC', power_watts: 1500, load_factor: 0.6, standby_watts: 15 },
  { id: 2, name: '2-ton Split AC', category: 'HVAC', power_watts: 2000, load_factor: 0.6, standby_watts: 20 },
  { id: 3, name: 'Window AC 1.5-ton', category: 'HVAC', power_watts: 1800, load_factor: 0.65, standby_watts: 12 },
  { id: 4, name: 'Standard Ceiling Fan', category: 'Fan', power_watts: 75, load_factor: 0.8, standby_watts: 0 },
  { id: 5, name: 'BEE 5-Star Ceiling Fan', category: 'Fan', power_watts: 35, load_factor: 0.8, standby_watts: 0 },
  { id: 6, name: '40W Tube Light', category: 'Lighting', power_watts: 40, load_factor: 1.0, standby_watts: 0 },
  { id: 7, name: 'LED Tube Light 20W', category: 'Lighting', power_watts: 20, load_factor: 1.0, standby_watts: 0 },
  { id: 8, name: 'LED Panel 40W', category: 'Lighting', power_watts: 40, load_factor: 1.0, standby_watts: 0 },
  { id: 9, name: 'Desktop Computer', category: 'IT', power_watts: 200, load_factor: 0.5, standby_watts: 5 },
  { id: 10, name: 'Water Cooler', category: 'Kitchen', power_watts: 150, load_factor: 0.4, standby_watts: 5 },
];

export const DEMO_TASKS = [
  {
    id: 801,
    title: 'Install digital timer on Auditorium chiller',
    description: 'Avoidable idle runtime observed on weekends. Retrofit weekly programmable controller.',
    assigned_to: 'Priya Sen',
    due_date: localDate(14),
    status: 'open',
    priority: 'high',
    room_id: 905,
    before_reading_kwh: null,
    after_reading_kwh: null,
    verified_savings_kwh: null,
    verified_savings_inr: null,
    created_at: localDate(-5),
  },
  {
    id: 802,
    title: 'LED retrofit across Engineering Labs',
    description: 'Replaced 40W magnetic fluorescent fixtures with 20W electronic LED batten units.',
    assigned_to: 'Kabir Das',
    due_date: localDate(-10),
    status: 'completed',
    priority: 'medium',
    room_id: 901,
    before_reading_kwh: 5400,
    after_reading_kwh: 3100,
    verified_savings_kwh: 2300,
    verified_savings_inr: 19550,
    completed_at: localDate(-8),
    created_at: localDate(-30),
  },
];

export const DEMO_METER_SUMMARY = {
  monthly_data: [
    { period: '2026-08', modeled_kwh: 24800, measured_kwh: 26150, difference_kwh: -1350, difference_pct: -5.4 },
    { period: '2026-09', modeled_kwh: 24800, measured_kwh: 25400, difference_kwh: -600, difference_pct: -2.4 },
    { period: '2026-10', modeled_kwh: 24800, measured_kwh: 23900, difference_kwh: 900, difference_pct: 3.6 },
  ],
  total_modeled_kwh: 74400,
  total_measured_kwh: 75450,
  net_gap_kwh: -1050,
};

export const DEMO_BILL_TRENDS = [
  { month: '2026-07', total_amount: 142000, bill_count: 2, avg_amount: 71000, rolling_avg: null, is_anomaly: false },
  { month: '2026-08', total_amount: 148500, bill_count: 2, avg_amount: 74250, rolling_avg: null, is_anomaly: false },
  { month: '2026-09', total_amount: 145000, bill_count: 2, avg_amount: 72500, rolling_avg: null, is_anomaly: false },
  { month: '2026-10', total_amount: 198000, bill_count: 2, avg_amount: 99000, rolling_avg: 145166.7, is_anomaly: true },
];

export const DEMO_FORECAST = {
  historical_months: [
    { month: '2026-07', amount: 142000 },
    { month: '2026-08', amount: 148500 },
    { month: '2026-09', amount: 145000 },
    { month: '2026-10', amount: 198000 },
  ],
  predicted_month: '2026-11',
  predicted_amount: 184500,
  predicted_kwh: 21705,
  confidence_r2: 0.81,
  trend: 'increasing',
};

export function calculateDemoDashboard(rooms, organization) {
  return calculateWorkspaceDashboard(rooms, organization);
}

export const DEMO_SMART_METERS = [
  {
    id: 7001,
    organization_id: 9001,
    room_id: 901,
    meter_code: 'MTR-ENG-01',
    zone_name: 'Engineering Labs',
    meter_type: 'lab_equipment',
    rated_capacity_kw: 60.0,
    location_tag: 'Innovation Block · Feeder A',
    is_active: true,
    created_at: new Date().toISOString(),
  },
  {
    id: 7002,
    organization_id: 9001,
    room_id: 903,
    meter_code: 'MTR-HVAC-01',
    zone_name: 'Central HVAC Plant',
    meter_type: 'hvac',
    rated_capacity_kw: 90.0,
    location_tag: 'Utilities Yard · Chiller Bus',
    is_active: true,
    created_at: new Date().toISOString(),
  },
  {
    id: 7003,
    organization_id: 9001,
    room_id: 902,
    meter_code: 'MTR-MAIN-01',
    zone_name: 'Library & Learning Commons',
    meter_type: 'main_incomer',
    rated_capacity_kw: 45.0,
    location_tag: 'Knowledge Block · Main Incomer',
    is_active: true,
    created_at: new Date().toISOString(),
  },
];

export const DEMO_TARIFF_SLABS = [
  { id: 1, organization_id: 9001, slab_name: 'Off-Peak Night', start_hour: 0, end_hour: 5, rate_per_kwh: 6.4, is_peak: false },
  { id: 2, organization_id: 9001, slab_name: 'Standard Day', start_hour: 6, end_hour: 16, rate_per_kwh: 8.5, is_peak: false },
  { id: 3, organization_id: 9001, slab_name: 'Peak Evening Surge', start_hour: 17, end_hour: 21, rate_per_kwh: 11.8, is_peak: true },
  { id: 4, organization_id: 9001, slab_name: 'Late Night Shoulder', start_hour: 22, end_hour: 23, rate_per_kwh: 6.8, is_peak: false },
];

export function buildDemoSmartGridState(meter = DEMO_SMART_METERS[0], horizonHours = 24) {
  const now = new Date();
  now.setMinutes(0, 0, 0);
  const cap = Number(meter?.rated_capacity_kw || 60);
  const actualSeries = [];
  for (let i = 47; i >= 0; i--) {
    const ts = new Date(now.getTime() - i * 3600000);
    const h = ts.getHours();
    const occ = h >= 8 && h <= 19 ? 0.35 + 0.45 * Math.sin(((h - 8) / 11) * Math.PI) : 0.18;
    const temp = 27 + 5 * Math.sin(((h - 9) / 24) * 2 * Math.PI);
    let kw = cap * occ * (1 + Math.max(0, temp - 25) * 0.02);
    let voltage = 230.4;
    let pf = 0.95;
    if (i === 18) kw *= 1.72; // peak spike
    if (i === 11 && (h <= 5 || h >= 23)) kw += cap * 0.35; // phantom load
    if (i === 11 && !(h <= 5 || h >= 23)) kw += cap * 0.38;
    if (i === 6) { voltage = 194.2; pf = 0.74; } // voltage sag
    actualSeries.push({
      id: 80000 + i,
      meter_id: meter.id,
      recorded_at: ts.toISOString(),
      active_power_kw: Number(kw.toFixed(2)),
      voltage_v: Number(voltage.toFixed(1)),
      current_a: Number(((kw * 1000) / (voltage * pf)).toFixed(1)),
      power_factor: Number(pf.toFixed(3)),
      ambient_temp_c: Number(temp.toFixed(1)),
      kwh_energy: Number(kw.toFixed(2)),
      is_interpolated: false,
      source: 'demo_stream',
    });
  }

  const forecastSeries = [];
  let totalKwh = 0;
  let totalCost = 0;
  for (let step = 1; step <= horizonHours; step++) {
    const ts = new Date(now.getTime() + step * 3600000);
    const h = ts.getHours();
    const occ = h >= 8 && h <= 19 ? 0.36 + 0.44 * Math.sin(((h - 8) / 11) * Math.PI) : 0.19;
    const temp = 27 + 5 * Math.sin(((h - 9) / 24) * 2 * Math.PI);
    const pred = Number((cap * occ * (1 + Math.max(0, temp - 25) * 0.02)).toFixed(2));
    const band = Number((2.8 * (1 + 0.12 * Math.min(step, 72) / 24)).toFixed(2));
    const slab = DEMO_TARIFF_SLABS.find((s) => h >= s.start_hour && h <= s.end_hour) || DEMO_TARIFF_SLABS[1];
    const cost = Number((pred * slab.rate_per_kwh).toFixed(2));
    totalKwh += pred;
    totalCost += cost;
    forecastSeries.push({
      target_timestamp: ts.toISOString(),
      horizon_step: step,
      predicted_kw: pred,
      lower_bound_kw: Number(Math.max(0, pred - band).toFixed(2)),
      upper_bound_kw: Number((pred + band).toFixed(2)),
      tariff_rate: slab.rate_per_kwh,
      projected_cost: cost,
    });
  }

  const models = [
    {
      id: 1,
      organization_id: 9001,
      meter_id: meter.id,
      model_name: `${meter.meter_code} · XGBoost`,
      algorithm: 'XGBoost',
      trained_at: now.toISOString(),
      mape_score: 4.38,
      rmse_score: 1.92,
      r2_score: 0.946,
      horizon_1h_mape: 2.85,
      horizon_24h_mape: 4.71,
      horizon_hours: horizonHours,
      training_samples: 336,
      residual_std: 1.65,
      is_production: true,
    },
    {
      id: 2,
      organization_id: 9001,
      meter_id: meter.id,
      model_name: `${meter.meter_code} · MLPSequence`,
      algorithm: 'MLPSequence',
      trained_at: now.toISOString(),
      mape_score: 5.94,
      rmse_score: 2.48,
      r2_score: 0.912,
      horizon_1h_mape: 3.62,
      horizon_24h_mape: 6.34,
      horizon_hours: horizonHours,
      training_samples: 336,
      residual_std: 2.15,
      is_production: false,
    },
    {
      id: 3,
      organization_id: 9001,
      meter_id: meter.id,
      model_name: `${meter.meter_code} · RidgeRegression`,
      algorithm: 'RidgeRegression',
      trained_at: now.toISOString(),
      mape_score: 9.85,
      rmse_score: 4.11,
      r2_score: 0.804,
      horizon_1h_mape: 7.4,
      horizon_24h_mape: 10.62,
      horizon_hours: horizonHours,
      training_samples: 336,
      residual_std: 3.62,
      is_production: false,
    },
  ];

  const anomalies = [
    {
      id: 601,
      organization_id: 9001,
      meter_id: meter.id,
      meter_code: meter.meter_code,
      zone_name: meter.zone_name,
      detected_at: actualSeries[actualSeries.length - 7].recorded_at,
      anomaly_type: 'voltage_sag',
      severity: 'critical',
      actual_kw: actualSeries[actualSeries.length - 7].active_power_kw,
      expected_kw: actualSeries[actualSeries.length - 7].active_power_kw,
      residual_kw: 0.4,
      anomaly_score: 0.91,
      detection_method: 'hybrid',
      status: 'open',
      resolution_note: null,
    },
    {
      id: 602,
      organization_id: 9001,
      meter_id: meter.id,
      meter_code: meter.meter_code,
      zone_name: meter.zone_name,
      detected_at: actualSeries[actualSeries.length - 12].recorded_at,
      anomaly_type: 'phantom_load',
      severity: 'high',
      actual_kw: actualSeries[actualSeries.length - 12].active_power_kw,
      expected_kw: Number((cap * 0.2).toFixed(2)),
      residual_kw: Number((actualSeries[actualSeries.length - 12].active_power_kw - cap * 0.2).toFixed(2)),
      anomaly_score: 0.84,
      detection_method: 'residual_3sigma',
      status: 'acknowledged',
      resolution_note: 'Inspecting overnight HVAC damper relay.',
    },
    {
      id: 603,
      organization_id: 9001,
      meter_id: meter.id,
      meter_code: meter.meter_code,
      zone_name: meter.zone_name,
      detected_at: actualSeries[actualSeries.length - 19].recorded_at,
      anomaly_type: 'peak_spike',
      severity: 'high',
      actual_kw: actualSeries[actualSeries.length - 19].active_power_kw,
      expected_kw: Number((actualSeries[actualSeries.length - 19].active_power_kw / 1.72).toFixed(2)),
      residual_kw: Number((actualSeries[actualSeries.length - 19].active_power_kw * 0.42).toFixed(2)),
      anomaly_score: 0.88,
      detection_method: 'hybrid',
      status: 'open',
      resolution_note: null,
    },
  ];

  const slabBreakdown = DEMO_TARIFF_SLABS.map((s) => {
    const fPts = forecastSeries.filter((p) => {
      const h = new Date(p.target_timestamp).getHours();
      return h >= s.start_hour && h <= s.end_hour;
    }).slice(0, 24);
    const fKwh = fPts.reduce((acc, p) => acc + p.predicted_kw, 0);
    const fCost = fKwh * s.rate_per_kwh;
    return {
      slab_name: s.slab_name,
      hours_range: `${String(s.start_hour).padStart(2, '0')}:00–${String(s.end_hour).padStart(2, '0')}:59`,
      rate_per_kwh: s.rate_per_kwh,
      is_peak: s.is_peak,
      actual_kwh: Number((fKwh * 1.04).toFixed(1)),
      actual_cost: Number((fCost * 1.04).toFixed(0)),
      forecast_kwh: Number(fKwh.toFixed(1)),
      forecast_cost: Number(fCost.toFixed(0)),
    };
  });

  const dailyCost = slabBreakdown.reduce((a, b) => a + b.forecast_cost, 0);
  const peakKwh = slabBreakdown.filter((s) => s.is_peak).reduce((a, b) => a + b.forecast_kwh, 0);
  const allKwh = slabBreakdown.reduce((a, b) => a + b.forecast_kwh, 0) || 1;
  const shiftKwh = Number((peakKwh * 0.25).toFixed(1));
  const dailySavings = Number((shiftKwh * (11.8 - 6.4)).toFixed(0));

  return {
    forecastResponse: {
      meter,
      production_model: models[0],
      models,
      actual_series: actualSeries,
      forecast_series: forecastSeries,
      total_projected_kwh: Number(totalKwh.toFixed(1)),
      total_projected_cost: Number(totalCost.toFixed(0)),
    },
    anomalies,
    benchmark: {
      meter_id: meter.id,
      meter_code: meter.meter_code,
      test_window_hours: 48,
      injected_anomalies: 4,
      true_positives: 4,
      false_positives: 0,
      false_negatives: 0,
      precision: 1.0,
      recall: 1.0,
      f1_score: 1.0,
      avg_detection_latency_minutes: 14.5,
      injected_types: ['peak_spike (+65% surge)', 'phantom_load (off-hours)', 'sensor_drop (0 kW)', 'voltage_sag (192V)'],
    },
    tariffProjection: {
      meter_id: meter.id,
      meter_code: meter.meter_code,
      slabs: DEMO_TARIFF_SLABS,
      slab_breakdown: slabBreakdown,
      projected_daily_cost_inr: Number(dailyCost.toFixed(0)),
      projected_monthly_cost_inr: Number((dailyCost * 30).toFixed(0)),
      peak_share_pct: Number(((peakKwh / allKwh) * 100).toFixed(1)),
      recommendations: [
        {
          title: 'Shift 25% of Peak Evening Surge flexible loads',
          from_window: '17:00–21:59',
          to_window: '00:00–05:59',
          shiftable_kwh_per_day: shiftKwh,
          estimated_daily_savings_inr: dailySavings,
          estimated_monthly_savings_inr: dailySavings * 30,
          rationale: `Moving ${shiftKwh} kWh/day (HVAC pre-cooling, batch lab runs, or EV/battery charging) from ₹11.80/kWh peak to ₹6.40/kWh Off-Peak Night cuts demand charges by ₹${dailySavings}/day.`,
        },
      ],
    },
  };
}

