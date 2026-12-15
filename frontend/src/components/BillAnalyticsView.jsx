import { useMemo } from 'react';
import {
  ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, Legend, CartesianGrid, Cell
} from 'recharts';
import { TrendingUp, TrendingDown, Minus, Sparkles } from 'lucide-react';

export default function BillAnalyticsView({ billTrends, forecast }) {

  const anomaliesCount = useMemo(() => {
    return (billTrends || []).filter((b) => b.is_anomaly).length;
  }, [billTrends]);

  return (
    <section className="ss-card ss-bill-analytics" id="bill-analytics">
      <div className="ss-card-heading">
        <div>
          <div className="ss-kicker"><span className="ss-kicker-dot" /> Bill Summary &amp; Forecast</div>
          <h2>Monthly Bills &amp; Next-Month Estimate</h2>
          <p>Spots unusually high electricity bills automatically and estimates what next month’s bill may look like.</p>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '14px', margin: '16px 0 24px' }}>
        {/* Forecast Card */}
        <div style={{
          background: 'linear-gradient(135deg, #19362a 0%, #11251c 100%)',
          color: '#f0f0e8',
          borderRadius: '10px',
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          border: '1px solid rgba(220,237,203,0.15)',
        }}>
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
              <span style={{ fontSize: '12px', color: '#bbf7d0', fontWeight: 600 }}>
                <Sparkles size={13} style={{ display: 'inline', marginRight: '5px', verticalAlign: '-2px' }} />
                Estimated Next Month Bill
              </span>
              <span style={{
                fontSize: '11px',
                padding: '2px 8px',
                borderRadius: '12px',
                background: forecast?.trend === 'increasing' ? 'rgba(216,130,108,0.2)' : forecast?.trend === 'decreasing' ? 'rgba(172,207,101,0.2)' : 'rgba(255,255,255,0.1)',
                color: forecast?.trend === 'increasing' ? '#d8826c' : forecast?.trend === 'decreasing' ? '#accf65' : '#ccc',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
              }}>
                {forecast?.trend === 'increasing' && <TrendingUp size={11} />}
                {forecast?.trend === 'decreasing' && <TrendingDown size={11} />}
                {forecast?.trend === 'stable' && <Minus size={11} />}
                {forecast?.trend || 'Stable'}
              </span>
            </div>

            <div style={{ fontSize: '26px', fontWeight: 600, color: '#f5f4e9', margin: '8px 0 4px' }}>
              ₹{(forecast?.predicted_amount || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
            </div>
            <div style={{ fontSize: '13px', color: '#adc66c' }}>
              ~{(forecast?.predicted_kwh || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })} kWh expected
            </div>
          </div>

          <div style={{ borderTop: '1px solid rgba(240,240,232,0.12)', paddingTop: '12px', marginTop: '16px', display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'rgba(240,240,232,0.6)' }}>
            <span>For Month: <strong>{forecast?.predicted_month || 'Next'}</strong></span>
            <span>Prediction Confidence: <strong>{((forecast?.confidence_r2 || 0) * 100).toFixed(0)}%</strong></span>
          </div>
        </div>

        {/* Anomaly Detection Status Card */}
        <div style={{
          background: anomaliesCount > 0 ? '#fff8f6' : '#f7faf2',
          border: `1px solid ${anomaliesCount > 0 ? '#f4cfc4' : '#d2e8b9'}`,
          borderRadius: '10px',
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
        }}>
          <div>
            <span style={{ fontSize: '12px', color: anomaliesCount > 0 ? '#b91c1c' : '#166534', fontWeight: 600 }}>
              Unusually High Bill Check
            </span>
            <div style={{ fontSize: '24px', fontWeight: 600, color: anomaliesCount > 0 ? '#943216' : '#234917', margin: '8px 0 4px' }}>
              {anomaliesCount} High-Bill Month{anomaliesCount === 1 ? '' : 's'}
            </div>
            <p style={{ margin: 0, fontSize: '12px', color: '#566055' }}>
              {anomaliesCount > 0
                ? 'These months jumped more than 20% higher than your usual 3-month average.'
                : 'No unusual spikes found. Your bills stayed within 20% of your recent 3-month average.'}
            </p>
          </div>
          <div style={{ borderTop: '1px solid rgba(0,0,0,0.06)', paddingTop: '10px', marginTop: '12px', fontSize: '11px', color: '#798076' }}>
            Rule: Flagged if a month is &gt; 20% above the previous 3 months’ average
          </div>
        </div>
      </div>

      {/* Monthly Chart */}
      {(!billTrends || billTrends.length === 0) ? (
        <div className="ss-chart-empty" style={{ margin: '20px 0' }}>
          <strong>No bill records available</strong>
          <span style={{ fontSize: '12px', color: '#798076' }}>Add records to the electricity ledger to visualize expenditure trends.</span>
        </div>
      ) : (
        <div style={{ width: '100%', height: 290, marginTop: '12px' }}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={billTrends} margin={{ top: 15, right: 20, left: -5, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e1e3d8" vertical={false} />
              <XAxis dataKey="month" stroke="#798076" fontSize={11} tickLine={false} />
              <YAxis stroke="#798076" fontSize={11} tickLine={false} tickFormatter={(v) => `₹${(v / 1000).toFixed(0)}k`} />
              <Tooltip
                contentStyle={{ background: '#0f172a', borderColor: '#334155', color: '#f8fafc', borderRadius: '8px', fontSize: '12.5px' }}
                labelStyle={{ color: '#bbf7d0', fontWeight: 600, marginBottom: '4px' }}
                itemStyle={{ color: '#f8fafc' }}
                formatter={(val, name, item) => [
                  `₹${Number(val).toLocaleString('en-IN')}${name === 'Billed Total (₹)' && item.payload.is_anomaly ? ' ⚠ >20% Spike' : ''}`,
                  name
                ]}
              />
              <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }} />
              <Bar dataKey="total_amount" name="Billed Total (₹)" radius={[6, 6, 0, 0]} maxBarSize={54}>
                {billTrends.map((entry, index) => (
                  <Cell
                    key={`cell-${index}`}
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

