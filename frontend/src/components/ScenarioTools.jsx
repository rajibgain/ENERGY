import { useMemo, useState } from 'react';
import { Calculator, Leaf, Sun, Wallet } from 'lucide-react';
import { scheduledHoursPerDay } from '../utils/energyModel';

const LIGHTING_TERMS = ['light', 'lamp', 'tube', 'bulb'];
const COOLING_TERMS = ['ac', 'air conditioner', 'hvac', 'chiller', 'cooling', 'split'];
const matchesAppliance = (appliance, terms) => {
  const name = String(appliance.name || '').toLowerCase();
  return terms.some((term) => term === 'ac' ? /\bac\b/.test(name) : name.includes(term));
};
const watts = (value) => Math.max(0, Number(value || 0));
const loadFactor = (appliance) => Math.min(1, Math.max(0.05, Number(appliance.load_factor ?? 1)));
const money = (value) => `₹${Math.round(value).toLocaleString('en-IN')}`;
const fixed = (value, digits = 1) => Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: digits, minimumFractionDigits: digits });

function ScenarioField({ label, value, min, max, step = 1, unit, onChange, hint }) {
  return <label className="ss-scenario-control">
    <span><strong>{label}</strong><output>{value}{unit}</output></span>
    <input type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} />
    {hint && <small>{hint}</small>}
  </label>;
}

