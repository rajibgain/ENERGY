import { useEffect, useRef, useState } from 'react';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, Legend, CartesianGrid
} from 'recharts';
import { Activity, UploadCloud, FileText, X } from 'lucide-react';
import { errorMessage, uploadMeterCSV } from '../services/api';

export default function ModeledVsMeasuredChart({ summary, onRefresh, isDemo, canManage }) {
  const [uploadModal, setUploadModal] = useState(false);
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const closeTimerRef = useRef(null);

  const openModal = () => {
    setFile(null);
    setFeedback(null);
    setUploadModal(true);
  };

  const closeModal = () => {
    if (uploading) return;
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setUploadModal(false);
    setFile(null);
    setFeedback(null);
  };

  useEffect(() => () => {
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
  }, []);

  useEffect(() => {
    if (!uploadModal) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !uploading) {
        if (closeTimerRef.current) {
          window.clearTimeout(closeTimerRef.current);
          closeTimerRef.current = null;
        }
        setUploadModal(false);
        setFile(null);
        setFeedback(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [uploadModal, uploading]);

  const data = summary?.monthly_data || [];
  const hasData = data.some((d) => d.measured_kwh > 0);
  const netGap = summary?.net_gap_kwh || 0;

  const handleFileChange = (e) => {
    const selected = e.target.files?.[0];
    if (selected && selected.name.toLowerCase().endsWith('.csv')) {
      setFile(selected);
      setFeedback(null);
    } else {
      setFile(null);
      setFeedback({ type: 'error', message: 'Please select a valid CSV file.' });
    }
  };

  const handleUpload = async (e) => {
    e.preventDefault();
    if (!file) return;
    if (isDemo) {
      setFeedback({ type: 'info', message: 'CSV upload is disabled in Sample Demo mode. Sign in to import real meter data.' });
      return;
    }
    setUploading(true);
    setFeedback(null);
    try {
      const res = await uploadMeterCSV(file);
      setFeedback({ type: 'success', message: res.message || 'Meter data successfully imported.' });
      setFile(null);
      if (onRefresh) await onRefresh();
      closeTimerRef.current = window.setTimeout(() => {
        setUploadModal(false);
        setFeedback(null);
        closeTimerRef.current = null;
      }, 1500);
    } catch (err) {
      setFeedback({
        type: 'error',
        message: errorMessage(err, 'Failed to upload meter data. Please check CSV formatting.'),
      });
    } finally {
      setUploading(false);
    }
  };

  const downloadSampleMeterCsv = () => {
    const csvContent = 'timestamp,kwh,room_name\n2026-10-01 09:00,18.4,Engineering Labs\n2026-10-01 10:00,22.1,Engineering Labs\n2026-10-01 11:00,24.0,Engineering Labs\n2026-10-02 09:00,19.2,Library & Learning Commons\n';
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'syncspace-meter-template.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="ss-card ss-modeled-measured" id="measured-analytics" data-section>
      <div className="ss-card-heading">
        <div>
          <div className="ss-kicker"><span className="ss-kicker-dot" /> ESTIMATE VS. REALITY</div>
          <h2>Estimated vs. Actual Meter Usage</h2>
          <p>Compare what your room timetables predicted against real readings from your electricity meter.</p>
        </div>
        {canManage && (
          <div className="ss-card-actions">
            <button type="button" className="ss-btn-subtle" onClick={openModal}>
              <UploadCloud size={14} /> Upload Meter CSV
            </button>
          </div>
        )}
      </div>

      <div className="ss-analytics-summary-grid">
        <div className="ss-sub-metric">
          <small>Expected Total (From Timetables)</small>
          <strong>{(summary?.total_modeled_kwh || 0).toLocaleString('en-IN')} <span>units (kWh)</span></strong>
          <span>Based on room schedules</span>
        </div>
        <div className="ss-sub-metric">
          <small>Actual Meter Total</small>
          <strong>{(summary?.total_measured_kwh || 0).toLocaleString('en-IN')} <span>units (kWh)</span></strong>
          <span>{hasData ? 'From uploaded meter CSV' : 'No meter CSV uploaded yet'}</span>
        </div>
        <div className="ss-sub-metric">
          <small>Difference</small>
          <strong className={hasData ? (netGap < 0 ? 'is-over-plan' : 'is-within-plan') : ''}>
            {hasData ? <>{netGap.toLocaleString('en-IN')} <span>units (kWh)</span></> : '—'}
          </strong>
          <span>{!hasData ? 'Upload meter readings to compare' : netGap < 0 ? 'Using more than planned' : 'Within planned usage'}</span>
        </div>
      </div>

      {!hasData ? (
        <div className="ss-chart-empty ss-chart-empty-spaced">
          <div className="ss-empty-mark"><Activity size={22} /></div>
          <strong>No meter readings uploaded yet</strong>
          <p className="ss-chart-empty-copy">
            Upload a simple CSV file of past meter readings (no smart hardware needed) to see how your real usage compares to your plan.
          </p>
          {canManage && (
            <button type="button" className="ss-btn-subtle" onClick={openModal}>
              <UploadCloud size={14} /> Upload Past Meter CSV
            </button>
          )}
        </div>
      ) : (
        <div className="ss-chart-wrap-280">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <BarChart data={data} margin={{ top: 15, right: 20, left: -10, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e1e3d8" vertical={false} />
              <XAxis dataKey="period" stroke="#798076" fontSize={12} tickLine={false} />
              <YAxis stroke="#798076" fontSize={12} tickLine={false} unit=" kWh" />
              <Tooltip
                contentStyle={{ background: 'var(--ss-ink)', borderColor: 'rgba(231,241,219,.24)', borderRadius: 'var(--ss-radius-sm, 8px)', fontSize: '12px' }}
                formatter={(val) => [`${Number(val ?? 0).toLocaleString('en-IN')} kWh`]}
              />
              <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }} />
              <Bar dataKey="modeled_kwh" name="Expected (From Timetables)" fill="#accf65" radius={[4, 4, 0, 0]} />
              <Bar dataKey="measured_kwh" name="Actual Meter Readings" fill="#19362a" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {uploadModal && (
        <div className="ss-modal-backdrop" onClick={closeModal}>
          <div className="ss-modal" role="dialog" aria-modal="true" aria-labelledby="ss-meter-csv-title" onClick={(e) => e.stopPropagation()}>
            <div className="ss-modal-head">
              <h3 id="ss-meter-csv-title">Upload Past Meter Readings (CSV)</h3>
              <button type="button" className="ss-modal-close" onClick={closeModal} aria-label="Close meter CSV upload">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleUpload}>
              <p className="ss-modal-intro">
                Upload a spreadsheet (.csv) with your meter readings. Required columns: <code>timestamp</code> and <code>kwh</code>. Optional: <code>room_name</code>.
              </p>

              <div className="ss-upload-dropzone">
                <input type="file" accept=".csv" onChange={handleFileChange} />
                {file && <span className="ss-upload-selected">Selected: <strong>{file.name}</strong></span>}
              </div>

              {isDemo && (
                <div className="ss-feedback-banner is-info">
                  Live CSV import is available after signing in. You can still download the sample CSV template below.
                </div>
              )}

              {feedback && (
                <div className={`ss-feedback-banner is-${feedback.type}`} role="status">
                  {feedback.message}
                </div>
              )}

              <div className="ss-modal-actions-split">
                <button type="button" className="ss-btn-subtle" onClick={downloadSampleMeterCsv}>
                  <FileText size={13} /> Sample CSV Template
                </button>
                <div className="ss-modal-actions-end">
                  <button type="button" className="ss-btn-subtle" onClick={closeModal} disabled={uploading}>Cancel</button>
                  <button type="submit" className="ss-btn-primary" disabled={!file || uploading || isDemo}>
                    {uploading ? 'Importing…' : 'Import Meter Data'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}

