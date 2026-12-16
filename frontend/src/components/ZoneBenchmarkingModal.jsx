import { useCallback, useEffect, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { fetchZoneBenchmark } from '../services/api';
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

export default function ZoneBenchmarkingModal({ room, organization, onClose, isDemo }) {
  const initialArea = room?.area_sqm || 50;
  const initialType = ECBC_PRESETS.some((p) => p.id === room?.zone_type) ? room.zone_type : (room?.zone_type === 'laboratory' ? 'lab' : 'office');
  const [area, setArea] = useState(initialArea);
  const [zoneType, setZoneType] = useState(initialType);
  const [loading, setLoading] = useState(false);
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

  const loadBenchmark = useCallback(async (currentArea, currentType) => {
    if (!room) return;
    setLoading(true);
    setError('');
    try {
      if (isDemo) {
        setData(buildDemoBenchmark(room, currentArea, currentType));
      } else {
        const res = await fetchZoneBenchmark(room.id, currentArea, currentType);
        setData(res);
      }
    } catch {
      setError('Could not retrieve benchmark analysis.');
    } finally {
      setLoading(false);
    }
  }, [room, isDemo, buildDemoBenchmark]);

  useEffect(() => {
    if (!room) return;
    let cancelled = false;
    if (isDemo) {
      Promise.resolve().then(() => {
        if (!cancelled) setData(buildDemoBenchmark(room, initialArea, initialType));
      });
    } else {
      fetchZoneBenchmark(room.id, initialArea, initialType)
        .then((res) => { if (!cancelled) setData(res); })
        .catch(() => { if (!cancelled) setError('Could not retrieve benchmark analysis.'); });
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
    loadBenchmark(Number(area), zoneType);
  };

  if (!room) return null;

  return (
    <div className="ss-modal-backdrop" onClick={onClose}>
      <div className="ss-modal" role="dialog" aria-modal="true" aria-label="Room Efficiency Score" style={{ maxWidth: '580px' }} onClick={(e) => e.stopPropagation()}>
        <div className="ss-modal-head">
          <div>
            <span style={{ fontSize: '10px', color: '#798076', letterSpacing: '0.12em', textTransform: 'uppercase' }}>
              ROOM EFFICIENCY CHECK
            </span>
            <h3 style={{ margin: '2px 0 0' }}>{room.name} — Efficiency Score</h3>
          </div>
          <button className="ss-modal-close" onClick={onClose}>✕</button>
        </div>

        <form onSubmit={handleApply} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', margin: '14px 0 18px' }}>
          <label className="ss-form-label">
            <span>Room Size (m² / sq. meters)</span>
            <input
              type="number"
              min="1"
              step="0.5"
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
          <div style={{ gridColumn: 'span 2', display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="ss-btn-subtle" style={{ fontSize: '11px' }}>
              Update Efficiency Score
            </button>
          </div>
        </form>

        {loading ? (
          <div style={{ textAlign: 'center', padding: '30px', color: '#798076' }}>
            Checking against India (BEE / ECBC) efficiency targets…
          </div>
        ) : error ? (
          <div style={{ padding: '12px', background: '#fee', color: '#922', borderRadius: '6px', fontSize: '13px' }}>
            {error}
          </div>
        ) : data ? (
          <div style={{ display: 'grid', gap: '14px' }}>
            <div style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '12px',
              padding: '16px',
              borderRadius: '8px',
              background: data.rating === 'efficient' ? '#f0f9e8' : data.rating === 'standard' ? '#fdf8eb' : '#fff5f2',
              border: `1px solid ${data.rating === 'efficient' ? '#bce59e' : data.rating === 'standard' ? '#f6df9d' : '#f8c7b8'}`,
            }}>
              <div>
                <small style={{ color: '#566055', textTransform: 'uppercase', fontSize: '10px', letterSpacing: '0.08em' }}>
                  Your Room’s Yearly Use per m²
                </small>
                <div style={{ fontSize: '24px', fontWeight: 700, color: '#19362a', marginTop: '2px' }}>
                  {data.epi_kwh_sqm_year} <span style={{ fontSize: '12px', fontWeight: 400 }}>units/m²/yr</span>
                </div>
                <span style={{ fontSize: '11px', color: '#566055' }}>
                  {data.percentage_difference > 0 ? `${data.percentage_difference}% higher than target` : `${Math.abs(data.percentage_difference)}% better than target`} (lower is better)
                </span>
              </div>

              <div>
                <small style={{ color: '#566055', textTransform: 'uppercase', fontSize: '10px', letterSpacing: '0.08em' }}>
                  India Standard Target
                </small>
                <div style={{ fontSize: '24px', fontWeight: 700, color: '#4a5b48', marginTop: '2px' }}>
                  {data.benchmark_epi} <span style={{ fontSize: '12px', fontWeight: 400 }}>units/m²/yr</span>
                </div>
                <div style={{ display: 'flex', gap: '6px', marginTop: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <span style={{
                    display: 'inline-block',
                    padding: '2px 8px',
                    borderRadius: '10px',
                    fontSize: '11px',
                    fontWeight: 600,
                    textTransform: 'uppercase',
                    background: data.rating === 'efficient' ? '#386629' : data.rating === 'standard' ? '#b27b00' : '#b54724',
                    color: '#fff',
                  }}>
                    {data.rating === 'efficient' ? '✓ Very Efficient' : data.rating === 'standard' ? 'Meets Standard' : 'Uses More Than Target'}
                  </span>
                  <span style={{
                    display: 'inline-block',
                    padding: '2px 8px',
                    borderRadius: '10px',
                    fontSize: '10px',
                    fontWeight: 600,
                    textTransform: 'uppercase',
                    background: data.benchmark_type === 'statutory_code' ? '#19362a' : '#4a5b48',
                    color: '#f0f9e8',
                  }}>
                    {data.benchmark_type === 'statutory_code' ? 'Official Building Code' : 'Room Guideline'}
                  </span>
                </div>
              </div>
            </div>

            <div style={{
              background: '#f8f8f2',
              border: '1px solid #e1e3d8',
              borderRadius: '6px',
              padding: '12px 14px',
              fontSize: '12px',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 600, color: '#19362a' }}>
                  <BookOpen size={13} />
                  <span>Reference Standard ({data.benchmark_year})</span>
                </div>
                <span style={{ fontSize: '10px', color: '#798076', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  {data.climate_zone || 'India Standard'}
                </span>
              </div>
              <p style={{ margin: 0, color: '#566055', lineHeight: 1.4 }}>
                {data.source_citation}
              </p>
            </div>
          </div>
        ) : null}

        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '18px' }}>
          <button className="ss-btn-subtle" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

