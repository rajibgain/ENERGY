import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Check, X } from 'lucide-react';
import { errorMessage, fetchZoneBenchmark } from '../services/api';
import { roomEstimate } from '../utils/energyModel';

const ECBC_PRESETS = [
  { id: 'office', label: 'Office — Standard Target (140 units/m²/yr)', type: 'statutory_code', epi: 140 },
  { id: 'office_plus', label: 'Office — High Efficiency (115 units/m²/yr)', type: 'statutory_code', epi: 115 },
  { id: 'office_super', label: 'Office — Top Efficiency (90 units/m²/yr)', type: 'statutory_code', epi: 90 },
  { id: 'hospital', label: 'Clinic / Hospital (200 units/m²/yr)', type: 'statutory_code', epi: 200 },
  { id: 'hotel', label: 'Hotel / Guest Space (300 units/m²/yr)', type: 'statutory_code', epi: 300 },
  { id: 'retail', label: 'Shop / Mall / Retail (180 units/m²/yr)', type: 'statutory_code', epi: 180 },
  { id: 'education', label: 'School / College Building (100 units/m²/yr)', type: 'indicative_space', epi: 100 },
  { id: 'classroom', label: 'Classroom / Lecture Hall (95 units/m²/yr)', type: 'indicative_space', epi: 95 },
  { id: 'lab', label: 'Computer / Science Lab (160 units/m²/yr)', type: 'indicative_space', epi: 160 },
  { id: 'it_datacenter', label: 'Server / IT Room (400 units/m²/yr)', type: 'indicative_space', epi: 400 },
  { id: 'warehouse', label: 'Storage / Warehouse (50 units/m²/yr)', type: 'indicative_space', epi: 50 },
  { id: 'general', label: 'General / Common Room (120 units/m²/yr)', type: 'indicative_space', epi: 120 },
];

const ROOM_PRESET_ALIASES = { laboratory: 'lab', hospitality: 'hotel', auditorium: 'classroom', utility: 'general' };