function WhatIfCalculator({ rooms, organization }) {
  const [cutHours, setCutHours] = useState(0);
  const [lightingReduction, setLightingReduction] = useState(50);
  const [currentSetpoint, setCurrentSetpoint] = useState(24);
  const [proposedSetpoint, setProposedSetpoint] = useState(26);
  const [coolingSavingPerDegree, setCoolingSavingPerDegree] = useState(2);
  const [investment, setInvestment] = useState('');
  const operatingHours = Math.max(0, Number(organization.operatingHours || 0));
  const maxCut = Math.max(0.5, Math.min(4, operatingHours));
  const summary = useMemo(() => {
    let baselineKwh = 0;
    let scenarioKwh = 0;
    let lightCount = 0;
    let coolingCount = 0;
    let scheduledHoursTotal = 0;

    for (const room of rooms) {
      const scheduledHours = Math.min(operatingHours, scheduledHoursPerDay(room.schedules || []));
      const reducedHours = Math.max(0, scheduledHours - Math.min(cutHours, scheduledHours));
      scheduledHoursTotal += scheduledHours;
      const idleHours = Math.max(0, operatingHours - scheduledHours);
      for (const appliance of room.appliances || []) {
        const ratedWatts = watts(appliance.power_watts);
        const activeKw = ratedWatts * loadFactor(appliance) / 1000;
        const standbyKw = Math.min(ratedWatts, watts(appliance.standby_watts)) / 1000;
        const light = matchesAppliance(appliance, LIGHTING_TERMS);
        const cooling = matchesAppliance(appliance, COOLING_TERMS);
        if (light) lightCount += 1;
        if (cooling) coolingCount += 1;
        const ledFactor = light ? 1 - lightingReduction / 100 : 1;
        const setpointDelta = cooling ? Math.max(0, proposedSetpoint - currentSetpoint) : 0;
        const coolingReduction = Math.min(50, setpointDelta * coolingSavingPerDegree);
        const coolingFactor = cooling ? 1 - coolingReduction / 100 : 1;
        baselineKwh += activeKw * scheduledHours + standbyKw * idleHours;
        scenarioKwh += activeKw * ledFactor * coolingFactor * reducedHours + standbyKw * (operatingHours - reducedHours);
      }
    }

    const savingsKwh = Math.max(0, baselineKwh - scenarioKwh);
    const monthlyKwh = savingsKwh * 30;
    const monthlySavings = monthlyKwh * Number(organization.tariffRate || 0);
    const capex = Number(investment);
    return {
      baselineKwh,
      scenarioKwh,
      savingsKwh,
      monthlyKwh,
      dailyRupees: savingsKwh * Number(organization.tariffRate || 0),
      monthlySavings,
      dailyCarbon: savingsKwh * Number(organization.carbonFactor || 0),
      paybackMonths: capex > 0 && monthlySavings > 0 ? capex / monthlySavings : null,
      lightCount,
      coolingCount,
      hasSchedules: scheduledHoursTotal > 0,
    };
  }, [rooms, organization, operatingHours, cutHours, lightingReduction, currentSetpoint, proposedSetpoint, coolingSavingPerDegree, investment]);

  return <article className="ss-card ss-scenario-card">
    <div className="ss-scenario-heading">
      <span className="ss-scenario-icon"><Calculator size={17} /></span>
      <div><div className="ss-kicker"><span className="ss-kicker-dot" /> Schedule &amp; Equipment Scenarios</div><h3>Operational What-If Estimator</h3></div>
    </div>
    <p className="ss-scenario-copy">Move the sliders below to estimate how small changes could lower your monthly electricity bill.</p>

    {!summary.hasSchedules && <div className="ss-scenario-empty">Add a timetable to at least one room before testing savings scenarios.</div>}

    <div className="ss-scenario-controls">
      <ScenarioField label="Turn rooms off earlier (hours per day)" value={cutHours} min={0} max={maxCut} step={0.5} unit=" h" onChange={setCutHours} hint="Capped at each room's current scheduled hours." />
      <ScenarioField label="Lighting power saved by switching to LEDs" value={lightingReduction} min={0} max={80} unit="%" onChange={setLightingReduction} hint={`Matches ${summary.lightCount} light item${summary.lightCount === 1 ? '' : 's'} in your rooms.`} />
      <div className="ss-setpoint-controls">
        <label className="ss-scenario-number"><span>Current AC temperature</span><div><input type="number" min="16" max="32" step="0.5" value={currentSetpoint} onChange={(event) => setCurrentSetpoint(Number(event.target.value))} /><b>°C</b></div></label>
        <label className="ss-scenario-number"><span>Higher AC temperature</span><div><input type="number" min="16" max="32" step="0.5" value={proposedSetpoint} onChange={(event) => setProposedSetpoint(Number(event.target.value))} /><b>°C</b></div></label>
      </div>
      <ScenarioField label="AC power saved per 1°C warmer" value={coolingSavingPerDegree} min={0} max={10} step={0.5} unit="%/°C" onChange={setCoolingSavingPerDegree} hint={`Matches ${summary.coolingCount} AC/cooling item${summary.coolingCount === 1 ? '' : 's'} in your rooms.`} />
      <label className="ss-scenario-number ss-investment-field"><span>Estimated upgrade cost <small>(optional)</small></span><div><b>₹</b><input type="number" min="0" step="1000" value={investment} onChange={(event) => setInvestment(event.target.value)} placeholder="Enter cost" /></div></label>
    </div>

    <div className="ss-scenario-results">
      <div><span>Estimated daily savings</span><strong>{summary.hasSchedules ? <>{fixed(summary.savingsKwh)} <small>units</small></> : '—'}</strong><em>{summary.hasSchedules ? `${money(summary.dailyRupees)} / day · ${fixed(summary.dailyCarbon)} kg CO₂ / day` : 'Add a timetable first'}</em></div>
      <div><span>Monthly savings (30 days)</span><strong>{summary.hasSchedules ? money(summary.monthlySavings) : '—'}</strong><em>{summary.hasSchedules ? `${fixed(summary.monthlyKwh)} units · ${fixed(summary.baselineKwh)} → ${fixed(summary.scenarioKwh)} units/day` : 'Add a timetable first'}</em></div>
      <div><span>Time to earn back cost</span><strong>{summary.paybackMonths ? `${fixed(summary.paybackMonths)} months` : '—'}</strong><em>{summary.paybackMonths ? 'Based on the upgrade cost entered' : 'Enter an upgrade cost above'}</em></div>
    </div>
      <p className="ss-scenario-foot"><Leaf size={13} /> Planning estimate based on your room appliances and timetables. Check real meter readings to confirm actual savings.</p>
  </article>;
}

