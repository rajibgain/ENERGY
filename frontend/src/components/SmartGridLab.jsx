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
  Check,
  CheckCircle2,
  Cpu,
  Download,
  Edit3,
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
  deleteSmartMeter,
  deleteTariffSlab,
  downloadAuditCsvReport,
  downloadAuditPdfReport,
  errorMessage,
  fetchAnomalies,
  fetchFeatureMatrix,
  fetchMeterForecasts,
  fetchSmartMeters,
  fetchTariffProjection,
  fetchTariffSlabs,
  generateMeterForecast,
  ingestTelemetry,
  promoteMlModel,
  resolveAnomaly,
  runAnomalyBenchmark,
  scanMeterAnomalies,
  simulateMeterTelemetry,
  trainStlfModels,
  updateSmartMeter,
  uploadTelemetryCSV,
} from '../services/api';
import {
  buildDemoSmartGridState,
  computeDemoTariffProjection,
  DEMO_SMART_METERS,
  DEMO_TARIFF_SLABS,
} from '../data/demoWorkspace';
import { serializeCsv } from '../utils/csv';
import { slabCoversHour } from '../utils/energyModel';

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

function SmartGridTooltip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0]?.payload || {};
  return (
    <div className="ss-sg-tooltip" role="tooltip">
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

export default function SmartGridLab({ rooms = [], organization, isDemo, canManage, demoResetKey = 0 }) {
  const [meters, setMeters] = useState([]);
  const [selectedMeterId, setSelectedMeterId] = useState(null);
  const [horizonHours, setHorizonHours] = useState(24);
  const [displayedHorizonHours, setDisplayedHorizonHours] = useState(24);
  const [activeTab, setActiveTab] = useState('models'); // models | anomalies | tariffs
  const [anomalyFilter, setAnomalyFilter] = useState('all');
  const [anomalyProfile, setAnomalyProfile] = useState('mixed');

  const [forecastData, setForecastData] = useState(null);
  const [anomalies, setAnomalies] = useState([]);
  const [featureSummary, setFeatureSummary] = useState(null);
  const [benchmark, setBenchmark] = useState(null);
  const [tariffProj, setTariffProj] = useState(null);
  const [liveSlabs, setLiveSlabs] = useState([]);
  const [demoSlabs, setDemoSlabs] = useState(DEMO_TARIFF_SLABS);

  const [busy, setBusy] = useState('');
  const [notice, setNoticeState] = useState(null);
  const setNotice = useCallback((text, isError = false) => {
    setNoticeState(text ? { text, isError } : null);
  }, []);
  const [meterModal, setMeterModal] = useState(false);
  const [editingMeter, setEditingMeter] = useState(null);
  const [meterModalError, setMeterModalError] = useState('');
  const [confirmDeleteMeterId, setConfirmDeleteMeterId] = useState(null);
  const [slabModal, setSlabModal] = useState(false);
  const [slabModalError, setSlabModalError] = useState('');
  const [resolveTarget, setResolveTarget] = useState(null);
  const [resolveModalError, setResolveModalError] = useState('');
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
  const horizonReqRef = useRef(0);
  const meterReqRef = useRef(0);
  const demoSeqRef = useRef(90000);
  const nextDemoSeq = () => {
    demoSeqRef.current += 1;
    return demoSeqRef.current;
  };

  const selectedMeter = useMemo(
    () => meters.find((m) => m.id === selectedMeterId) || meters[0] || null,
    [meters, selectedMeterId],
  );

  const loadDemoMeterState = useCallback((meterObj, nextHorizon = horizonHours, options = {}) => {
    const profile = options.anomalyProfile ?? anomalyProfile;
    const slabs = options.slabs ?? demoSlabs;
    const state = buildDemoSmartGridState(meterObj || DEMO_SMART_METERS[0], nextHorizon, {
      anomalyProfile: profile,
      slabs,
    });
    setForecastData(state.forecastResponse);
    setDisplayedHorizonHours(nextHorizon);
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
  }, [horizonHours, anomalyProfile, demoSlabs]);

  const loadMeterDetails = useCallback(async (meterId, horizon = horizonHours) => {
    if (!meterId || isDemo) return;
    const reqId = ++meterReqRef.current;
    try {
      const [fcRes, anomRes, featRes, tariffRes, slabList] = await Promise.all([
        fetchMeterForecasts(meterId, horizon),
        fetchAnomalies(meterId, 'all'),
        fetchFeatureMatrix(meterId, 8),
        fetchTariffProjection(meterId),
        fetchTariffSlabs().catch(() => []),
      ]);
      if (reqId !== meterReqRef.current) return;
      setForecastData(fcRes);
      setDisplayedHorizonHours(horizon);
      setAnomalies(anomRes);
      setFeatureSummary(featRes);
      setTariffProj(tariffRes);
      setLiveSlabs(slabList || []);
    } catch (err) {
      if (reqId === meterReqRef.current) {
        setNotice(errorMessage(err, 'Could not load smart meter analytics.'), true);
      }
    }
  }, [horizonHours, isDemo, setNotice]);

  const refreshMeters = useCallback(async (resetDemo = false) => {
    if (isDemo) {
      const initialMeters = DEMO_SMART_METERS.map((m) => ({ ...m }));
      setMeters(initialMeters);
      const target = resetDemo
        ? initialMeters[0]
        : (initialMeters.find((m) => m.id === selectedMeterId) || initialMeters[0]);
      setSelectedMeterId(target.id);
      if (resetDemo) {
        setDemoSlabs(DEMO_TARIFF_SLABS);
        setAnomalyProfile('mixed');
        setHorizonHours(24);
        setDisplayedHorizonHours(24);
        loadDemoMeterState(target, 24, { anomalyProfile: 'mixed', slabs: DEMO_TARIFF_SLABS });
      } else {
        loadDemoMeterState(target, horizonHours);
      }
      return;
    }
    try {
      const [list, slabList] = await Promise.all([
        fetchSmartMeters(),
        fetchTariffSlabs().catch(() => []),
      ]);
      setMeters(list);
      setLiveSlabs(slabList || []);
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
      setNotice(errorMessage(err, 'Unable to fetch smart meters.'), true);
    }
  }, [horizonHours, isDemo, loadDemoMeterState, loadMeterDetails, selectedMeterId, setNotice]);

  useEffect(() => {
    void refreshMeters(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDemo, demoResetKey]);

  useEffect(() => {
    if (!meterModal && !resolveTarget && !slabModal) return undefined;
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || busy) return;
      if (meterModal) {
        setMeterModal(false);
        setEditingMeter(null);
        setMeterModalError('');
      }
      if (resolveTarget) {
        setResolveTarget(null);
        setResolveModalError('');
      }
      if (slabModal) {
        setSlabModal(false);
        setSlabModalError('');
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [meterModal, resolveTarget, slabModal, busy]);

  const handleSelectMeter = async (nextId) => {
    const numId = Number(nextId);
    setSelectedMeterId(numId);
    setConfirmDeleteMeterId(null);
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
    const reqId = ++horizonReqRef.current;
    setBusy('horizon');
    try {
      const fc = canManage
        ? await generateMeterForecast(selectedMeter.id, nextH)
        : await fetchMeterForecasts(selectedMeter.id, nextH);
      if (reqId !== horizonReqRef.current) return;
      setForecastData(fc);
      setDisplayedHorizonHours(nextH);
      const tp = await fetchTariffProjection(selectedMeter.id);
      if (reqId !== horizonReqRef.current) return;
      setTariffProj(tp);
    } catch (err) {
      if (reqId === horizonReqRef.current) {
        setHorizonHours(displayedHorizonHours);
        setNotice(errorMessage(err, 'Train models or simulate telemetry before generating forecasts.'), true);
      }
    } finally {
      if (reqId === horizonReqRef.current) {
        setBusy('');
      }
    }
  };

  const openAddMeterModal = () => {
    setEditingMeter(null);
    setMeterDraft({
      meter_code: '',
      zone_name: '',
      meter_type: 'main_incomer',
      rated_capacity_kw: 60,
      location_tag: '',
      room_id: '',
    });
    setMeterModalError('');
    setMeterModal(true);
  };

  const openEditMeterModal = () => {
    if (!selectedMeter) return;
    setEditingMeter(selectedMeter);
    setMeterDraft({
      meter_code: selectedMeter.meter_code || '',
      zone_name: selectedMeter.zone_name || '',
      meter_type: selectedMeter.meter_type || 'main_incomer',
      rated_capacity_kw: selectedMeter.rated_capacity_kw ?? 60,
      location_tag: selectedMeter.location_tag || '',
      room_id: selectedMeter.room_id != null ? String(selectedMeter.room_id) : '',
    });
    setMeterModalError('');
    setMeterModal(true);
  };

  const closeMeterModal = () => {
    if (busy === 'save-meter') return;
    setMeterModal(false);
    setEditingMeter(null);
    setMeterModalError('');
  };

  const handleSaveMeter = async (e) => {
    e.preventDefault();
    const code = meterDraft.meter_code.trim();
    const zone = meterDraft.zone_name.trim();
    const cap = Number(meterDraft.rated_capacity_kw);
    if (!editingMeter && code.length < 2) {
      setMeterModalError('Meter code must be at least 2 characters.');
      return;
    }
    if (zone.length < 2) {
      setMeterModalError('Area / room name must be at least 2 characters.');
      return;
    }
    if (!Number.isFinite(cap) || cap <= 0) {
      setMeterModalError('Max capacity must be greater than 0 kW.');
      return;
    }
    setMeterModalError('');

    if (isDemo) {
      if (editingMeter) {
        const updated = {
          ...editingMeter,
          zone_name: zone,
          meter_type: meterDraft.meter_type,
          rated_capacity_kw: cap,
          location_tag: meterDraft.location_tag.trim(),
          room_id: meterDraft.room_id ? Number(meterDraft.room_id) : null,
        };
        setMeters((prev) => prev.map((m) => (m.id === editingMeter.id ? updated : m)));
        loadDemoMeterState(updated, horizonHours);
        setNotice(`Demo meter ${updated.meter_code} updated.`);
      } else {
        const created = {
          ...meterDraft,
          meter_code: code,
          zone_name: zone,
          location_tag: meterDraft.location_tag.trim(),
          id: nextDemoSeq(),
          organization_id: 9001,
          rated_capacity_kw: cap,
          room_id: meterDraft.room_id ? Number(meterDraft.room_id) : null,
          is_active: true,
          created_at: new Date().toISOString(),
        };
        setMeters((prev) => [...prev, created]);
        setSelectedMeterId(created.id);
        loadDemoMeterState(created, horizonHours);
        setNotice(`Demo smart meter ${created.meter_code} added.`);
      }
      setEditingMeter(null);
      setMeterModal(false);
      return;
    }

    setBusy('save-meter');
    try {
      if (editingMeter) {
        const updated = await updateSmartMeter(editingMeter.id, {
          zone_name: zone,
          meter_type: meterDraft.meter_type,
          rated_capacity_kw: cap,
          location_tag: meterDraft.location_tag.trim(),
          room_id: meterDraft.room_id ? Number(meterDraft.room_id) : null,
        });
        setMeters((prev) => prev.map((m) => (m.id === editingMeter.id ? updated : m)));
        setMeterModal(false);
        setEditingMeter(null);
        setNotice(`Updated smart meter ${updated.meter_code}.`);
        await loadMeterDetails(updated.id, horizonHours);
      } else {
        const created = await createSmartMeter({
          meter_code: code,
          zone_name: zone,
          meter_type: meterDraft.meter_type,
          rated_capacity_kw: cap,
          location_tag: meterDraft.location_tag.trim(),
          room_id: meterDraft.room_id ? Number(meterDraft.room_id) : null,
        });
        setMeterModal(false);
        setMeterDraft({ meter_code: '', zone_name: '', meter_type: 'main_incomer', rated_capacity_kw: 60, location_tag: '', room_id: '' });
        setMeters((prev) => [...prev, created]);
        setSelectedMeterId(created.id);
        setNotice(`Registered smart meter ${created.meter_code}. Simulate telemetry or upload CSV next.`);
        await loadMeterDetails(created.id, horizonHours);
      }
    } catch (err) {
      setMeterModalError(errorMessage(err, 'Failed to save smart meter.'));
    } finally {
      setBusy('');
    }
  };

  const handleDeleteMeter = async () => {
    if (!selectedMeter) return;
    setConfirmDeleteMeterId(null);
    const removedCode = selectedMeter.meter_code;
    const remaining = meters.filter((m) => m.id !== selectedMeter.id);

    if (isDemo) {
      setMeters(remaining);
      const next = remaining[0] || null;
      setSelectedMeterId(next?.id || null);
      if (next) loadDemoMeterState(next, horizonHours);
      else {
        setForecastData(null);
        setAnomalies([]);
        setFeatureSummary(null);
        setTariffProj(null);
      }
      setNotice(`Removed demo meter ${removedCode}.`);
      return;
    }

    setBusy('delete-meter');
    try {
      await deleteSmartMeter(selectedMeter.id);
      setMeters(remaining);
      const nextId = remaining[0]?.id || null;
      setSelectedMeterId(nextId);
      if (nextId) {
        await loadMeterDetails(nextId, horizonHours);
      } else {
        setForecastData(null);
        setAnomalies([]);
        setFeatureSummary(null);
        setTariffProj(null);
      }
      setNotice(`Deleted smart meter ${removedCode}.`);
    } catch (err) {
      setNotice(errorMessage(err, 'Failed to delete smart meter.'), true);
    } finally {
      setBusy('');
    }
  };

  const handleSimulate = async () => {
    if (!selectedMeter) return;
    if (isDemo) {
      loadDemoMeterState(selectedMeter, horizonHours, { anomalyProfile });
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
      setNotice(errorMessage(err, 'Telemetry simulation failed.'), true);
    } finally {
      setBusy('');
    }
  };

  const handleTrainModels = async () => {
    if (!selectedMeter) return;
    if (isDemo) {
      loadDemoMeterState(selectedMeter, horizonHours, { anomalyProfile });
      setNotice(`Trained & compared XGBoost, MLPSequence, and RidgeRegression for ${selectedMeter.meter_code}.`);
      return;
    }
    setBusy('train');
    try {
      const res = await trainStlfModels(selectedMeter.id, horizonHours);
      setForecastData(res);
      setDisplayedHorizonHours(horizonHours);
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
      setNotice(errorMessage(err, 'Training requires at least 24 hourly telemetry points.'), true);
    } finally {
      setBusy('');
    }
  };

  const handleCsvUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedMeter) return;
    if (isDemo) {
      setNotice('Telemetry CSV import runs against the live FastAPI service. Sign in to upload real meter telemetry.');
      return;
    }
    setBusy('csv');
    try {
      const res = await uploadTelemetryCSV(selectedMeter.id, file);
      setNotice(res.message);
      await loadMeterDetails(selectedMeter.id, horizonHours);
    } catch (err) {
      setNotice(errorMessage(err, 'Failed to import telemetry CSV.'), true);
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
      setNotice('Switched active prediction model in demo session.');
      return;
    }
    setBusy('promote');
    try {
      await promoteMlModel(modelId);
      const [fc, tp] = await Promise.all([
        generateMeterForecast(selectedMeter.id, horizonHours),
        fetchTariffProjection(selectedMeter.id),
      ]);
      setForecastData(fc);
      setTariffProj(tp);
      setNotice('Promoted selected model to production and regenerated forecasts.');
    } catch (err) {
      setNotice(errorMessage(err, 'Failed to promote model.'), true);
    } finally {
      setBusy('');
    }
  };

  const handleScanAnomalies = async () => {
    if (!selectedMeter) return;
    if (isDemo) {
      const freshState = buildDemoSmartGridState(selectedMeter, horizonHours, { anomalyProfile, slabs: demoSlabs });
      setAnomalies((prev) => {
        const existingKeys = new Set(prev.map((a) => `${a.anomaly_type}:${a.detected_at}`));
        const additions = freshState.anomalies.filter((a) => !existingKeys.has(`${a.anomaly_type}:${a.detected_at}`));
        return [...additions, ...prev];
      });
      setNotice('Hybrid Isolation Forest + 3-sigma scan refreshed.');
      return;
    }
    setBusy('scan');
    try {
      const updated = await scanMeterAnomalies(selectedMeter.id);
      setAnomalies(updated);
      setNotice(`Hybrid anomaly scan completed (${updated.length} alerts).`);
    } catch (err) {
      setNotice(errorMessage(err, 'Anomaly scan failed.'), true);
    } finally {
      setBusy('');
    }
  };

  const handleResolveAnomaly = async (alertId, nextStatus, note = '') => {
    const cleanNote = note.trim();
    if (nextStatus === 'resolved' && cleanNote.length < 3) {
      setResolveModalError('Enter a short description of what was fixed (at least 3 characters).');
      return;
    }
    setResolveModalError('');
    if (isDemo) {
      setAnomalies((prev) => prev.map((a) => (
        a.id === alertId ? { ...a, status: nextStatus, resolution_note: cleanNote || a.resolution_note } : a
      )));
      setResolveTarget(null);
      setResolutionNote('');
      setNotice(`Demo alert marked as ${nextStatus === 'acknowledged' ? 'seen' : nextStatus}.`);
      return;
    }
    setBusy('resolve');
    try {
      const updated = await resolveAnomaly(alertId, { status: nextStatus, resolution_note: cleanNote });
      setAnomalies((prev) => prev.map((a) => (a.id === alertId ? updated : a)));
      setResolveTarget(null);
      setResolutionNote('');
      setNotice(`Alert marked as ${nextStatus === 'acknowledged' ? 'seen' : nextStatus}.`);
    } catch (err) {
      const msg = errorMessage(err, 'Could not update anomaly status.');
      if (resolveTarget) setResolveModalError(msg);
      else setNotice(msg, true);
    } finally {
      setBusy('');
    }
  };

  const handleRunBenchmark = async () => {
    if (!selectedMeter) return;
    if (isDemo) {
      const state = buildDemoSmartGridState(selectedMeter, horizonHours, { anomalyProfile, slabs: demoSlabs });
      setBenchmark(state.benchmark);
      setNotice(`Alert accuracy benchmark executed (F1-Score ${(state.benchmark.f1_score * 100).toFixed(1)}%).`);
      return;
    }
    setBusy('benchmark');
    try {
      const res = await runAnomalyBenchmark(selectedMeter.id);
      setBenchmark(res);
      setNotice(`Benchmark complete: F1-Score ${(res.f1_score * 100).toFixed(1)}%.`);
    } catch (err) {
      setNotice(errorMessage(err, 'Benchmark failed.'), true);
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
        id: nextDemoSeq(),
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
          id: nextDemoSeq(),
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
      setNotice(errorMessage(err, 'Live packet ingestion failed.'), true);
    } finally {
      setBusy('');
    }
  };

  const applyDemoSlabsUpdate = (nextSlabs) => {
    setDemoSlabs(nextSlabs);
    if (!selectedMeter || !forecastData) return;
    const fallbackRate = nextSlabs[0]?.rate_per_kwh ?? 8.5;
    let totalCost = 0;
    const updatedForecast = (forecastData.forecast_series || []).map((point) => {
      const h = new Date(point.target_timestamp).getHours();
      const matched = nextSlabs.find((s) => slabCoversHour(s, h));
      const rate = Number(matched?.rate_per_kwh ?? fallbackRate);
      const cost = Number((Number(point.predicted_kw || 0) * rate).toFixed(2));
      totalCost += cost;
      return { ...point, tariff_rate: rate, projected_cost: cost };
    });
    setForecastData((prev) => prev ? {
      ...prev,
      forecast_series: updatedForecast,
      total_projected_cost: Number(totalCost.toFixed(0)),
    } : prev);
    setTariffProj(computeDemoTariffProjection(
      selectedMeter,
      forecastData.actual_series || [],
      updatedForecast,
      nextSlabs,
    ));
  };

  const handleCreateSlab = async (e) => {
    e.preventDefault();
    const slabName = slabDraft.slab_name.trim();
    const startHour = Number(slabDraft.start_hour);
    const endHour = Number(slabDraft.end_hour);
    const ratePerKwh = Number(slabDraft.rate_per_kwh);
    if (slabName.length < 2) {
      setSlabModalError('Time window name must be at least 2 characters.');
      return;
    }
    if (!Number.isFinite(ratePerKwh) || ratePerKwh < 0) {
      setSlabModalError('Enter a valid electricity rate (0 or higher).');
      return;
    }
    setSlabModalError('');

    if (isDemo) {
      const created = {
        id: nextDemoSeq(),
        organization_id: 9001,
        slab_name: slabName,
        start_hour: startHour,
        end_hour: endHour,
        rate_per_kwh: ratePerKwh,
        is_peak: Boolean(slabDraft.is_peak),
      };
      applyDemoSlabsUpdate([...demoSlabs, created]);
      setSlabModal(false);
      setSlabDraft({ slab_name: '', start_hour: 17, end_hour: 21, rate_per_kwh: 11.5, is_peak: true });
      setNotice(`Added "${created.slab_name}" rate slab in demo session.`);
      return;
    }
    setBusy('slab');
    try {
      await createTariffSlab({
        slab_name: slabName,
        start_hour: startHour,
        end_hour: endHour,
        rate_per_kwh: ratePerKwh,
        is_peak: Boolean(slabDraft.is_peak),
      });
      setSlabModal(false);
      setSlabModalError('');
      setSlabDraft({ slab_name: '', start_hour: 17, end_hour: 21, rate_per_kwh: 11.5, is_peak: true });
      const updatedSlabs = await fetchTariffSlabs().catch(() => []);
      setLiveSlabs(updatedSlabs);
      if (selectedMeter) {
        setTariffProj(await fetchTariffProjection(selectedMeter.id));
      }
      setNotice('Added Time-of-Use tariff slab.');
    } catch (err) {
      setSlabModalError(errorMessage(err, 'Could not add tariff slab.'));
    } finally {
      setBusy('');
    }
  };

  const handleDeleteSlab = async (slabId) => {
    if (isDemo) {
      const nextSlabs = demoSlabs.filter((s) => s.id !== slabId);
      applyDemoSlabsUpdate(nextSlabs);
      setNotice('Removed demo tariff slab.');
      return;
    }
    try {
      await deleteTariffSlab(slabId);
      const updatedSlabs = await fetchTariffSlabs().catch(() => []);
      setLiveSlabs(updatedSlabs);
      if (selectedMeter) {
        setTariffProj(await fetchTariffProjection(selectedMeter.id));
      }
      setNotice('Removed Time-of-Use tariff slab.');
    } catch (err) {
      setNotice(errorMessage(err, 'Could not delete slab.'), true);
    }
  };

  const handleDownloadPdf = async () => {
    if (isDemo) {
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
      setNotice(errorMessage(err, 'Failed to download PDF report.'), true);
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
      setNotice(errorMessage(err, 'Failed to export audit CSV.'), true);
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
        <span>SMART METERS &amp; ALERTS</span>
        <span>FORECASTING &amp; TELEMETRY</span>
      </div>

      <div className="ss-card ss-smart-grid-card">
        <div className="ss-card-heading ss-sg-main-head">
          <div>
            <div className="ss-kicker"><span className="ss-kicker-dot" /> POWER FORECAST &amp; PROBLEM ALERTS</div>
            <h2>Smart Meter Forecast &amp; Unusual Usage Alerts</h2>
            <p>
              Predict how much power you will need for the next 1 to 7 days, get alerts for sudden spikes or overnight waste,
              and see cheaper times of day to run heavy appliances.
            </p>
          </div>
          <div className="ss-sg-head-actions">
            <button type="button" className="ss-btn-subtle" onClick={handleDownloadPdf} disabled={Boolean(busy)}>
              <FileText size={14} /> Report PDF
            </button>
            <button type="button" className="ss-btn-subtle" onClick={handleDownloadCsv} disabled={Boolean(busy)}>
              <Download size={14} /> Report CSV
            </button>
            {canManage && (
              <button type="button" className="ss-button ss-button-primary" onClick={openAddMeterModal}>
                <Plus size={14} /> Add Meter
              </button>
            )}
          </div>
        </div>

        {notice && (
          <div className={'ss-sg-notice' + (notice.isError ? ' is-error' : '')} role={notice.isError ? 'alert' : 'status'}>
            <span>{notice.text}</span>
            <button type="button" onClick={() => setNotice('')} aria-label="Dismiss notice"><X size={14} /></button>
          </div>
        )}

        <div className="ss-sg-steps" aria-label="Forecasting workflow progress">
          <div className={'ss-sg-step' + (selectedMeter ? ' is-done' : '')}>
            <span className="ss-sg-step-num">{selectedMeter ? <Check size={14} aria-hidden="true" /> : '1'}</span>
            <div>
              <strong>1. Add a Meter</strong>
              <small>{selectedMeter ? `${selectedMeter.meter_code} ready` : 'Add your main meter or room meter'}</small>
            </div>
          </div>
          <div className={'ss-sg-step' + ((forecastData?.actual_series?.length || 0) >= 24 ? ' is-done' : '')}>
            <span className="ss-sg-step-num">{(forecastData?.actual_series?.length || 0) >= 24 ? <Check size={14} aria-hidden="true" /> : '2'}</span>
            <div>
              <strong>2. Load Power Readings</strong>
              <small>{(featureSummary?.hourly_points || forecastData?.actual_series?.length) ? `${featureSummary?.hourly_points ?? forecastData?.actual_series?.length} hourly readings loaded` : 'Try 14-day sample or upload CSV'}</small>
            </div>
          </div>
          <div className={'ss-sg-step' + (prodModel ? ' is-done' : '')}>
            <span className="ss-sg-step-num">{prodModel ? <Check size={14} aria-hidden="true" /> : '3'}</span>
            <div>
              <strong>3. Predict &amp; Spot Issues</strong>
              <small>{prodModel ? `${prodModel.algorithm} active (Error ${prodModel.mape_score?.toFixed(1)}%)` : 'Predict power & flag unusual spikes'}</small>
            </div>
          </div>
        </div>

        <div className="ss-sg-toolbar">
          <div className="ss-sg-meter-select">
            <label htmlFor="ss-meter-picker">SELECTED METER</label>
            <div className="ss-sg-meter-picker-row">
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
                      {m.meter_code} · {m.zone_name} ({m.meter_type}, {m.rated_capacity_kw} kW)
                    </option>
                  ))
                )}
              </select>
              {canManage && selectedMeter && (
                <div className="ss-sg-meter-manage">
                  <button
                    type="button"
                    className="ss-btn-subtle"
                    onClick={openEditMeterModal}
                    disabled={Boolean(busy)}
                    aria-label={`Edit meter ${selectedMeter.meter_code}`}
                    title="Edit selected meter"
                  >
                    <Edit3 size={13} /> Edit
                  </button>
                  {confirmDeleteMeterId === selectedMeter.id ? (
                    <div className="ss-inline-confirm">
                      <button
                        type="button"
                        className="ss-inline-confirm-danger"
                        onClick={handleDeleteMeter}
                        disabled={Boolean(busy)}
                      >
                        Confirm delete
                      </button>
                      <button
                        type="button"
                        className="ss-inline-confirm-cancel"
                        onClick={() => setConfirmDeleteMeterId(null)}
                        disabled={Boolean(busy)}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="ss-btn-subtle is-danger"
                      onClick={() => setConfirmDeleteMeterId(selectedMeter.id)}
                      disabled={Boolean(busy)}
                      aria-label={`Delete meter ${selectedMeter.meter_code}`}
                      title="Delete selected meter"
                    >
                      <Trash2 size={13} /> Delete
                    </button>
                  )}
                </div>
              )}
            </div>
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
                  className="ss-hidden-input"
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
                  <BrainCircuit size={14} /> {busy === 'train' ? 'Predicting…' : 'Predict & Scan'}
                </button>
              </>
            )}
          </div>
        </div>

        {!selectedMeter ? (
          <div className="ss-sg-empty-stack">
            <div className="ss-chart-empty ss-chart-empty-spaced">
              <div className="ss-empty-mark"><Gauge size={22} /></div>
              <strong>No meters added yet</strong>
              <p className="ss-chart-empty-copy">
                Add a meter (Main Building, AC, Lighting, or Lab) and load a 14-day sample or upload a CSV to predict upcoming electricity use and spot problems.
              </p>
              {canManage && (
                <button type="button" className="ss-button ss-button-primary" onClick={openAddMeterModal}>
                  <Plus size={14} /> Add First Meter
                </button>
              )}
            </div>

            {canManage && (
              <div className="ss-sg-subcard">
                <div className="ss-sg-subhead">
                  <div>
                    <h3>Time-of-Day Tariff Slabs</h3>
                    <small>Configure peak and off-peak rate windows before connecting a meter.</small>
                  </div>
                  <button type="button" className="ss-btn-subtle" onClick={() => { setSlabModalError(''); setSlabModal(true); }}>
                    <Plus size={13} /> Add Time Rate
                  </button>
                </div>
                {(isDemo ? demoSlabs : liveSlabs).length ? (
                  <div className="ss-sg-chip-row">
                    {(isDemo ? demoSlabs : liveSlabs).map((slab) => (
                      <span key={slab.id} className="ss-sg-slab-chip">
                        {slab.slab_name} ({slab.start_hour}:00–{slab.end_hour}:59 · ₹{slab.rate_per_kwh})
                        <button type="button" onClick={() => handleDeleteSlab(slab.id)} aria-label={`Delete ${slab.slab_name}`}>
                          <Trash2 size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="ss-sg-muted">No custom time-of-day slabs configured yet.</p>
                )}
              </div>
            )}
          </div>
        ) : (
          <>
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
                <small>Next {displayedHorizonHours === 168 ? '7-Day' : displayedHorizonHours === 72 ? '3-Day' : '24h'} Est. Bill</small>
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
                <strong className={openCount > 0 ? 'is-over-plan' : 'is-within-plan'}>
                  {openCount} <span>open</span>
                </strong>
                <span>{anomalies.length} total issues spotted</span>
              </div>
            </div>

            {canManage && (
              <div className="ss-sg-live-bar">
                <div className="ss-sg-live-label">
                  <span className="ss-sg-live-dot" />
                  <span>Test Live Alerts — send a sample reading to <code>{selectedMeter.meter_code}</code> to watch how alerts react:</span>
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

            <div className="ss-sg-chart-box">
              <div className="ss-sg-chart-head">
                <div>
                  <strong>Past Power Use vs. Next {displayedHorizonHours === 168 ? '7-Day' : displayedHorizonHours === 72 ? '3-Day' : '24-Hour'} Prediction</strong>
                  <small>Drag the slider below the chart to zoom in on specific hours or red alert dots.</small>
                </div>
                <span className="ss-sg-tariff-pill">
                  <Sparkles size={12} /> {organization?.tariffMode === 'time_of_use' ? 'Peak / Off-Peak Rates Active' : 'Time-of-Day Rates'}
                </span>
              </div>

              {chartData.length === 0 ? (
                <div className="ss-chart-empty ss-chart-empty-spaced">
                  <strong>No readings yet for {selectedMeter.meter_code}</strong>
                  <span className="ss-chart-empty-copy">
                    Click &ldquo;Load 14-Day Sample&rdquo; or &ldquo;Import CSV&rdquo; above to see the chart and forecast.
                  </span>
                </div>
              ) : (
                <div className="ss-chart-wrap-340">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <ComposedChart data={chartData} margin={{ top: 12, right: 20, left: -5, bottom: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e1e3d8" vertical={false} />
                      <XAxis dataKey="label" stroke="#798076" fontSize={12} minTickGap={24} tickLine={false} />
                      <YAxis stroke="#798076" fontSize={12} tickLine={false} unit=" kW" />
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

            <div className="ss-filter-tabs ss-sg-subtabs" role="tablist" aria-label="Meter analysis sections">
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

            {activeTab === 'models' && (
              <div className="ss-sg-panel-stack">
                <div className="ss-sg-subcard">
                  <div className="ss-sg-subhead">
                    <h3>Forecast Methods Compared</h3>
                    <small>SyncSpace tests 3 prediction methods automatically and selects the most accurate one (lowest typical diff kW wins).</small>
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
                                  <button type="button" className="ss-sg-link-btn" onClick={() => handlePromoteModel(m.id)} disabled={Boolean(busy)}>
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

            {activeTab === 'anomalies' && (
              <div className="ss-sg-panel-stack">
                <div className="ss-sg-subcard">
                  <div className="ss-sg-subhead ss-sg-subhead-wrap">
                    <div>
                      <h3>Unusual Usage Alerts</h3>
                      <small>Automatically flags sudden power jumps, overnight waste, low voltage, or meter dropouts.</small>
                    </div>
                    <div className="ss-sg-chip-row">
                      {['all', 'open', 'acknowledged', 'resolved'].map((st) => (
                        <button
                          key={st}
                          type="button"
                          className={'ss-tab-pill' + (anomalyFilter === st ? ' is-active' : '')}
                          onClick={() => setAnomalyFilter(st)}
                        >
                          {st === 'acknowledged' ? 'SEEN' : st.toUpperCase()}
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
                                  <span
                                    className="ss-sg-severity-pill"
                                    style={{ background: sevStyle.bg, color: sevStyle.text, borderColor: sevStyle.border }}
                                  >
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
                                    <div className="ss-sg-inline-actions">
                                      {a.status === 'open' && (
                                        <button
                                          type="button"
                                          className="ss-sg-link-btn"
                                          disabled={Boolean(busy)}
                                          onClick={() => handleResolveAnomaly(a.id, 'acknowledged', 'Investigating alert')}
                                        >
                                          Mark Seen
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        className="ss-sg-link-btn"
                                        disabled={Boolean(busy)}
                                        onClick={() => {
                                          setResolveModalError('');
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
                      <button type="button" className="ss-btn-subtle" onClick={() => { setSlabModalError(''); setSlabModal(true); }}>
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
                                {s.is_peak && <small className="is-peak-note">High-Cost Peak Hours</small>}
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

                  {canManage && tariffProj?.slabs?.length > 0 && (
                    <div className="ss-sg-chip-row ss-sg-chip-row-spaced">
                      {tariffProj.slabs.map((slab) => (
                        <span key={slab.id} className="ss-sg-slab-chip">
                          {slab.slab_name} ({slab.start_hour}:00–{slab.end_hour}:59 · ₹{slab.rate_per_kwh})
                          <button type="button" onClick={() => handleDeleteSlab(slab.id)} aria-label={`Delete ${slab.slab_name}`}>
                            <Trash2 size={12} />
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
                    <div className="ss-modal-stack">
                      {tariffProj.recommendations.map((rec, idx) => (
                        <div key={rec.title || idx} className="ss-sg-rec-item">
                          <div>
                            <strong><AlertTriangle size={14} className="ss-sg-rec-icon" />{rec.title}</strong>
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

      {meterModal && (
        <div className="ss-modal-backdrop" onClick={closeMeterModal}>
          <div className="ss-modal" role="dialog" aria-modal="true" aria-labelledby="ss-sg-meter-modal-title" onClick={(e) => e.stopPropagation()}>
            <div className="ss-modal-head">
              <h3 id="ss-sg-meter-modal-title">{editingMeter ? `Edit Meter ${editingMeter.meter_code}` : 'Add a Meter'}</h3>
              <button type="button" className="ss-modal-close" onClick={closeMeterModal} aria-label="Close meter form">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveMeter} className="ss-modal-form">
              {meterModalError && (
                <div className="ss-feedback-banner is-error" role="alert">{meterModalError}</div>
              )}
              <div className="ss-modal-form-row">
                <label className="ss-form-field">
                  <span>METER ID / CODE</span>
                  <input
                    required
                    minLength="2"
                    maxLength="40"
                    disabled={Boolean(editingMeter)}
                    placeholder="MTR-MAIN-01"
                    value={meterDraft.meter_code}
                    onChange={(e) => setMeterDraft({ ...meterDraft, meter_code: e.target.value })}
                  />
                </label>
                <label className="ss-form-field">
                  <span>AREA / ROOM NAME</span>
                  <input
                    required
                    minLength="2"
                    maxLength="100"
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
                    min="0.1"
                    step="any"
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
                    maxLength="120"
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
              <div className="ss-modal-actions-end ss-modal-actions-spaced">
                <button type="button" className="ss-btn-subtle" onClick={closeMeterModal} disabled={busy === 'save-meter'}>Cancel</button>
                <button type="submit" className="ss-btn-primary" disabled={busy === 'save-meter'}>
                  {busy === 'save-meter' ? 'Saving…' : editingMeter ? 'Save Changes' : 'Save Meter'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {resolveTarget && (
        <div className="ss-modal-backdrop" onClick={() => !busy && setResolveTarget(null)}>
          <div className="ss-modal" role="dialog" aria-modal="true" aria-labelledby="ss-resolve-alert-title" onClick={(e) => e.stopPropagation()}>
            <div className="ss-modal-head">
              <h3 id="ss-resolve-alert-title">Close Usage Alert</h3>
              <button type="button" className="ss-modal-close" onClick={() => !busy && setResolveTarget(null)} aria-label="Close usage alert dialog">
                <X size={16} />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleResolveAnomaly(resolveTarget.id, 'resolved', resolutionNote);
              }}
              className="ss-modal-form"
            >
              {resolveModalError && (
                <div className="ss-feedback-banner is-error" role="alert">{resolveModalError}</div>
              )}
              <p className="ss-modal-intro">
                Alert: <strong>{resolveTarget.anomaly_type.replaceAll('_', ' ')}</strong> ({resolveTarget.severity}) · Actual {resolveTarget.actual_kw} kW vs Expected {resolveTarget.expected_kw} kW.
              </p>
              <label className="ss-form-field">
                <span>WHAT DID YOU DO TO FIX IT?</span>
                <textarea
                  rows={3}
                  required
                  minLength="3"
                  maxLength="400"
                  placeholder="e.g., Turned off AC left running overnight and set timer."
                  value={resolutionNote}
                  onChange={(e) => setResolutionNote(e.target.value)}
                />
              </label>
              <div className="ss-modal-actions-end ss-modal-actions-spaced">
                <button type="button" className="ss-btn-subtle" onClick={() => setResolveTarget(null)} disabled={busy === 'resolve'}>Cancel</button>
                <button type="submit" className="ss-btn-primary" disabled={busy === 'resolve'}>
                  {busy === 'resolve' ? 'Saving…' : 'Mark Fixed'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {slabModal && (
        <div className="ss-modal-backdrop" onClick={() => !busy && setSlabModal(false)}>
          <div className="ss-modal" role="dialog" aria-modal="true" aria-labelledby="ss-slab-modal-title" onClick={(e) => e.stopPropagation()}>
            <div className="ss-modal-head">
              <h3 id="ss-slab-modal-title">Add Time-of-Day Electricity Rate</h3>
              <button type="button" className="ss-modal-close" onClick={() => !busy && setSlabModal(false)} aria-label="Close tariff slab form">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleCreateSlab} className="ss-modal-form">
              {slabModalError && (
                <div className="ss-feedback-banner is-error" role="alert">{slabModalError}</div>
              )}
              <label className="ss-form-field">
                <span>TIME WINDOW NAME</span>
                <input
                  required
                  minLength="2"
                  maxLength="80"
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
                  step="any"
                  required
                  value={slabDraft.rate_per_kwh}
                  onChange={(e) => setSlabDraft({ ...slabDraft, rate_per_kwh: e.target.value })}
                />
              </label>
              <label className="ss-sg-checkbox-label">
                <input
                  type="checkbox"
                  checked={slabDraft.is_peak}
                  onChange={(e) => setSlabDraft({ ...slabDraft, is_peak: e.target.checked })}
                />
                This is an expensive Peak-Hour window
              </label>
              <div className="ss-modal-actions-end ss-modal-actions-spaced">
                <button type="button" className="ss-btn-subtle" onClick={() => setSlabModal(false)} disabled={busy === 'slab'}>Cancel</button>
                <button type="submit" className="ss-btn-primary" disabled={busy === 'slab'}>
                  {busy === 'slab' ? 'Saving…' : 'Save Rate'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