export default function ZoneBenchmarkingModal({ room, organization, onClose, isDemo }) {
  const initialArea = room?.area_sqm || 50;
  const initialType = ECBC_PRESETS.some((p) => p.id === room?.zone_type)
    ? room.zone_type
    : (ROOM_PRESET_ALIASES[room?.zone_type] || 'office');
  const [area, setArea] = useState(initialArea);
  const [zoneType, setZoneType] = useState(initialType);
  const [loading, setLoading] = useState(!isDemo);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const buildDemoBenchmark = useCallback((targetRoom, currentArea, currentType) => {
    const estimate = roomEstimate(
      targetRoom,
      organization?.tariffRate ?? 8,
      organization?.carbonFactor ?? 0.82,
      organization?.operatingHours ?? 8,
    );
    const annualModeled = Math.round(estimate.modeledEnergyKwh * 365 * 100) / 100;
    const effArea = Number(currentArea) > 0 ? Number(currentArea) : 50;
    const epi = Math.round((annualModeled / effArea) * 100) / 100;
    const benchPreset = ECBC_PRESETS.find((p) => p.id === currentType) || ECBC_PRESETS[0];
    const benchEpi = benchPreset.epi;
    const diff = Math.round(((epi - benchEpi) / benchEpi) * 1000) / 10;
    return {
      room_id: targetRoom.id,
      room_name: targetRoom.name,
      zone_type: currentType,
      area_sqm: effArea,
      annual_modeled_kwh: annualModeled,
      epi_kwh_sqm_year: epi,
      benchmark_epi: benchEpi,
      benchmark_label: benchPreset.label,
      benchmark_type: benchPreset.type,
      climate_zone: 'Composite / Warm-Humid Standard (Daytime)',
      rating: diff < -10 ? 'efficient' : diff <= 15 ? 'standard' : 'inefficient',
      percentage_difference: diff,
      source_citation: benchPreset.type === 'statutory_code'
        ? 'Energy Conservation Building Code (ECBC 2017) Section 3 / Appendix E, Bureau of Energy Efficiency (BEE), Ministry of Power, Govt of India'
        : 'BEE Energy Audit Guidelines & ECO-III Space Benchmark Reference (Indicative operational space-type benchmark; not a statutory whole-building mandate)',
      benchmark_year: 2017,
    };
  }, [organization]);

  const loadBenchmark = useCallback(async (rawArea, currentType) => {
    if (!room) return;
    const numericArea = Number(rawArea);
    if (!Number.isFinite(numericArea) || numericArea < 1) {
      setError('Enter a valid room floor area of at least 1 m².');
      return;
    }
    setLoading(true);
    setError('');
    try {
      if (isDemo) {
        setData(buildDemoBenchmark(room, numericArea, currentType));
      } else {
        const res = await fetchZoneBenchmark(room.id, numericArea, currentType);
        setData(res);
      }
    } catch (err) {
      setError(errorMessage(err, 'Could not retrieve benchmark analysis.'));
    } finally {
      setLoading(false);
    }
  }, [room, isDemo, buildDemoBenchmark]);

  useEffect(() => {
    if (!room) return undefined;
    let cancelled = false;
    if (isDemo) {
      Promise.resolve().then(() => {
        if (!cancelled) {
          setData(buildDemoBenchmark(room, initialArea, initialType));
          setLoading(false);
        }
      });
    } else {
      fetchZoneBenchmark(room.id, initialArea, initialType)
        .then((res) => { if (!cancelled) setData(res); })
        .catch((err) => { if (!cancelled) setError(errorMessage(err, 'Could not retrieve benchmark analysis.')); })
        .finally(() => { if (!cancelled) setLoading(false); });
    }
    return () => { cancelled = true; };
  }, [room, isDemo, initialArea, initialType, buildDemoBenchmark]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleApply = (e) => {
    e.preventDefault();
    void loadBenchmark(area, zoneType);
  };

  if (!room) return null;

  return (
    <div className="ss-modal-backdrop" onClick={onClose}>
      <div className="ss-modal ss-bench-modal" role="dialog" aria-modal="true" aria-labelledby="ss-bench-title" onClick={(e) => e.stopPropagation()}>
        <div className="ss-modal-head">
          <div>
            <span className="ss-bench-kicker">ROOM EFFICIENCY CHECK</span>
            <h3 id="ss-bench-title">{room.name} — Efficiency Score</h3>
          </div>
          <button type="button" className="ss-modal-close" onClick={onClose} aria-label="Close efficiency check">
            <X size={16} />
          </button>
        </div>

        <form className="ss-bench-form" onSubmit={handleApply}>
          <label className="ss-form-label">
            <span>Room Size (m² / sq. meters)</span>
            <input
              type="number"
              min="1"
              step="any"
              required
              value={area}
              onChange={(e) => setArea(e.target.value)}
            />
          </label>
          <label className="ss-form-label">
            <span>Room Type (India Target)</span>
            <select
              value={zoneType}
              onChange={(e) => setZoneType(e.target.value)}
            >
              {ECBC_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </label>
          <div className="ss-bench-submit">
            <button type="submit" className="ss-btn-subtle" disabled={loading}>
              {loading ? 'Updating…' : 'Update Efficiency Score'}
            </button>
          </div>
        </form>

        {loading ? (
          <div className="ss-bench-loading">
            Checking against India (BEE / ECBC) efficiency targets…
          </div>
        ) : error ? (
          <div className="ss-feedback-banner is-error" role="alert">
            {error}
          </div>
        ) : data ? (
          <div className="ss-bench-body">
            <div className={`ss-bench-score-card is-${data.rating}`}>
              <div>
                <small className="ss-bench-metric-label">Your Room’s Yearly Use per m²</small>
                <div className="ss-bench-metric-value">
                  {data.epi_kwh_sqm_year} <span>units/m²/yr</span>
                </div>
                <span className="ss-bench-metric-note">
                  {data.percentage_difference > 0 ? `${data.percentage_difference}% higher than target` : `${Math.abs(data.percentage_difference)}% better than target`} (lower is better)
                </span>
              </div>

              <div>
                <small className="ss-bench-metric-label">India Standard Target</small>
                <div className="ss-bench-metric-value is-target">
                  {data.benchmark_epi} <span>units/m²/yr</span>
                </div>
                <div className="ss-bench-badges">
                  <span className={`ss-bench-badge is-${data.rating}`}>
                    {data.rating === 'efficient' && <Check size={12} aria-hidden="true" />}
                    {data.rating === 'efficient' ? 'Very Efficient' : data.rating === 'standard' ? 'Meets Standard' : 'Uses More Than Target'}
                  </span>
                  <span className={`ss-bench-badge ${data.benchmark_type === 'statutory_code' ? 'is-code' : 'is-guideline'}`}>
                    {data.benchmark_type === 'statutory_code' ? 'Official Building Code' : 'Room Guideline'}
                  </span>
                </div>
              </div>
            </div>

            <div className="ss-bench-cite">
              <div className="ss-bench-cite-head">
                <div className="ss-bench-cite-title">
                  <BookOpen size={14} />
                  <span>Reference Standard ({data.benchmark_year})</span>
                </div>
                <span className="ss-bench-cite-zone">
                  {data.climate_zone || 'India Standard'}
                </span>
              </div>
              <p>{data.source_citation}</p>
            </div>
          </div>
        ) : null}

        <div className="ss-bench-footer">
          <button type="button" className="ss-btn-subtle" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

