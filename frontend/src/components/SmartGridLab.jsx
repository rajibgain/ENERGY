import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  Brush,
  Scatter,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  BrainCircuit,
  CheckCircle2,
  Cpu,
  Download,
  FileText,
  Gauge,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sliders,
  Sparkles,
  Trash2,
  UploadCloud,
  Waves,
  X,
} from 'lucide-react';
import {
  createSmartMeter,
  createTariffSlab,
  deleteTariffSlab,
  downloadAuditCsvReport,
  downloadAuditPdfReport,
  errorMessage,
  fetchAnomalies,
  fetchFeatureMatrix,
  fetchMeterForecasts,
  fetchSmartMeters,
  fetchTariffProjection,
  generateMeterForecast,
  ingestTelemetry,
  promoteMlModel,
  resolveAnomaly,
  runAnomalyBenchmark,
  scanMeterAnomalies,
  simulateMeterTelemetry,
  trainStlfModels,
  uploadTelemetryCSV,
} from '../services/api';
import {
  buildDemoSmartGridState,
  DEMO_SMART_METERS,
} from '../data/demoWorkspace';
import { serializeCsv } from '../utils/csv';

const SEVERITY_COLORS = {
  critical: { bg: '#fee2e2', text: '#991b1b', border: '#fca5a5' },
  high: { bg: '#ffedd5', text: '#9a3412', border: '#fdba74' },
  medium: { bg: '#fef3c7', text: '#92400e', border: '#fcd34d' },
  low: { bg: '#ecfdf5', text: '#065f46', border: '#6ee7b7' },
};

const METER_TYPES = [
  { value: 'main_incomer', label: 'Main Building Meter' },
  { value: 'hvac', label: 'AC / Cooling Meter' },
  { value: 'lighting', label: 'Lighting Circuit' },
  { value: 'lab_equipment', label: 'Lab / Heavy Equipment' },
];

function formatMeterTypeLabel(meterType) {
  return METER_TYPES.find((item) => item.value === meterType)?.label || meterType;
}

function SmartGridTooltip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0]?.payload || {};
  return (
    <div className="ss-sg-tooltip">
      <strong>{label}</strong>
      {row.actual_kw != null && (
        <div><span>Actual Power</span><span>{row.actual_kw} kW</span></div>
      )}
      {row.predicted_kw != null && (
        <div><span>Predicted Power</span><span>{row.predicted_kw} kW</span></div>
      )}
      {Array.isArray(row.ci_band) && (
        <div><span>Expected Range</span><span>{row.ci_band[0]} – {row.ci_band[1]} kW</span></div>
      )}
      {row.voltage_v != null && (
        <div><span>Voltage</span><span>{row.voltage_v} V</span></div>
      )}
      {row.tariff_rate != null && (
        <div><span>Electricity Rate</span><span>₹{row.tariff_rate}/unit</span></div>
      )}
      {row.anomaly_label && (
        <div style={{ color: '#ff9f87', marginTop: '4px' }}><span>Alert</span><span>{row.anomaly_label}</span></div>
      )}
    </div>
  );
}