function SolarEstimator({ organization }) {
  const [roofArea, setRoofArea] = useState('');
  const [usablePercent, setUsablePercent] = useState(70);
  const [areaPerKwp, setAreaPerKwp] = useState(9.3);
  const [dailyYield, setDailyYield] = useState(4.75);
  const [quotePerKwp, setQuotePerKwp] = useState('');
  const estimates = useMemo(() => {
    const totalArea = Math.max(0, Number(roofArea || 0));
    const systemSize = areaPerKwp > 0 ? totalArea * usablePercent / 100 / areaPerKwp : 0;
    const dailyEnergy = systemSize * dailyYield;
    const monthlyEnergy = dailyEnergy * 30;
    const monthlyValue = monthlyEnergy * Number(organization.tariffRate || 0);
    const cost = Number(quotePerKwp) > 0 ? systemSize * Number(quotePerKwp) : 0;
    return {
      systemSize,
      dailyEnergy,
      monthlyEnergy,
      monthlyValue,
      cost,
      paybackMonths: cost > 0 && monthlyValue > 0 ? cost / monthlyValue : null,
    };
  }, [roofArea, usablePercent, areaPerKwp, dailyYield, quotePerKwp, organization.tariffRate]);
  const hasRoofInput = Number(roofArea) > 0;

  return <article className="ss-card ss-scenario-card ss-solar-card">
    <div className="ss-scenario-heading">
      <span className="ss-scenario-icon is-solar"><Sun size={17} /></span>
      <div><div className="ss-kicker"><span className="ss-kicker-dot" /> Rooftop Solar Estimator</div><h3>Solar Generation Potential</h3></div>
    </div>
    <p className="ss-scenario-copy">Quick estimate of how much solar electricity your roof could generate and save each month.</p>
    <div className="ss-solar-inputs">
      <label className="ss-scenario-number"><span>Total roof area</span><div><input type="number" min="0" step="1" value={roofArea} onChange={(event) => setRoofArea(event.target.value)} placeholder="e.g. 250" /><b>m²</b></div></label>
      <label className="ss-scenario-number"><span>Sun-ready roof space</span><div><input type="number" min="1" max="100" step="1" value={usablePercent} onChange={(event) => setUsablePercent(Math.min(100, Math.max(1, Number(event.target.value))))} /><b>%</b></div></label>
      <label className="ss-scenario-number"><span>Space per 1 kW solar</span><div><input type="number" min="1" max="100" step="0.1" value={areaPerKwp} onChange={(event) => setAreaPerKwp(Number(event.target.value))} /><b>m²</b></div></label>
      <label className="ss-scenario-number"><span>Daily sunlight output</span><div><input type="number" min="4.5" max="5" step="0.05" value={dailyYield} onChange={(event) => setDailyYield(Math.min(5, Math.max(4.5, Number(event.target.value))))} /><b>units/kW/day</b></div></label>
      <label className="ss-scenario-number ss-investment-field"><span>Installer price <small>(optional)</small></span><div><b>₹/kW</b><input type="number" min="0" step="1000" value={quotePerKwp} onChange={(event) => setQuotePerKwp(event.target.value)} placeholder="Enter a quote" /></div></label>
    </div>
    <div className="ss-solar-results">
      <div><span>Recommended solar size</span><strong>{hasRoofInput ? <>{fixed(estimates.systemSize, 2)} <small>kW</small></> : '—'}</strong></div>
      <div><span>Power generated</span><strong>{hasRoofInput ? <>{fixed(estimates.dailyEnergy)} <small>units/day</small></> : '—'}</strong><em>{hasRoofInput ? `${fixed(estimates.monthlyEnergy)} units / 30 days` : 'Enter roof area above'}</em></div>
      <div><span>Estimated bill savings</span><strong>{hasRoofInput ? <>{money(estimates.monthlyValue)} <small>/ month</small></> : '—'}</strong><em>{hasRoofInput ? `At ₹${fixed(organization.tariffRate, 2)} per unit` : 'Enter roof area above'}</em></div>
      <div><span>Time to earn back cost</span><strong>{estimates.paybackMonths ? `${fixed(estimates.paybackMonths)} months` : '—'}</strong><em>{estimates.paybackMonths ? `Est. system cost ${money(estimates.cost)}` : 'Enter roof area & installer price'}</em></div>
    </div>
    <p className="ss-scenario-foot"><Wallet size={13} /> Rough first-pass estimate (does not include roof shading, local solar policies, or battery cost). Always confirm with a certified solar installer.</p>
  </article>;
}

export default function ScenarioTools({ rooms, organization }) {
  return <section id="simulator" data-section className="ss-simulator-section">
    <div className="ss-section-caption"><span>Scenario Modeling</span><span>What-if calculators</span></div>
    <div className="ss-simulator-heading"><div><div className="ss-kicker"><span className="ss-kicker-dot" /> Planning Calculators</div><h2>Savings &amp; Payback Calculator</h2><p>Model changes to schedules, lighting upgrades, HVAC setpoints, or rooftop solar without altering saved room records.</p></div></div>
    <div className="ss-simulator-grid"><WhatIfCalculator rooms={rooms} organization={organization} /><SolarEstimator organization={organization} /></div>
  </section>;
}
