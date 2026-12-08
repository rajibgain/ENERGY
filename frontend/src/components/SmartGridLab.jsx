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
  { value: 'main_incomer', label: 'Main Incomer' },
  { value: 'hvac', label: 'HVAC Chiller / AC' },
  { value: 'lighting', label: 'Lighting Circuit' },
  { value: 'lab_equipment', label: 'Lab / Equipment Bus' },
];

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
    <section id="smart-grid" data-section className="ss-smart-grid-section" style={{ marginTop: '36px' }}>
      <div className="ss-section-caption">
        <span>SMART GRID AI · STLF &amp; ANOMALIES</span>
        <span>04 — ML ENGINE</span>
      </div>

      <div className="ss-card ss-smart-grid-card">
        <div className="ss-card-heading" style={{ flexWrap: 'wrap', gap: '14px' }}>
          <div>
            <div className="ss-kicker"><span className="ss-kicker-dot" /> SHORT-TERM LOAD FORECASTING &amp; SURVEILLANCE</div>
            <h2>Smart Meter Telemetry &amp; Anomaly Engine</h2>
            <p>
              High-frequency ingestion, cyclical &amp; lag feature engineering, XGBoost/MLP/Ridge forecasting (1h–168h),
              Isolation Forest + 3σ hybrid anomaly detection, and Time-of-Use cost optimization.
            </p>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
            <button type="button" className="ss-btn-subtle" onClick={handleDownloadPdf} disabled={Boolean(busy)}>
              <FileText size={14} /> Audit PDF
            </button>
            <button type="button" className="ss-btn-subtle" onClick={handleDownloadCsv} disabled={Boolean(busy)}>
              <Download size={14} /> Audit CSV
            </button>
            {canManage && (
              <button type="button" className="ss-button ss-button-primary" onClick={() => setMeterModal(true)}>
                <Plus size={14} /> Register Meter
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

        {/* Meter Selector & Action Toolbar */}
        <div className="ss-sg-toolbar">
          <div className="ss-sg-meter-select">
            <label htmlFor="ss-meter-picker">ACTIVE SMART METER</label>
            <select
              id="ss-meter-picker"
              value={selectedMeter?.id || ''}
              onChange={(e) => handleSelectMeter(e.target.value)}
              disabled={meters.length === 0}
            >
              {meters.length === 0 ? (
                <option value="">No smart meters registered</option>
              ) : (
                meters.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.meter_code} · {m.zone_name} ({m.meter_type}, {m.rated_capacity_kw} kW)
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="ss-sg-actions-row">
            <div className="ss-sg-segmented" role="group" aria-label="Forecast horizon">
              {[24, 72, 168].map((h) => (
                <button
                  key={h}
                  type="button"
                  className={horizonHours === h ? 'is-active' : ''}
                  onClick={() => handleHorizonChange(h)}
                  disabled={!selectedMeter || Boolean(busy)}
                >
                  {h === 168 ? '7d (168h)' : `${h}h`}
                </button>
              ))}
            </div>

            {canManage && selectedMeter && (
              <>
                <select
                  aria-label="Simulation fault profile"
                  className="ss-sg-mini-select"
                  value={anomalyProfile}
                  onChange={(e) => setAnomalyProfile(e.target.value)}
                >
                  <option value="mixed">Sim: Mixed Faults</option>
                  <option value="hvac_surge">Sim: HVAC Surge</option>
                  <option value="phantom_load">Sim: Phantom Load</option>
                  <option value="voltage_sag">Sim: Voltage Sag</option>
                  <option value="sensor_drop">Sim: 0 kW Dropout</option>
                </select>
                <button type="button" className="ss-btn-subtle" onClick={handleSimulate} disabled={Boolean(busy)}>
                  <Waves size={14} /> {busy === 'simulate' ? 'Streaming…' : 'Simulate 14d'}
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
                  className="ss-button ss-button-primary"
                  onClick={handleTrainModels}
                  disabled={Boolean(busy)}
                >
                  <BrainCircuit size={14} /> {busy === 'train' ? 'Training ML…' : 'Train & Forecast'}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Empty State if no meters */}
        {!selectedMeter ? (
          <div className="ss-chart-empty" style={{ margin: '20px 0' }}>
            <div className="ss-empty-mark"><Gauge size={22} /></div>
            <strong>No smart meters configured yet</strong>
            <p style={{ margin: '6px 0 16px', color: '#798076', fontSize: '13px', maxWidth: '520px' }}>
              Register a smart meter (Main Incomer, HVAC, Lighting, or Lab Bus) and simulate 14 days of telemetry
              or upload a CSV to train XGBoost, MLP, and Isolation Forest models.
            </p>
            {canManage && (
              <button type="button" className="ss-button ss-button-primary" onClick={() => setMeterModal(true)}>
                <Plus size={14} /> Register First Smart Meter
              </button>
            )}
          </div>
        ) : (
          <>
            {/* KPI Strip */}
            <div className="ss-sg-kpi-grid">
              <div className="ss-sub-metric">
                <small>Latest Meter Draw</small>
                <strong>
                  {latestActual ? `${latestActual.active_power_kw.toFixed(1)}` : '—'} <span>kW</span>
                </strong>
                <span>
                  {latestActual
                    ? `${latestActual.voltage_v?.toFixed(0) || 230} V · PF ${latestActual.power_factor?.toFixed(2) || '0.95'}`
                    : 'No telemetry yet'}
                </span>
              </div>
              <div className="ss-sub-metric">
                <small>Production STLF Model</small>
                <strong>{prodModel ? prodModel.algorithm : 'Untrained'}</strong>
                <span>
                  {prodModel && prodModel.mape_score != null
                    ? `MAPE ${prodModel.mape_score.toFixed(2)}% · R² ${prodModel.r2_score?.toFixed(3)}`
                    : 'Click Train & Forecast'}
                </span>
              </div>
              <div className="ss-sub-metric">
                <small>{horizonHours}h Forecasted Cost</small>
                <strong>
                  ₹{(forecastData?.total_projected_cost || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                </strong>
                <span>
                  {(forecastData?.total_projected_kwh || 0).toLocaleString('en-IN', { maximumFractionDigits: 1 })} kWh ·
                  Peak {tariffProj?.peak_share_pct ?? 0}%
                </span>
              </div>
              <div className="ss-sub-metric">
                <small>Hybrid Anomaly Alerts</small>
                <strong style={{ color: openCount > 0 ? '#b54724' : '#386629' }}>
                  {openCount} <span>open</span>
                </strong>
                <span>{anomalies.length} total flagged (3σ + Isolation Forest)</span>
              </div>
            </div>

            {/* Interactive Zoomable Forecast vs Actual Chart */}
            <div className="ss-sg-chart-box">
              <div className="ss-sg-chart-head">
                <div>
                  <strong>Actual Telemetry vs. {horizonHours}h Load Forecast (95% Confidence Band)</strong>
                  <small>Drag the bottom brush slider to zoom into specific hours or anomaly spikes.</small>
                </div>
                <span className="ss-sg-tariff-pill">
                  <Sparkles size={12} /> {organization?.tariffMode === 'time_of_use' ? 'Time-of-Use Slabs Active' : 'ToU Slab Pricing'}
                </span>
              </div>

              {chartData.length === 0 ? (
                <div className="ss-chart-empty" style={{ margin: '16px 0' }}>
                  <strong>No telemetry points for {selectedMeter.meter_code}</strong>
                  <span style={{ fontSize: '12px', color: '#798076' }}>
                    Click &ldquo;Simulate 14d&rdquo; or &ldquo;Import CSV&rdquo; above to stream data and train forecasts.
                  </span>
                </div>
              ) : (
                <div style={{ width: '100%', height: 340 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={chartData} margin={{ top: 12, right: 20, left: -5, bottom: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e1e3d8" vertical={false} />
                      <XAxis dataKey="label" stroke="#798076" fontSize={10} minTickGap={24} tickLine={false} />
                      <YAxis stroke="#798076" fontSize={11} tickLine={false} unit=" kW" />
                      <Tooltip
                        contentStyle={{ background: '#fafaf5', borderColor: '#d7dccb', borderRadius: '8px', fontSize: '12px' }}
                        formatter={(val, name) => {
                          if (Array.isArray(val)) return [`${val[0]} – ${val[1]} kW`, '95% Confidence Band'];
                          return [`${val} kW`, name];
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '6px' }} />
                      <Area
                        type="monotone"
                        dataKey="ci_band"
                        name="95% Confidence Band"
                        stroke="none"
                        fill="#accf65"
                        fillOpacity={0.28}
                        connectNulls={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="actual_kw"
                        name="Actual Load (kW)"
                        stroke="#19362a"
                        strokeWidth={2.2}
                        dot={false}
                        connectNulls={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="predicted_kw"
                        name="Forecasted Load (kW)"
                        stroke="#5b8c2a"
                        strokeWidth={2.2}
                        strokeDasharray="5 4"
                        dot={false}
                        connectNulls={false}
                      />
                      <Scatter
                        dataKey="anomaly_kw"
                        name="Detected Anomaly"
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
                <Cpu size={13} /> Model Evaluation &amp; Features
              </button>
              <button
                type="button"
                className={'ss-tab-pill' + (activeTab === 'anomalies' ? ' is-active' : '')}
                onClick={() => setActiveTab('anomalies')}
              >
                <ShieldAlert size={13} /> Hybrid Anomalies ({anomalies.length})
              </button>
              <button
                type="button"
                className={'ss-tab-pill' + (activeTab === 'tariffs' ? ' is-active' : '')}
                onClick={() => setActiveTab('tariffs')}
              >
                <Sliders size={13} /> ToU Tariffs &amp; Peak Shaving
              </button>
            </div>

            {/* TAB 1: Model Evaluation & Feature Engineering */}
            {activeTab === 'models' && (
              <div className="ss-sg-panel-stack">
                <div className="ss-sg-subcard">
                  <div className="ss-sg-subhead">
                    <h3>Model Registry &amp; Multi-Horizon Evaluation</h3>
                    <small>Comparing Gradient Boosted (XGBoost), Neural MLP Sequence, and Ridge Linear Baseline</small>
                  </div>
                  {(!forecastData?.models || forecastData.models.length === 0) ? (
                    <p className="ss-sg-muted">No trained models yet. Simulate 14 days of telemetry and click &ldquo;Train &amp; Forecast&rdquo;.</p>
                  ) : (
                    <div className="ss-table-scroll">
                      <table className="ss-sg-table">
                        <thead>
                          <tr>
                            <th>MODEL / ALGORITHM</th>
                            <th>MAPE (%)</th>
                            <th>RMSE (kW)</th>
                            <th>R²</th>
                            <th>1h MAPE</th>
                            <th>24h MAPE</th>
                            <th>SAMPLES</th>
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
                              <td>{m.r2_score?.toFixed(3) ?? '—'}</td>
                              <td>{m.horizon_1h_mape?.toFixed(2) ?? '—'}%</td>
                              <td>{m.horizon_24h_mape?.toFixed(2) ?? '—'}%</td>
                              <td>{m.training_samples}</td>
                              <td>
                                {m.is_production ? (
                                  <span className="ss-sg-badge-prod"><CheckCircle2 size={12} /> Production</span>
                                ) : canManage ? (
                                  <button type="button" className="ss-sg-link-btn" onClick={() => handlePromoteModel(m.id)}>
                                    Promote
                                  </button>
                                ) : (
                                  <span className="ss-sg-muted">Candidate</span>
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
                    <h3>Feature Engineering Pipeline</h3>
                    <small>
                      {featureSummary
                        ? `${featureSummary.total_raw_points} raw → ${featureSummary.hourly_points} UTC hourly points (${featureSummary.interpolated_points} linearly interpolated)`
                        : 'Cyclical sin/cos encodings, lags (t-1h, t-24h, t-168h), rolling stats, and cooling degree proxy'}
                    </small>
                  </div>
                  {featureSummary?.samples?.length ? (
                    <div className="ss-table-scroll">
                      <table className="ss-sg-table">
                        <thead>
                          <tr>
                            <th>HOUR (UTC)</th>
                            <th>LOAD (kW)</th>
                            <th>sin/cos (h)</th>
                            <th>lag_1h</th>
                            <th>lag_24h</th>
                            <th>lag_168h</th>
                            <th>roll_24h</th>
                            <th>TEMP / CDD</th>
                          </tr>
                        </thead>
                        <tbody>
                          {featureSummary.samples.slice(-6).map((row) => (
                            <tr key={row.timestamp}>
                              <td><code>{row.timestamp}</code></td>
                              <td><strong>{row.active_power_kw}</strong></td>
                              <td>{row.hour_sin} / {row.hour_cos}</td>
                              <td>{row.lag_1h}</td>
                              <td>{row.lag_24h}</td>
                              <td>{row.lag_168h}</td>
                              <td>{row.roll_mean_24h}</td>
                              <td>{row.ambient_temp_c}°C / {row.cooling_degree_c}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="ss-sg-muted">Ingest telemetry to inspect engineered features.</p>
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
                      <h3>Hybrid Anomaly Triage Workflow</h3>
                      <small>Combines forecast residuals (|y - ŷ| &gt; 3σ) with multivariate Isolation Forest scoring.</small>
                    </div>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      {['all', 'open', 'acknowledged', 'resolved'].map((st) => (
                        <button
                          key={st}
                          type="button"
                          className={'ss-tab-pill' + (anomalyFilter === st ? ' is-active' : '')}
                          onClick={() => setAnomalyFilter(st)}
                        >
                          {st.toUpperCase()}
                        </button>
                      ))}
                      {canManage && (
                        <button type="button" className="ss-btn-subtle" onClick={handleScanAnomalies} disabled={Boolean(busy)}>
                          <RefreshCw size={13} /> Rescan
                        </button>
                      )}
                      <button type="button" className="ss-btn-subtle" onClick={handleRunBenchmark} disabled={Boolean(busy)}>
                        <Activity size={13} /> Run F1 Benchmark
                      </button>
                    </div>
                  </div>

                  {benchmark && (
                    <div className="ss-sg-benchmark-bar">
                      <div><small>SYNTHETIC ANOMALY BENCHMARK ({benchmark.test_window_hours}h test split)</small></div>
                      <div className="ss-sg-bench-metrics">
                        <span>Precision: <strong>{(benchmark.precision * 100).toFixed(1)}%</strong></span>
                        <span>Recall: <strong>{(benchmark.recall * 100).toFixed(1)}%</strong></span>
                        <span>F1-Score: <strong>{(benchmark.f1_score * 100).toFixed(1)}%</strong></span>
                        <span>Avg Latency: <strong>{benchmark.avg_detection_latency_minutes} min</strong></span>
                        <span>TP/FP/FN: <strong>{benchmark.true_positives}/{benchmark.false_positives}/{benchmark.false_negatives}</strong></span>
                      </div>
                    </div>
                  )}

                  {visibleAnomalies.length === 0 ? (
                    <p className="ss-sg-muted">No anomaly alerts matching &ldquo;{anomalyFilter}&rdquo;.</p>
                  ) : (
                    <div className="ss-table-scroll">
                      <table className="ss-sg-table">
                        <thead>
                          <tr>
                            <th>DETECTED AT</th>
                            <th>TYPE</th>
                            <th>SEVERITY</th>
                            <th>ACTUAL vs EXPECTED</th>
                            <th>SCORE</th>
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
                                <td><code>{a.anomaly_type}</code><small>{a.detection_method}</small></td>
                                <td>
                                  <span style={{
                                    padding: '2px 8px',
                                    borderRadius: '10px',
                                    fontSize: '11px',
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
                                  <small>Expected {a.expected_kw.toFixed(1)} kW (Δ {a.residual_kw >= 0 ? '+' : ''}{a.residual_kw.toFixed(1)})</small>
                                </td>
                                <td>{(a.anomaly_score * 100).toFixed(0)}%</td>
                                <td>
                                  <strong>{a.status}</strong>
                                  {a.resolution_note && <small>{a.resolution_note}</small>}
                                </td>
                                <td>
                                  {canManage && a.status !== 'resolved' ? (
                                    <div style={{ display: 'flex', gap: '6px' }}>
                                      {a.status === 'open' && (
                                        <button
                                          type="button"
                                          className="ss-sg-link-btn"
                                          onClick={() => handleResolveAnomaly(a.id, 'acknowledged', 'Investigating field alert')}
                                        >
                                          Ack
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
                                        Resolve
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
                      <h3>Time-of-Use (ToU) Tariff Slabs &amp; Cost Breakdown</h3>
                      <small>
                        Projected Daily Bill: <strong>₹{(tariffProj?.projected_daily_cost_inr || 0).toLocaleString('en-IN')}</strong> ·
                        Monthly Est: <strong>₹{(tariffProj?.projected_monthly_cost_inr || 0).toLocaleString('en-IN')}</strong>
                      </small>
                    </div>
                    {canManage && (
                      <button type="button" className="ss-btn-subtle" onClick={() => setSlabModal(true)}>
                        <Plus size={13} /> Add Slab
                      </button>
                    )}
                  </div>

                  {tariffProj?.slab_breakdown?.length ? (
                    <div className="ss-table-scroll">
                      <table className="ss-sg-table">
                        <thead>
                          <tr>
                            <th>SLAB</th>
                            <th>HOURS</th>
                            <th>RATE (₹/kWh)</th>
                            <th>24h ACTUAL</th>
                            <th>24h FORECAST</th>
                            <th>PROJECTED COST</th>
                          </tr>
                        </thead>
                        <tbody>
                          {tariffProj.slab_breakdown.map((s) => (
                            <tr key={s.slab_name}>
                              <td>
                                <strong>{s.slab_name}</strong>
                                {s.is_peak && <small style={{ color: '#b54724' }}>Peak Tariff Window</small>}
                              </td>
                              <td>{s.hours_range}</td>
                              <td>₹{s.rate_per_kwh.toFixed(2)}</td>
                              <td>{s.actual_kwh.toFixed(1)} kWh (₹{s.actual_cost.toLocaleString('en-IN')})</td>
                              <td>{s.forecast_kwh.toFixed(1)} kWh</td>
                              <td><strong>₹{s.forecast_cost.toLocaleString('en-IN')}</strong></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="ss-sg-muted">No slab breakdown available yet.</p>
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
                      <h3>Peak-Shaving &amp; Load-Shifting Recommendations</h3>
                      <small>Actionable windows to reduce peak demand penalties</small>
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
          <div className="ss-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ss-modal-head">
              <h3>Register Smart Meter</h3>
              <button type="button" className="ss-modal-close" onClick={() => setMeterModal(false)}>✕</button>
            </div>
            <form onSubmit={handleCreateMeter} className="ss-form-grid">
              <label className="ss-form-field">
                <span>METER CODE</span>
                <input
                  required
                  placeholder="MTR-MAIN-01"
                  value={meterDraft.meter_code}
                  onChange={(e) => setMeterDraft({ ...meterDraft, meter_code: e.target.value })}
                />
              </label>
              <label className="ss-form-field">
                <span>ZONE NAME</span>
                <input
                  required
                  placeholder="Engineering Labs"
                  value={meterDraft.zone_name}
                  onChange={(e) => setMeterDraft({ ...meterDraft, zone_name: e.target.value })}
                />
              </label>
              <label className="ss-form-field">
                <span>METER TYPE</span>
                <select
                  value={meterDraft.meter_type}
                  onChange={(e) => setMeterDraft({ ...meterDraft, meter_type: e.target.value })}
                >
                  {METER_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </label>
              <label className="ss-form-field">
                <span>RATED CAPACITY (kW)</span>
                <input
                  type="number"
                  min="1"
                  step="0.5"
                  required
                  value={meterDraft.rated_capacity_kw}
                  onChange={(e) => setMeterDraft({ ...meterDraft, rated_capacity_kw: e.target.value })}
                />
              </label>
              <label className="ss-form-field">
                <span>LOCATION TAG</span>
                <input
                  placeholder="Innovation Block · Feeder A"
                  value={meterDraft.location_tag}
                  onChange={(e) => setMeterDraft({ ...meterDraft, location_tag: e.target.value })}
                />
              </label>
              <label className="ss-form-field">
                <span>LINKED FACILITY ZONE (OPTIONAL)</span>
                <select
                  value={meterDraft.room_id}
                  onChange={(e) => setMeterDraft({ ...meterDraft, room_id: e.target.value })}
                >
                  <option value="">Portfolio / Independent Meter</option>
                  {rooms.map((r) => <option key={r.id} value={r.id}>{r.name} · {r.block}</option>)}
                </select>
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' }}>
                <button type="button" className="ss-btn-subtle" onClick={() => setMeterModal(false)}>Cancel</button>
                <button type="submit" className="ss-button ss-button-primary" disabled={busy === 'create-meter'}>
                  Save Smart Meter
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Resolve Anomaly Modal */}
      {resolveTarget && (
        <div className="ss-modal-backdrop" onClick={() => setResolveTarget(null)}>
          <div className="ss-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ss-modal-head">
              <h3>Resolve Anomaly Alert</h3>
              <button type="button" className="ss-modal-close" onClick={() => setResolveTarget(null)}>✕</button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleResolveAnomaly(resolveTarget.id, 'resolved', resolutionNote);
              }}
              className="ss-form-grid"
            >
              <p style={{ fontSize: '13px', color: '#566055', margin: '0 0 8px' }}>
                Alert: <strong>{resolveTarget.anomaly_type}</strong> ({resolveTarget.severity}) · Actual {resolveTarget.actual_kw} kW vs Expected {resolveTarget.expected_kw} kW.
              </p>
              <label className="ss-form-field">
                <span>RESOLUTION NOTE</span>
                <textarea
                  rows={3}
                  required
                  placeholder="e.g., Reset HVAC VFD drive and verified nighttime timer schedule."
                  value={resolutionNote}
                  onChange={(e) => setResolutionNote(e.target.value)}
                />
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' }}>
                <button type="button" className="ss-btn-subtle" onClick={() => setResolveTarget(null)}>Cancel</button>
                <button type="submit" className="ss-button ss-button-primary" disabled={busy === 'resolve'}>
                  Mark Resolved
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add ToU Tariff Slab Modal */}
      {slabModal && (
        <div className="ss-modal-backdrop" onClick={() => setSlabModal(false)}>
          <div className="ss-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ss-modal-head">
              <h3>Add Time-of-Use Tariff Slab</h3>
              <button type="button" className="ss-modal-close" onClick={() => setSlabModal(false)}>✕</button>
            </div>
            <form onSubmit={handleCreateSlab} className="ss-form-grid">
              <label className="ss-form-field">
                <span>SLAB NAME</span>
                <input
                  required
                  placeholder="Peak Evening"
                  value={slabDraft.slab_name}
                  onChange={(e) => setSlabDraft({ ...slabDraft, slab_name: e.target.value })}
                />
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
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
                <span>RATE (₹/kWh)</span>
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
                Mark as Peak Tariff Surge window
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' }}>
                <button type="button" className="ss-btn-subtle" onClick={() => setSlabModal(false)}>Cancel</button>
                <button type="submit" className="ss-button ss-button-primary" disabled={busy === 'slab'}>
                  Save Tariff Slab
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