export default function SmartGridLab({ rooms = [], organization, isDemo, canManage }) {
  const [meters, setMeters] = useState([]);
  const [selectedMeterId, setSelectedMeterId] = useState(null);
  const [horizonHours, setHorizonHours] = useState(24);
  const [activeTab, setActiveTab] = useState('models'); // models | anomalies | tariffs
  const [anomalyFilter, setAnomalyFilter] = useState('all');
  const [anomalyProfile, setAnomalyProfile] = useState('mixed');

  const [forecastData, setForecastData] = useState(null);
  const [anomalies, setAnomalies] = useState([]);
  const [featureSummary, setFeatureSummary] = useState(null);
  const [benchmark, setBenchmark] = useState(null);
  const [tariffProj, setTariffProj] = useState(null);

  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [meterModal, setMeterModal] = useState(false);
  const [slabModal, setSlabModal] = useState(false);
  const [resolveTarget, setResolveTarget] = useState(null);
  const [resolutionNote, setResolutionNote] = useState('');

  const [meterDraft, setMeterDraft] = useState({
    meter_code: '',
    zone_name: '',
    meter_type: 'main_incomer',
    rated_capacity_kw: 60,
    location_tag: '',
    room_id: '',
  });
  const [slabDraft, setSlabDraft] = useState({
    slab_name: '',
    start_hour: 17,
    end_hour: 21,
    rate_per_kwh: 11.5,
    is_peak: true,
  });

  const csvInputRef = useRef(null);

  const selectedMeter = useMemo(
    () => meters.find((m) => m.id === selectedMeterId) || meters[0] || null,
    [meters, selectedMeterId],
  );

  const loadDemoMeterState = useCallback((meterObj, nextHorizon = horizonHours) => {
    const state = buildDemoSmartGridState(meterObj || DEMO_SMART_METERS[0], nextHorizon);
    setForecastData(state.forecastResponse);
    setAnomalies(state.anomalies);
    setBenchmark(state.benchmark);
    setTariffProj(state.tariffProjection);
    const actuals = state.forecastResponse.actual_series || [];
    setFeatureSummary({
      meter_id: meterObj?.id || 7001,
      meter_code: meterObj?.meter_code || 'MTR-ENG-01',
      total_raw_points: 336,
      hourly_points: 336,
      interpolated_points: 2,
      feature_columns: [
        'hour_sin', 'hour_cos', 'dow_sin', 'dow_cos', 'is_weekend',
        'lag_1h', 'lag_24h', 'lag_168h', 'roll_mean_3h', 'roll_mean_24h',
        'roll_std_24h', 'ambient_temp_c', 'cooling_degree_c',
      ],
      samples: actuals.slice(-6).map((pt) => {
        const dt = new Date(pt.recorded_at);
        const h = dt.getHours();
        const d = dt.getDay();
        return {
          timestamp: dt.toISOString().slice(0, 16).replace('T', ' '),
          active_power_kw: pt.active_power_kw,
          hour_sin: Number(Math.sin((2 * Math.PI * h) / 24).toFixed(3)),
          hour_cos: Number(Math.cos((2 * Math.PI * h) / 24).toFixed(3)),
          dow_sin: Number(Math.sin((2 * Math.PI * d) / 7).toFixed(3)),
          dow_cos: Number(Math.cos((2 * Math.PI * d) / 7).toFixed(3)),
          is_weekend: d === 0 || d === 6 ? 1 : 0,
          lag_1h: Number((pt.active_power_kw * 0.96).toFixed(2)),
          lag_24h: Number((pt.active_power_kw * 0.99).toFixed(2)),
          lag_168h: Number((pt.active_power_kw * 0.94).toFixed(2)),
          roll_mean_3h: Number((pt.active_power_kw * 0.97).toFixed(2)),
          roll_mean_24h: Number((pt.active_power_kw * 0.92).toFixed(2)),
          roll_std_24h: 3.42,
          ambient_temp_c: pt.ambient_temp_c,
          cooling_degree_c: Number(Math.max(0, pt.ambient_temp_c - 24).toFixed(1)),
        };
      }),
    });
  }, [horizonHours]);

  const loadMeterDetails = useCallback(async (meterId, horizon = horizonHours) => {
    if (!meterId || isDemo) return;
    try {
      const [fcRes, anomRes, featRes, tariffRes] = await Promise.all([
        fetchMeterForecasts(meterId, horizon),
        fetchAnomalies(meterId, 'all'),
        fetchFeatureMatrix(meterId, 8),
        fetchTariffProjection(meterId),
      ]);
      setForecastData(fcRes);
      setAnomalies(anomRes);
      setFeatureSummary(featRes);
      setTariffProj(tariffRes);
    } catch (err) {
      setNotice(errorMessage(err, 'Could not load smart meter analytics.'));
    }
  }, [horizonHours, isDemo]);

  const refreshMeters = useCallback(async () => {
    if (isDemo) {
      setMeters(DEMO_SMART_METERS);
      const first = DEMO_SMART_METERS[0];
      setSelectedMeterId((prev) => prev || first.id);
      loadDemoMeterState(DEMO_SMART_METERS.find((m) => m.id === selectedMeterId) || first, horizonHours);
      return;
    }
    try {
      const list = await fetchSmartMeters();
      setMeters(list);
      const targetId = list.some((m) => m.id === selectedMeterId) ? selectedMeterId : list[0]?.id || null;
      setSelectedMeterId(targetId);
      if (targetId) {
        await loadMeterDetails(targetId, horizonHours);
      } else {
        setForecastData(null);
        setAnomalies([]);
        setFeatureSummary(null);
        setTariffProj(null);
      }
    } catch (err) {
      setNotice(errorMessage(err, 'Unable to fetch smart meters.'));
    }
  }, [horizonHours, isDemo, loadDemoMeterState, loadMeterDetails, selectedMeterId]);

  useEffect(() => {
    void refreshMeters();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDemo]);

  useEffect(() => {
    if (!meterModal && !resolveTarget && !slabModal) return undefined;
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || busy) return;
      if (meterModal) setMeterModal(false);
      if (resolveTarget) setResolveTarget(null);
      if (slabModal) setSlabModal(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [meterModal, resolveTarget, slabModal, busy]);

  const handleSelectMeter = async (nextId) => {
    const numId = Number(nextId);
    setSelectedMeterId(numId);
    setBenchmark(null);
    if (isDemo) {
      const m = meters.find((item) => item.id === numId) || DEMO_SMART_METERS[0];
      loadDemoMeterState(m, horizonHours);
    } else {
      await loadMeterDetails(numId, horizonHours);
    }
  };

  const handleHorizonChange = async (nextH) => {
    setHorizonHours(nextH);
    if (!selectedMeter) return;
    if (isDemo) {
      loadDemoMeterState(selectedMeter, nextH);
      return;
    }
    setBusy('horizon');
    try {
      const fc = await generateMeterForecast(selectedMeter.id, nextH);
      setForecastData(fc);
      const tp = await fetchTariffProjection(selectedMeter.id);
      setTariffProj(tp);
    } catch (err) {
      setNotice(errorMessage(err, 'Train models or simulate telemetry before generating forecasts.'));
    } finally {
      setBusy('');
    }
  };

  const handleCreateMeter = async (e) => {
    e.preventDefault();
    if (isDemo) {
      const created = {
        ...meterDraft,
        id: Date.now(),
        organization_id: 9001,
        rated_capacity_kw: Number(meterDraft.rated_capacity_kw),
        room_id: meterDraft.room_id ? Number(meterDraft.room_id) : null,
        is_active: true,
        created_at: new Date().toISOString(),
      };
      setMeters((prev) => [...prev, created]);
      setSelectedMeterId(created.id);
      loadDemoMeterState(created, horizonHours);
      setMeterModal(false);
      setNotice(`Demo smart meter ${created.meter_code} added.`);
      return;
    }
    setBusy('create-meter');
    try {
      const created = await createSmartMeter({
        meter_code: meterDraft.meter_code.trim(),
        zone_name: meterDraft.zone_name.trim(),
        meter_type: meterDraft.meter_type,
        rated_capacity_kw: Number(meterDraft.rated_capacity_kw),
        location_tag: meterDraft.location_tag.trim(),
        room_id: meterDraft.room_id ? Number(meterDraft.room_id) : null,
      });
      setMeterModal(false);
      setMeterDraft({ meter_code: '', zone_name: '', meter_type: 'main_incomer', rated_capacity_kw: 60, location_tag: '', room_id: '' });
      setMeters((prev) => [...prev, created]);
      setSelectedMeterId(created.id);
      setNotice(`Registered smart meter ${created.meter_code}. Simulate telemetry or upload CSV next.`);
      await loadMeterDetails(created.id, horizonHours);
    } catch (err) {
      setNotice(errorMessage(err, 'Failed to register smart meter.'));
    } finally {
      setBusy('');
    }
  };

  const handleSimulate = async () => {
    if (!selectedMeter) return;
    if (isDemo) {
      loadDemoMeterState(selectedMeter, horizonHours);
      setNotice(`Simulated 14-day smart meter stream (${anomalyProfile}) for ${selectedMeter.meter_code}.`);
      return;
    }
    setBusy('simulate');
    try {
      const res = await simulateMeterTelemetry(selectedMeter.id, {
        days: 14,
        inject_anomalies: true,
        anomaly_profile: anomalyProfile,
      });
      setNotice(res.message);
      await loadMeterDetails(selectedMeter.id, horizonHours);
    } catch (err) {
      setNotice(errorMessage(err, 'Telemetry simulation failed.'));
    } finally {
      setBusy('');
    }
  };

  const handleTrainModels = async () => {
    if (!selectedMeter) return;
    if (isDemo) {
      loadDemoMeterState(selectedMeter, horizonHours);
      setNotice(`Trained & compared XGBoost, MLPSequence, and RidgeRegression for ${selectedMeter.meter_code}.`);
      return;
    }
    setBusy('train');
    try {
      const res = await trainStlfModels(selectedMeter.id, horizonHours);
      setForecastData(res);
      const [anomRes, featRes, tariffRes] = await Promise.all([
        fetchAnomalies(selectedMeter.id, 'all'),
        fetchFeatureMatrix(selectedMeter.id, 8),
        fetchTariffProjection(selectedMeter.id),
      ]);
      setAnomalies(anomRes);
      setFeatureSummary(featRes);
      setTariffProj(tariffRes);
      setNotice(`STLF training complete. Production model: ${res.production_model?.algorithm || 'Ready'}.`);
    } catch (err) {
      setNotice(errorMessage(err, 'Training requires at least 24 hourly telemetry points.'));
    } finally {
      setBusy('');
    }
  };

  const handleCsvUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedMeter) return;
    if (isDemo) {
      setNotice('Telemetry CSV import runs against the live FastAPI service. Using simulated demo stream.');
      return;
    }
    setBusy('csv');
    try {
      const res = await uploadTelemetryCSV(selectedMeter.id, file);
      setNotice(res.message);
      await loadMeterDetails(selectedMeter.id, horizonHours);
    } catch (err) {
      setNotice(errorMessage(err, 'Failed to import telemetry CSV.'));
    } finally {
      setBusy('');
    }
  };

  const handlePromoteModel = async (modelId) => {
    if (isDemo) {
      setForecastData((prev) => {
        if (!prev) return prev;
        const models = prev.models.map((m) => ({ ...m, is_production: m.id === modelId }));
        return {
          ...prev,
          models,
          production_model: models.find((m) => m.is_production) || prev.production_model,
        };
      });
      return;
    }
    setBusy('promote');
    try {
      await promoteMlModel(modelId);
      const fc = await generateMeterForecast(selectedMeter.id, horizonHours);
      setForecastData(fc);
      setNotice('Promoted selected model to production and regenerated forecasts.');
    } catch (err) {
      setNotice(errorMessage(err, 'Failed to promote model.'));
    } finally {
      setBusy('');
    }
  };

  const handleScanAnomalies = async () => {
    if (!selectedMeter) return;
    if (isDemo) {
      setNotice('Hybrid Isolation Forest + 3-sigma scan refreshed.');
      return;
    }
    setBusy('scan');
    try {
      const updated = await scanMeterAnomalies(selectedMeter.id);
      setAnomalies(updated);
      setNotice(`Hybrid anomaly scan completed (${updated.length} alerts).`);
    } catch (err) {
      setNotice(errorMessage(err, 'Anomaly scan failed.'));
    } finally {
      setBusy('');
    }
  };

  const handleResolveAnomaly = async (alertId, nextStatus, note = '') => {
    if (isDemo) {
      setAnomalies((prev) => prev.map((a) => (
        a.id === alertId ? { ...a, status: nextStatus, resolution_note: note || a.resolution_note } : a
      )));
      setResolveTarget(null);
      setResolutionNote('');
      return;
    }
    setBusy('resolve');
    try {
      const updated = await resolveAnomaly(alertId, { status: nextStatus, resolution_note: note });
      setAnomalies((prev) => prev.map((a) => (a.id === alertId ? updated : a)));
      setResolveTarget(null);
      setResolutionNote('');
      setNotice(`Alert marked as ${nextStatus}.`);
    } catch (err) {
      setNotice(errorMessage(err, 'Could not update anomaly status.'));
    } finally {
      setBusy('');
    }
  };

  const handleRunBenchmark = async () => {
    if (!selectedMeter) return;
    if (isDemo) {
      loadDemoMeterState(selectedMeter, horizonHours);
      setNotice('Synthetic anomaly benchmark executed.');
      return;
    }
    setBusy('benchmark');
    try {
      const res = await runAnomalyBenchmark(selectedMeter.id);
      setBenchmark(res);
      setNotice(`Benchmark complete: F1-Score ${(res.f1_score * 100).toFixed(1)}%.`);
    } catch (err) {
      setNotice(errorMessage(err, 'Benchmark failed.'));
    } finally {
      setBusy('');
    }
  };

  const handleSendLivePacket = async (kind) => {
    if (!selectedMeter) return;
    const cap = Number(selectedMeter.rated_capacity_kw || 50);
    const now = new Date();
    const baseKw = Number((cap * 0.48).toFixed(2));
    const packetSpec = {
      normal: { active_power_kw: baseKw, voltage_v: 230.2, power_factor: 0.96, label: 'Normal reading' },
      spike: { active_power_kw: Number((cap * 0.96).toFixed(2)), voltage_v: 228.1, power_factor: 0.93, label: 'Peak spike (+95%)' },
      sag: { active_power_kw: baseKw, voltage_v: 192.4, power_factor: 0.73, label: '192V voltage sag' },
      drop: { active_power_kw: 0.0, voltage_v: 230.0, power_factor: 0.95, label: '0 kW sensor drop' },
    }[kind];

    if (isDemo) {
      const tsIso = now.toISOString();
      const newPoint = {
        id: Date.now(),
        meter_id: selectedMeter.id,
        recorded_at: tsIso,
        active_power_kw: packetSpec.active_power_kw,
        voltage_v: packetSpec.voltage_v,
        current_a: Number(((packetSpec.active_power_kw * 1000) / Math.max(packetSpec.voltage_v * packetSpec.power_factor, 1)).toFixed(1)),
        power_factor: packetSpec.power_factor,
        ambient_temp_c: 28.5,
        kwh_energy: packetSpec.active_power_kw,
        is_interpolated: false,
        source: 'live_demo_stream',
      };
      setForecastData((prev) => prev ? { ...prev, actual_series: [...(prev.actual_series || []).slice(-47), newPoint] } : prev);
      if (kind !== 'normal') {
        const typeMap = { spike: 'peak_spike', sag: 'voltage_sag', drop: 'sensor_drop' };
        setAnomalies((prev) => [{
          id: Date.now(),
          organization_id: 9001,
          meter_id: selectedMeter.id,
          meter_code: selectedMeter.meter_code,
          zone_name: selectedMeter.zone_name,
          detected_at: tsIso,
          anomaly_type: typeMap[kind],
          severity: kind === 'drop' || kind === 'sag' ? 'critical' : 'high',
          actual_kw: packetSpec.active_power_kw,
          expected_kw: baseKw,
          residual_kw: Number((packetSpec.active_power_kw - baseKw).toFixed(2)),
          anomaly_score: 0.92,
          detection_method: 'hybrid',
          status: 'open',
          resolution_note: null,
        }, ...prev]);
      }
      setNotice(`Streamed live packet (${packetSpec.label}) to ${selectedMeter.meter_code}.`);
      return;
    }

    setBusy('packet');
    try {
      const res = await ingestTelemetry({
        meter_id: selectedMeter.meter_code,
        timestamp: now.toISOString(),
        active_power_kw: packetSpec.active_power_kw,
        voltage_v: packetSpec.voltage_v,
        power_factor: packetSpec.power_factor,
        ambient_temp_c: 28.5,
        source: 'rest_stream',
      });
      setNotice(res.message);
      await loadMeterDetails(selectedMeter.id, horizonHours);
    } catch (err) {
      setNotice(errorMessage(err, 'Live packet ingestion failed.'));
    } finally {
      setBusy('');
    }
  };

  const handleCreateSlab = async (e) => {
    e.preventDefault();
    if (isDemo) {
      setNotice('Tariff slab previewed in demo mode.');
      setSlabModal(false);
      return;
    }
    setBusy('slab');
    try {
      await createTariffSlab({
        slab_name: slabDraft.slab_name.trim(),
        start_hour: Number(slabDraft.start_hour),
        end_hour: Number(slabDraft.end_hour),
        rate_per_kwh: Number(slabDraft.rate_per_kwh),
        is_peak: Boolean(slabDraft.is_peak),
      });
      setSlabModal(false);
      setSlabDraft({ slab_name: '', start_hour: 17, end_hour: 21, rate_per_kwh: 11.5, is_peak: true });
      if (selectedMeter) {
        setTariffProj(await fetchTariffProjection(selectedMeter.id));
      }
      setNotice('Added Time-of-Use tariff slab.');
    } catch (err) {
      setNotice(errorMessage(err, 'Could not add tariff slab.'));
    } finally {
      setBusy('');
    }
  };

  const handleDeleteSlab = async (slabId) => {
    if (isDemo || !selectedMeter) return;
    try {
      await deleteTariffSlab(slabId);
      setTariffProj(await fetchTariffProjection(selectedMeter.id));
    } catch (err) {
      setNotice(errorMessage(err, 'Could not delete slab.'));
    }
  };

  const handleDownloadPdf = async () => {
    if (isDemo) {
      // Download CSV fallback in static demo mode (or print-friendly view)
      handleDownloadCsv();
      setNotice('Downloaded audit CSV in demo mode (live PDF report requires API backend).');
      return;
    }
    setBusy('pdf');
    try {
      const blob = await downloadAuditPdfReport(selectedMeter?.id || null);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `syncspace-energy-audit-${selectedMeter?.meter_code || 'portfolio'}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice('Downloaded SyncSpace Energy Audit PDF report.');
    } catch (err) {
      setNotice(errorMessage(err, 'Failed to download PDF report.'));
    } finally {
      setBusy('');
    }
  };

  const handleDownloadCsv = async () => {
    if (isDemo) {
      const rows = [
        ['Type', 'Meter', 'Timestamp', 'Primary_kW', 'Lower_or_Expected_kW', 'Upper_kW', 'Detail', 'Rate_or_Severity', 'Status_or_Cost'],
        ...(forecastData?.forecast_series || []).map((f) => [
          'forecast', selectedMeter?.meter_code || 'MTR', f.target_timestamp, f.predicted_kw, f.lower_bound_kw, f.upper_bound_kw, `step_${f.horizon_step}`, f.tariff_rate, f.projected_cost,
        ]),
        ...(anomalies || []).map((a) => [
          'anomaly', a.meter_code || 'MTR', a.detected_at, a.actual_kw, a.expected_kw, '', a.anomaly_type, a.severity, a.status,
        ]),
      ];
      const csv = serializeCsv(rows);
      const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `syncspace-audit-${selectedMeter?.meter_code || 'demo'}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }
    try {
      const blob = await downloadAuditCsvReport(selectedMeter?.id || null);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `syncspace-energy-audit-${selectedMeter?.meter_code || 'portfolio'}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setNotice(errorMessage(err, 'Failed to export audit CSV.'));
    }
  };

  // Merge actual telemetry + forecast horizon + anomaly markers for zoomable chart
  const chartData = useMemo(() => {
    const anomalyByHour = new Map();
    for (const a of anomalies) {
      const key = new Date(a.detected_at).toISOString().slice(0, 13);
      anomalyByHour.set(key, a);
    }
    const points = [];
    for (const r of forecastData?.actual_series || []) {
      const dt = new Date(r.recorded_at);
      const key = dt.toISOString().slice(0, 13);
      const hit = anomalyByHour.get(key);
      points.push({
        label: dt.toLocaleString('en-IN', { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' }),
        actual_kw: Number(r.active_power_kw.toFixed(2)),
        predicted_kw: null,
        ci_band: null,
        anomaly_kw: hit ? Number(r.active_power_kw.toFixed(2)) : null,
        anomaly_label: hit ? `${hit.anomaly_type} (${hit.severity})` : null,
        voltage_v: r.voltage_v,
      });
    }
    for (const f of forecastData?.forecast_series || []) {
      const dt = new Date(f.target_timestamp);
      points.push({
        label: dt.toLocaleString('en-IN', { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' }),
        actual_kw: null,
        predicted_kw: Number(f.predicted_kw.toFixed(2)),
        ci_band: [Number(f.lower_bound_kw.toFixed(2)), Number(f.upper_bound_kw.toFixed(2))],
        lower_bound_kw: f.lower_bound_kw,
        upper_bound_kw: f.upper_bound_kw,
        anomaly_kw: null,
        tariff_rate: f.tariff_rate,
      });
    }
    return points;
  }, [anomalies, forecastData]);

  const visibleAnomalies = useMemo(() => {
    if (anomalyFilter === 'all') return anomalies;
    return anomalies.filter((a) => a.status === anomalyFilter);
  }, [anomalies, anomalyFilter]);

  const openCount = useMemo(
    () => anomalies.filter((a) => a.status === 'open').length,
    [anomalies],
  );
  const latestActual = forecastData?.actual_series?.[forecastData.actual_series.length - 1];
  const prodModel = forecastData?.production_model;

  return (
    <section id="smart-grid" data-section className="ss-smart-grid-section">
      <div className="ss-section-caption">
        <span>Smart Grid &amp; Telemetry</span>
        <span>{isDemo ? 'Simulated Demo Telemetry' : 'Sensor & Forecast Analytics'}</span>
      </div>

      <div className="ss-card ss-smart-grid-card">
        <div className="ss-card-heading" style={{ flexWrap: 'wrap', gap: '14px' }}>
          <div>
            <div className="ss-kicker"><span className="ss-kicker-dot" /> Smart Meters &amp; Anomaly Detection</div>
            <h2>Smart Meter Forecast &amp; Unusual Usage Alerts</h2>
            <p>
              Forecast power demand for 1 to 7 days, separate sensor readings from simulated tests, and review voltage, dropout, or load spike incidents.
            </p>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
            <button type="button" className="ss-btn-subtle" onClick={handleDownloadPdf} disabled={Boolean(busy)}>
              <FileText size={14} /> Report PDF
            </button>
            <button type="button" className="ss-btn-subtle" onClick={handleDownloadCsv} disabled={Boolean(busy)}>
              <Download size={14} /> Report CSV
            </button>
            {canManage && (
              <button type="button" className="ss-button ss-button-primary" onClick={() => setMeterModal(true)}>
                <Plus size={14} /> Add Meter
              </button>
            )}
          </div>
        </div>

        {notice && (
          <div className="ss-sg-notice" role="status">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice('')} aria-label="Dismiss notice"><X size={13} /></button>
          </div>
        )}

        {/* 3-Step Guided Pipeline Status */}
        <div className="ss-sg-steps" aria-label="Forecasting workflow progress">
          <div className={'ss-sg-step' + (selectedMeter ? ' is-done' : '')}>
            <span className="ss-sg-step-num">{selectedMeter ? '✓' : '1'}</span>
            <div>
              <strong>1. Add a Meter</strong>
              <small>{selectedMeter ? `${selectedMeter.meter_code} ready` : 'Add your main meter or room meter'}</small>
            </div>
          </div>
          <div className={'ss-sg-step' + ((forecastData?.actual_series?.length || 0) >= 24 ? ' is-done' : '')}>
            <span className="ss-sg-step-num">{(forecastData?.actual_series?.length || 0) >= 24 ? '✓' : '2'}</span>
            <div>
              <strong>2. Load Power Readings</strong>
              <small>{forecastData?.actual_series?.length ? `${forecastData.actual_series.length} hourly readings loaded` : 'Try 14-day sample or upload CSV'}</small>
            </div>
          </div>
          <div className={'ss-sg-step' + (prodModel ? ' is-done' : '')}>
            <span className="ss-sg-step-num">{prodModel ? '✓' : '3'}</span>
            <div>
              <strong>3. Predict &amp; Spot Issues</strong>
              <small>{prodModel ? `${prodModel.algorithm} active (Error ${prodModel.mape_score?.toFixed(1)}%)` : 'Predict power & flag unusual spikes'}</small>
            </div>
          </div>
        </div>

        {/* Meter Selector & Action Toolbar */}
        <div className="ss-sg-toolbar">
          <div className="ss-sg-meter-select">
            <label htmlFor="ss-meter-picker">SELECTED METER</label>
            <select
              id="ss-meter-picker"
              value={selectedMeter?.id || ''}
              onChange={(e) => handleSelectMeter(e.target.value)}
              disabled={meters.length === 0}
            >
              {meters.length === 0 ? (
                <option value="">No smart meters added yet</option>
              ) : (
                meters.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.meter_code} · {m.zone_name} ({formatMeterTypeLabel(m.meter_type)}, {m.rated_capacity_kw} kW)
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="ss-sg-actions-row">
            <div className="ss-sg-segmented" role="group" aria-label="Prediction window">
              {[24, 72, 168].map((h) => (
                <button
                  key={h}
                  type="button"
                  className={horizonHours === h ? 'is-active' : ''}
                  onClick={() => handleHorizonChange(h)}
                  disabled={!selectedMeter || Boolean(busy)}
                >
                  {h === 168 ? '7 days' : h === 72 ? '3 days' : '24 hrs'}
                </button>
              ))}
            </div>

            {canManage && selectedMeter && (
              <>
                <select
                  aria-label="Sample issue type"
                  className="ss-sg-mini-select"
                  value={anomalyProfile}
                  onChange={(e) => setAnomalyProfile(e.target.value)}
                >
                  <option value="mixed">Sample: Mix of Issues</option>
                  <option value="hvac_surge">Sample: AC Power Spike</option>
                  <option value="phantom_load">Sample: Overnight Waste</option>
                  <option value="voltage_sag">Sample: Low Voltage Drop</option>
                  <option value="sensor_drop">Sample: 0 kW Offline</option>
                </select>
                <button type="button" className="ss-btn-subtle" onClick={handleSimulate} disabled={Boolean(busy)}>
                  <Waves size={14} /> {busy === 'simulate' ? 'Loading…' : 'Load 14-Day Sample'}
                </button>
                <input
                  ref={csvInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  style={{ display: 'none' }}
                  onChange={handleCsvUpload}
                />
                <button
                  type="button"
                  className="ss-btn-subtle"
                  onClick={() => csvInputRef.current?.click()}
                  disabled={Boolean(busy)}
                >
                  <UploadCloud size={14} /> {busy === 'csv' ? 'Importing…' : 'Import CSV'}
                </button>
                <button
                  type="button"
                  className="ss-btn-primary"
                  onClick={handleTrainModels}
                  disabled={Boolean(busy)}
                >
                  <BrainCircuit size={14} /> {busy === 'train' ? 'Predicting…' : 'Predict & Scan'}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Empty State if no meters */}
        {!selectedMeter ? (
          <div className="ss-chart-empty" style={{ margin: '20px 0' }}>
            <div className="ss-empty-mark"><Gauge size={22} /></div>
            <strong>No meters added yet</strong>
            <p style={{ margin: '6px 0 16px', color: '#798076', fontSize: '13px', maxWidth: '520px' }}>
              Add a meter (Main Building, AC, Lighting, or Lab) and load a 14-day sample or upload a CSV to predict upcoming electricity use and spot problems.
            </p>
            {canManage && (
              <button type="button" className="ss-button ss-button-primary" onClick={() => setMeterModal(true)}>
                <Plus size={14} /> Add First Meter
              </button>
            )}
          </div>
        ) : (
          <>
            {/* KPI Strip */}
            <div className="ss-sg-kpi-grid">
              <div className="ss-sub-metric">
                <small>Latest Power Draw</small>
                <strong>
                  {latestActual ? `${latestActual.active_power_kw.toFixed(1)}` : '—'} <span>kW</span>
                </strong>
                <span>
                  {latestActual
                    ? `${latestActual.voltage_v?.toFixed(0) || 230} V · Efficiency ${Math.round((latestActual.power_factor || 0.95) * 100)}%`
                    : 'No readings loaded yet'}
                </span>
              </div>
              <div className="ss-sub-metric">
                <small>Active Forecast Method</small>
                <strong>{prodModel ? prodModel.algorithm : 'Not run yet'}</strong>
                <span>
                  {prodModel && prodModel.mape_score != null
                    ? `Avg error ${prodModel.mape_score.toFixed(1)}% · Fit ${(prodModel.r2_score * 100)?.toFixed(0)}%`
                    : 'Click Predict & Scan'}
                </span>
              </div>
              <div className="ss-sub-metric">
                <small>Next {horizonHours === 168 ? '7-Day' : horizonHours === 72 ? '3-Day' : '24h'} Est. Bill</small>
                <strong>
                  ₹{(forecastData?.total_projected_cost || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                </strong>
                <span>
                  {(forecastData?.total_projected_kwh || 0).toLocaleString('en-IN', { maximumFractionDigits: 1 })} units ·
                  Peak {tariffProj?.peak_share_pct ?? 0}%
                </span>
              </div>
              <div className="ss-sub-metric">
                <small>Unusual Usage Alerts</small>
                <strong style={{ color: openCount > 0 ? '#b54724' : '#386629' }}>
                  {openCount} <span>open</span>
                </strong>
                <span>{anomalies.length} total issues spotted</span>
              </div>
            </div>

            {canManage && (
              <div className="ss-sg-live-bar">
                <div className="ss-sg-live-label">
                  <span className="ss-sg-live-dot" />
                  <span><strong>Telemetry Simulator (Test Mode):</strong> Inject synthetic packets to <code>{selectedMeter.meter_code}</code> to verify alert detection:</span>
                </div>
                <div className="ss-sg-live-actions">
                  <button type="button" className="ss-sg-live-btn" onClick={() => handleSendLivePacket('normal')} disabled={Boolean(busy)}>
                    + Normal Reading
                  </button>
                  <button type="button" className="ss-sg-live-btn is-fault" onClick={() => handleSendLivePacket('spike')} disabled={Boolean(busy)}>
                    + Sudden Spike
                  </button>
                  <button type="button" className="ss-sg-live-btn is-fault" onClick={() => handleSendLivePacket('sag')} disabled={Boolean(busy)}>
                    + Low Voltage (192V)
                  </button>
                  <button type="button" className="ss-sg-live-btn is-fault" onClick={() => handleSendLivePacket('drop')} disabled={Boolean(busy)}>
                    + Meter Offline (0 kW)
                  </button>
                </div>
              </div>
            )}

            {/* Interactive Zoomable Forecast vs Actual Chart */}
            <div className="ss-sg-chart-box">
              <div className="ss-sg-chart-head">
                <div>
                  <strong>Past Power Use vs. Next {horizonHours === 168 ? '7-Day' : horizonHours === 72 ? '3-Day' : '24-Hour'} Prediction</strong>
                  <small>Drag the slider below the chart to zoom in on specific hours or red alert dots.</small>
                </div>
                <span className="ss-sg-tariff-pill">
                  <Sparkles size={12} /> {organization?.tariffMode === 'time_of_use' ? 'Peak / Off-Peak Rates Active' : 'Time-of-Day Rates'}
                </span>
              </div>

              {chartData.length === 0 ? (
                <div className="ss-chart-empty" style={{ margin: '16px 0' }}>
                  <strong>No readings yet for {selectedMeter.meter_code}</strong>
                  <span style={{ fontSize: '12px', color: '#798076' }}>
                    Click &ldquo;Load 14-Day Sample&rdquo; or &ldquo;Import CSV&rdquo; above to see the chart and forecast.
                  </span>
                </div>
              ) : (
                <div style={{ width: '100%', height: 340 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={chartData} margin={{ top: 12, right: 20, left: -5, bottom: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e1e3d8" vertical={false} />
                      <XAxis dataKey="label" stroke="#798076" fontSize={10} minTickGap={24} tickLine={false} />
                      <YAxis stroke="#798076" fontSize={11} tickLine={false} unit=" kW" />
                      <Tooltip content={<SmartGridTooltip />} />
                      <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '6px' }} />
                      <Area
                        type="monotone"
                        dataKey="ci_band"
                        name="Expected Range"
                        stroke="none"
                        fill="#accf65"
                        fillOpacity={0.28}
                        connectNulls={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="actual_kw"
                        name="Actual Power (kW)"
                        stroke="#19362a"
                        strokeWidth={2.2}
                        dot={false}
                        connectNulls={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="predicted_kw"
                        name="Predicted Power (kW)"
                        stroke="#5b8c2a"
                        strokeWidth={2.2}
                        strokeDasharray="5 4"
                        dot={false}
                        connectNulls={false}
                      />
                      <Scatter
                        dataKey="anomaly_kw"
                        name="Unusual Spike / Issue"
                        fill="#d84a2a"
                      />
                      <Brush dataKey="label" height={24} stroke="#19362a" fill="#f3f5ec" />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Sub-panel Navigation Tabs */}
            <div className="ss-filter-tabs" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', margin: '18px 0 14px' }}>
              <button
                type="button"
                className={'ss-tab-pill' + (activeTab === 'models' ? ' is-active' : '')}
                onClick={() => setActiveTab('models')}
              >
                <Cpu size={13} /> Forecast Accuracy &amp; Details
              </button>
              <button
                type="button"
                className={'ss-tab-pill' + (activeTab === 'anomalies' ? ' is-active' : '')}
                onClick={() => setActiveTab('anomalies')}
              >
                <ShieldAlert size={13} /> Unusual Usage Alerts ({anomalies.length})
              </button>
              <button
                type="button"
                className={'ss-tab-pill' + (activeTab === 'tariffs' ? ' is-active' : '')}
                onClick={() => setActiveTab('tariffs')}
              >
                <Sliders size={13} /> Time-of-Day Rates &amp; Saving Tips
              </button>
            </div>

            {/* TAB 1: Model Evaluation & Feature Engineering */}
            {activeTab === 'models' && (
              <div className="ss-sg-panel-stack">
                <div className="ss-sg-subcard">
                  <div className="ss-sg-subhead">
                    <h3>Forecast Methods Compared</h3>
                    <small>SyncSpace tests 3 prediction methods automatically and selects the most accurate one (lowest typical diff kW / RMSE wins).</small>
                  </div>
                  {(!forecastData?.models || forecastData.models.length === 0) ? (
                    <p className="ss-sg-muted">No forecasts run yet. Load 14-day sample readings and click &ldquo;Predict &amp; Scan&rdquo;.</p>
                  ) : (
                    <div className="ss-table-scroll">
                      <table className="ss-sg-table">
                        <thead>
                          <tr>
                            <th>METHOD</th>
                            <th>AVG ERROR (%)</th>
                            <th>TYPICAL DIFF (kW)</th>
                            <th>FIT SCORE</th>
                            <th>1h ERROR</th>
                            <th>24h ERROR</th>
                            <th>READINGS USED</th>
                            <th>STATUS</th>
                          </tr>
                        </thead>
                        <tbody>
                          {forecastData.models.map((m) => (
                            <tr key={m.id}>
                              <td>
                                <strong>{m.algorithm}</strong>
                                <small>{m.model_name}</small>
                              </td>
                              <td>{m.mape_score?.toFixed(2) ?? '—'}%</td>
                              <td>{m.rmse_score?.toFixed(2) ?? '—'}</td>
                              <td>{m.r2_score != null ? `${(m.r2_score * 100).toFixed(0)}%` : '—'}</td>
                              <td>{m.horizon_1h_mape?.toFixed(2) ?? '—'}%</td>
                              <td>{m.horizon_24h_mape?.toFixed(2) ?? '—'}%</td>
                              <td>{m.training_samples}</td>
                              <td>
                                {m.is_production ? (
                                  <span className="ss-sg-badge-prod"><CheckCircle2 size={12} /> Active</span>
                                ) : canManage ? (
                                  <button type="button" className="ss-sg-link-btn" onClick={() => handlePromoteModel(m.id)}>
                                    Use This
                                  </button>
                                ) : (
                                  <span className="ss-sg-muted">Backup</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="ss-sg-subcard">
                  <div className="ss-sg-subhead">
                    <h3>How Recent Readings Are Prepared</h3>
                    <small>
                      {featureSummary
                        ? `${featureSummary.total_raw_points} raw readings cleaned into ${featureSummary.hourly_points} hourly points (${featureSummary.interpolated_points} gaps filled)`
                        : 'Uses time of day, yesterday’s load, last week’s load, and outside temperature to make predictions'}
                    </small>
                  </div>
                  {featureSummary?.samples?.length ? (
                    <div className="ss-table-scroll">
                      <table className="ss-sg-table">
                        <thead>
                          <tr>
                            <th>TIME</th>
                            <th>POWER (kW)</th>
                            <th>1h AGO</th>
                            <th>YESTERDAY</th>
                            <th>LAST WEEK</th>
                            <th>24h AVG</th>
                            <th>OUTSIDE TEMP</th>
                          </tr>
                        </thead>
                        <tbody>
                          {featureSummary.samples.slice(-6).map((row) => (
                            <tr key={row.timestamp}>
                              <td><code>{row.timestamp}</code></td>
                              <td><strong>{row.active_power_kw}</strong></td>
                              <td>{row.lag_1h} kW</td>
                              <td>{row.lag_24h} kW</td>
                              <td>{row.lag_168h} kW</td>
                              <td>{row.roll_mean_24h} kW</td>
                              <td>{row.ambient_temp_c}°C</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="ss-sg-muted">Load meter readings to see the hourly summary.</p>
                  )}
                </div>
              </div>
            )}

            {/* TAB 2: Hybrid Anomaly Surveillance & Benchmark */}
            {activeTab === 'anomalies' && (
              <div className="ss-sg-panel-stack">
                <div className="ss-sg-subcard">
                  <div className="ss-sg-subhead" style={{ flexWrap: 'wrap', gap: '10px' }}>
                    <div>
                      <h3>Unusual Usage Alerts</h3>
                      <small>Automatically flags sudden power jumps, overnight waste, low voltage, or meter dropouts.</small>
                    </div>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      {['all', 'open', 'acknowledged', 'resolved'].map((st) => (
                        <button
                          key={st}
                          type="button"
                          className={'ss-tab-pill' + (anomalyFilter === st ? ' is-active' : '')}
                          onClick={() => setAnomalyFilter(st)}
                        >
                          {st === 'acknowledged' ? 'Seen' : st.charAt(0).toUpperCase() + st.slice(1)}
                        </button>
                      ))}
                      {canManage && (
                        <button type="button" className="ss-btn-subtle" onClick={handleScanAnomalies} disabled={Boolean(busy)}>
                          <RefreshCw size={13} /> Re-check
                        </button>
                      )}
                      <button type="button" className="ss-btn-subtle" onClick={handleRunBenchmark} disabled={Boolean(busy)}>
                        <Activity size={13} /> Test Alert Accuracy
                      </button>
                    </div>
                  </div>

                  {benchmark && (
                    <div className="ss-sg-benchmark-bar">
                      <div><small>ALERT ACCURACY CHECK ({benchmark.test_window_hours}h test)</small></div>
                      <div className="ss-sg-bench-metrics">
                        <span>Correct Alerts: <strong>{(benchmark.precision * 100).toFixed(1)}%</strong></span>
                        <span>Issues Caught: <strong>{(benchmark.recall * 100).toFixed(1)}%</strong></span>
                        <span>Overall Score: <strong>{(benchmark.f1_score * 100).toFixed(1)}%</strong></span>
                        <span>Speed: <strong>{benchmark.avg_detection_latency_minutes} min</strong></span>
                      </div>
                    </div>
                  )}

                  {visibleAnomalies.length === 0 ? (
                    <p className="ss-sg-muted">No alerts under &ldquo;{anomalyFilter}&rdquo;.</p>
                  ) : (
                    <div className="ss-table-scroll">
                      <table className="ss-sg-table">
                        <thead>
                          <tr>
                            <th>WHEN</th>
                            <th>ISSUE</th>
                            <th>URGENCY</th>
                            <th>ACTUAL vs EXPECTED</th>
                            <th>CONFIDENCE</th>
                            <th>STATUS</th>
                            <th>ACTION</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleAnomalies.slice(0, 30).map((a) => {
                            const sevStyle = SEVERITY_COLORS[a.severity] || SEVERITY_COLORS.medium;
                            return (
                              <tr key={a.id}>
                                <td>{new Date(a.detected_at).toLocaleString('en-IN', { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</td>
                                <td><code>{a.anomaly_type.replaceAll('_', ' ')}</code><small>{a.detection_method}</small></td>
                                <td>
                                  <span style={{
                                    padding: '3px 9px',
                                    borderRadius: '999px',
                                    fontSize: '12px',
                                    fontWeight: 600,
                                    background: sevStyle.bg,
                                    color: sevStyle.text,
                                    border: `1px solid ${sevStyle.border}`,
                                  }}>
                                    {a.severity.toUpperCase()}
                                  </span>
                                </td>
                                <td>
                                  <strong>{a.actual_kw.toFixed(1)} kW</strong>
                                  <small>Expected {a.expected_kw.toFixed(1)} kW ({a.residual_kw >= 0 ? '+' : ''}{a.residual_kw.toFixed(1)})</small>
                                </td>
                                <td>{(a.anomaly_score * 100).toFixed(0)}%</td>
                                <td>
                                  <strong>{a.status === 'acknowledged' ? 'seen' : a.status}</strong>
                                  {a.resolution_note && <small>{a.resolution_note}</small>}
                                </td>
                                <td>
                                  {canManage && a.status !== 'resolved' ? (
                                    <div style={{ display: 'flex', gap: '6px' }}>
                                      {a.status === 'open' && (
                                        <button
                                          type="button"
                                          className="ss-sg-link-btn"
                                          onClick={() => handleResolveAnomaly(a.id, 'acknowledged', 'Investigating alert')}
                                        >
                                          Mark Seen
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        className="ss-sg-link-btn"
                                        onClick={() => {
                                          setResolveTarget(a);
                                          setResolutionNote(a.resolution_note || '');
                                        }}
                                      >
                                        Fix / Close
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="ss-sg-muted">{a.status === 'resolved' ? 'Closed' : '—'}</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 3: ToU Tariff Slabs & Cost Optimization */}
            {activeTab === 'tariffs' && (
              <div className="ss-sg-panel-stack">
                <div className="ss-sg-subcard">
                  <div className="ss-sg-subhead">
                    <div>
                      <h3>Electricity Rates by Time of Day</h3>
                      <small>
                        Estimated Daily Cost: <strong>₹{(tariffProj?.projected_daily_cost_inr || 0).toLocaleString('en-IN')}</strong> ·
                        Monthly Est: <strong>₹{(tariffProj?.projected_monthly_cost_inr || 0).toLocaleString('en-IN')}</strong>
                      </small>
                    </div>
                    {canManage && (
                      <button type="button" className="ss-btn-subtle" onClick={() => setSlabModal(true)}>
                        <Plus size={13} /> Add Time Rate
                      </button>
                    )}
                  </div>

                  {tariffProj?.slab_breakdown?.length ? (
                    <div className="ss-table-scroll">
                      <table className="ss-sg-table">
                        <thead>
                          <tr>
                            <th>TIME WINDOW</th>
                            <th>HOURS</th>
                            <th>RATE (₹/unit)</th>
                            <th>24h ACTUAL</th>
                            <th>24h PREDICTED</th>
                            <th>EST. COST</th>
                          </tr>
                        </thead>
                        <tbody>
                          {tariffProj.slab_breakdown.map((s, idx) => (
                            <tr key={`${s.slab_name}-${s.hours_range}-${idx}`}>
                              <td>
                                <strong>{s.slab_name}</strong>
                                {s.is_peak && <small style={{ color: '#b54724' }}>High-Cost Peak Hours</small>}
                              </td>
                              <td>{s.hours_range}</td>
                              <td>₹{s.rate_per_kwh.toFixed(2)}</td>
                              <td>{s.actual_kwh.toFixed(1)} units (₹{s.actual_cost.toLocaleString('en-IN')})</td>
                              <td>{s.forecast_kwh.toFixed(1)} units</td>
                              <td><strong>₹{s.forecast_cost.toLocaleString('en-IN')}</strong></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="ss-sg-muted">No time-of-day rates set up yet.</p>
                  )}

                  {canManage && tariffProj?.slabs?.length > 0 && !isDemo && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '12px' }}>
                      {tariffProj.slabs.map((slab) => (
                        <span key={slab.id} className="ss-sg-slab-chip">
                          {slab.slab_name} ({slab.start_hour}:00–{slab.end_hour}:59 · ₹{slab.rate_per_kwh})
                          <button type="button" onClick={() => handleDeleteSlab(slab.id)} aria-label={`Delete ${slab.slab_name}`}>
                            <Trash2 size={11} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {tariffProj?.recommendations?.length > 0 && (
                  <div className="ss-sg-subcard">
                    <div className="ss-sg-subhead">
                      <h3>Ways to Lower Peak-Hour Costs</h3>
                      <small>Move heavy appliance usage out of expensive evening hours to save money</small>
                    </div>
                    <div style={{ display: 'grid', gap: '10px' }}>
                      {tariffProj.recommendations.map((rec, idx) => (
                        <div key={idx} className="ss-sg-rec-item">
                          <div>
                            <strong><AlertTriangle size={14} style={{ display: 'inline', marginRight: '6px', color: '#b54724' }} />{rec.title}</strong>
                            <p>{rec.rationale}</p>
                          </div>
                          <div className="ss-sg-rec-save">
                            <strong>₹{rec.estimated_monthly_savings_inr.toLocaleString('en-IN')}</strong>
                            <small>/month est. savings</small>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Register Smart Meter Modal */}
      {meterModal && (
        <div className="ss-modal-backdrop" onClick={() => setMeterModal(false)}>
          <div className="ss-modal" role="dialog" aria-modal="true" aria-label="Add Smart Meter" onClick={(e) => e.stopPropagation()}>
            <div className="ss-modal-head">
              <h3>Add a Meter</h3>
              <button type="button" className="ss-modal-close" onClick={() => setMeterModal(false)}>✕</button>
            </div>
            <form onSubmit={handleCreateMeter} className="ss-modal-form">
              <div className="ss-modal-form-row">
                <label className="ss-form-field">
                  <span>METER ID / CODE</span>
                  <input
                    required
                    placeholder="MTR-MAIN-01"
                    value={meterDraft.meter_code}
                    onChange={(e) => setMeterDraft({ ...meterDraft, meter_code: e.target.value })}
                  />
                </label>
                <label className="ss-form-field">
                  <span>AREA / ROOM NAME</span>
                  <input
                    required
                    placeholder="Main Building or Lab"
                    value={meterDraft.zone_name}
                    onChange={(e) => setMeterDraft({ ...meterDraft, zone_name: e.target.value })}
                  />
                </label>
              </div>
              <div className="ss-modal-form-row">
                <label className="ss-form-field">
                  <span>WHAT DOES IT MEASURE?</span>
                  <select
                    value={meterDraft.meter_type}
                    onChange={(e) => setMeterDraft({ ...meterDraft, meter_type: e.target.value })}
                  >
                    {METER_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                </label>
                <label className="ss-form-field">
                  <span>MAX CAPACITY (kW)</span>
                  <input
                    type="number"
                    min="1"
                    step="0.5"
                    required
                    value={meterDraft.rated_capacity_kw}
                    onChange={(e) => setMeterDraft({ ...meterDraft, rated_capacity_kw: e.target.value })}
                  />
                </label>
              </div>
              <div className="ss-modal-form-row">
                <label className="ss-form-field">
                  <span>LOCATION NOTE</span>
                  <input
                    placeholder="Ground Floor Panel"
                    value={meterDraft.location_tag}
                    onChange={(e) => setMeterDraft({ ...meterDraft, location_tag: e.target.value })}
                  />
                </label>
                <label className="ss-form-field">
                  <span>LINK TO A ROOM (OPTIONAL)</span>
                  <select
                    value={meterDraft.room_id}
                    onChange={(e) => setMeterDraft({ ...meterDraft, room_id: e.target.value })}
                  >
                    <option value="">Whole Building / Standalone</option>
                    {rooms.map((r) => <option key={r.id} value={r.id}>{r.name} · {r.block}</option>)}
                  </select>
                </label>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' }}>
                <button type="button" className="ss-btn-subtle" onClick={() => setMeterModal(false)}>Cancel</button>
                <button type="submit" className="ss-btn-primary" disabled={busy === 'create-meter'}>
                  Save Meter
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Resolve Anomaly Modal */}
      {resolveTarget && (
        <div className="ss-modal-backdrop" onClick={() => setResolveTarget(null)}>
          <div className="ss-modal" role="dialog" aria-modal="true" aria-label="Close Alert" onClick={(e) => e.stopPropagation()}>
            <div className="ss-modal-head">
              <h3>Close Usage Alert</h3>
              <button type="button" className="ss-modal-close" onClick={() => setResolveTarget(null)}>✕</button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleResolveAnomaly(resolveTarget.id, 'resolved', resolutionNote);
              }}
              className="ss-modal-form"
            >
              <p style={{ fontSize: '13px', color: '#566055', margin: '0' }}>
                Alert: <strong>{resolveTarget.anomaly_type.replaceAll('_', ' ')}</strong> ({resolveTarget.severity}) · Actual {resolveTarget.actual_kw} kW vs Expected {resolveTarget.expected_kw} kW.
              </p>
              <label className="ss-form-field">
                <span>WHAT DID YOU DO TO FIX IT?</span>
                <textarea
                  rows={3}
                  required
                  placeholder="e.g., Turned off AC left running overnight and set timer."
                  value={resolutionNote}
                  onChange={(e) => setResolutionNote(e.target.value)}
                />
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
                <button type="button" className="ss-btn-subtle" onClick={() => setResolveTarget(null)}>Cancel</button>
                <button type="submit" className="ss-btn-primary" disabled={busy === 'resolve'}>
                  Mark Fixed
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add ToU Tariff Slab Modal */}
      {slabModal && (
        <div className="ss-modal-backdrop" onClick={() => setSlabModal(false)}>
          <div className="ss-modal" role="dialog" aria-modal="true" aria-label="Add Time-of-Day Rate" onClick={(e) => e.stopPropagation()}>
            <div className="ss-modal-head">
              <h3>Add Time-of-Day Electricity Rate</h3>
              <button type="button" className="ss-modal-close" onClick={() => setSlabModal(false)}>✕</button>
            </div>
            <form onSubmit={handleCreateSlab} className="ss-modal-form">
              <label className="ss-form-field">
                <span>TIME WINDOW NAME</span>
                <input
                  required
                  placeholder="Evening Peak"
                  value={slabDraft.slab_name}
                  onChange={(e) => setSlabDraft({ ...slabDraft, slab_name: e.target.value })}
                />
              </label>
              <div className="ss-modal-form-row">
                <label className="ss-form-field">
                  <span>START HOUR (0–23)</span>
                  <input
                    type="number"
                    min="0"
                    max="23"
                    required
                    value={slabDraft.start_hour}
                    onChange={(e) => setSlabDraft({ ...slabDraft, start_hour: e.target.value })}
                  />
                </label>
                <label className="ss-form-field">
                  <span>END HOUR (0–23)</span>
                  <input
                    type="number"
                    min="0"
                    max="23"
                    required
                    value={slabDraft.end_hour}
                    onChange={(e) => setSlabDraft({ ...slabDraft, end_hour: e.target.value })}
                  />
                </label>
              </div>
              <label className="ss-form-field">
                <span>PRICE PER UNIT (₹/kWh)</span>
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  required
                  value={slabDraft.rate_per_kwh}
                  onChange={(e) => setSlabDraft({ ...slabDraft, rate_per_kwh: e.target.value })}
                />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px' }}>
                <input
                  type="checkbox"
                  checked={slabDraft.is_peak}
                  onChange={(e) => setSlabDraft({ ...slabDraft, is_peak: e.target.checked })}
                />
                This is an expensive Peak-Hour window
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
                <button type="button" className="ss-btn-subtle" onClick={() => setSlabModal(false)}>Cancel</button>
                <button type="submit" className="ss-btn-primary" disabled={busy === 'slab'}>
                  Save Rate
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
