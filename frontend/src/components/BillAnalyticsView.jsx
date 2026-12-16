import { useMemo } from 'react';
import {
  ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, Legend, CartesianGrid, Cell
} from 'recharts';
import { TrendingUp, TrendingDown, Minus, Sparkles } from 'lucide-react';

export default function BillAnalyticsView({ billTrends, forecast }) {
  const anomaliesCount = useMemo(
    () => (billTrends || []).filter((b) => b.is_anomaly).length,
    [billTrends],
  );
  const hasTrends = Boolean(billTrends && billTrends.length > 0);
  const hasForecast = Boolean(forecast && Number(forecast.predicted_amount) > 0);
  const trendDirection = forecast?.trend || 'stable';

  return (
    <section className="ss-card ss-bill-analytics" id="bill-analytics">
      <div className="ss-card-heading">
        <div>
          <div className="ss-kicker"><span className="ss-kicker-dot" /> BILL SUMMARY &amp; PREDICTION</div>
          <h2>Monthly Bills &amp; Next-Month Estimate</h2>
          <p>Spots unusually high electricity bills automatically and estimates what next month’s bill may look like.</p>
        </div>
      </div>

      <div className="ss-bill-analytics-cards">
        <div className="ss-forecast-card">
          <div>
            <div className="ss-forecast-card-head">
              <span className="ss-forecast-eyebrow">
                <Sparkles size={13} aria-hidden="true" />
                ESTIMATED NEXT MONTH BILL
              </span>
              {hasForecast && (
                <span className={`ss-forecast-trend-pill is-${trendDirection}`}>
                  {trendDirection === 'increasing' && <TrendingUp size={12} />}
                  {trendDirection === 'decreasing' && <TrendingDown size={12} />}
                  {trendDirection === 'stable' && <Minus size={12} />}
                  {trendDirection}
                </span>
              )}
            </div>

            <div className="ss-forecast-amount">
              {hasForecast
                ? `₹${Number(forecast.predicted_amount).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
                : 'Not enough data'}
            </div>
            <div className="ss-forecast-kwh">
              {hasForecast
                ? `~${Number(forecast.predicted_kwh || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })} kWh expected`
                : 'Log bills across 2+ months to unlock next-month predictions'}
            </div>
          </div>

          <div className="ss-forecast-card-foot">
            <span>For Month: <strong>{forecast?.predicted_month || 'Next'}</strong></span>
            <span>Prediction Fit: <strong>{hasForecast ? `${((forecast?.confidence_r2 || 0) * 100).toFixed(0)}%` : '—'}</strong></span>
          </div>
          <div className="ss-visually-hidden" aria-live="polite">
            {hasForecast && anomaliesCount > 0 ? `Next month bill estimated at ₹${Number(forecast.predicted_amount).toLocaleString('en-IN')} with ${anomaliesCount} unusually high bill month${anomaliesCount === 1 ? '' : 's'} detected above 20% above three-month average` : ''}
          </div>
        </div>

        <div className={`ss-anomaly-status-card ${anomaliesCount > 0 ? 'has-anomalies' : 'is-clean'}`} aria-label={anomaliesCount > 0 ? `${anomaliesCount} unusually high bill month${anomaliesCount === 1 ? '' : 's'} detected — these months jumped more than 20% above your three-month average` : 'No unusually high bills detected — all bills within 20% of your recent three-month average'}>
          <div>
            <span className={`ss-anomaly-eyebrow ${anomaliesCount > 0 ? 'is-alert' : 'is-ok'}`} aria-hidden="true">
              UNUSUALLY HIGH BILL CHECK
            </span>
            <div className={`ss-anomaly-count ${anomaliesCount > 0 ? 'is-alert' : 'is-ok'}`} aria-hidden="true">
              {anomaliesCount} High-Bill Month{anomaliesCount === 1 ? '' : 's'}
            </div>
            <p className="ss-anomaly-copy">
              {!hasTrends
                ? 'Add monthly bills in the Electricity Bills section to detect sudden spending spikes.'
                : anomaliesCount > 0
                  ? 'These months jumped more than 20% higher than your usual 3-month average.'
                  : 'No unusual spikes found. Your bills stayed within 20% of your recent 3-month average.'}
            </p>
          </div>
          <div className="ss-anomaly-rule" aria-live="polite">
            Rule: Flagged if a month is &gt; 20% above the previous 3 months’ average
          </div>
        </div>
      </div>

      {!hasTrends ? (
        <div className="ss-chart-empty ss-chart-empty-spaced">
          <strong>No bill records available</strong>
          <span className="ss-chart-empty-copy">Add records to the electricity ledger to visualize expenditure trends.</span>
        </div>
      ) : (
        <div className="ss-chart-wrap-290">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <ComposedChart data={billTrends} margin={{ top: 15, right: 20, left: -5, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e1e3d8" vertical={false} />
              <XAxis dataKey="month" stroke="#798076" fontSize={12} tickLine={false} />
              <YAxis
                stroke="#798076"
                fontSize={12}
                tickLine={false}
                tickFormatter={(v) => {
                  const val = Number(v ?? 0);
                  if (val >= 1000) return `₹${Number((val / 1000).toFixed(1))}k`;
                  return `₹${Math.round(val)}`;
                }}
              />
              <Tooltip
                contentStyle={{ background: 'var(--ss-ink)', borderColor: 'rgba(231,241,219,.24)', color: '#f5f4e9', borderRadius: 'var(--ss-radius-sm, 8px)', fontSize: '12px' }}
                formatter={(val, name, item) => {
                  const amount = `₹${Number(val ?? 0).toLocaleString('en-IN')}`;
                  const anomalyNote = name === 'Billed Total (₹)' && item?.payload?.is_anomaly ? ' (>20% Spike)' : '';
                  return [amount + anomalyNote, name];
                }}
                testId="bill-analytics-tooltip"
              />
              <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }} aria-label="Bill amounts legend" />
              <Bar dataKey="total_amount" name="Billed Total (₹)" radius={[6, 6, 0, 0]} maxBarSize={54} aria-label="Billed amount bars">
                {billTrends.map((entry, index) => (
                  <Cell
                    key={entry.month || `cell-${index}`}
                    fill={entry.is_anomaly ? '#d8826c' : '#19362a'}
                  />
                ))}
              </Bar>
              <Line
                type="monotone"
                dataKey="rolling_avg"
                name="3-Mo Rolling Avg (₹)"
                stroke="#7da34a"
                strokeWidth={2.2}
                dot={{ r: 3.5, fill: '#7da34a' }}
                connectNulls={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

