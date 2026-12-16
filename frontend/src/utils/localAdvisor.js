import { roomEstimate } from './energyModel.js';

export function answerWorkspaceQuestion(question, workspaceData = {}) {
  const org = workspaceData.organization || {};
  const rooms = Array.isArray(workspaceData.rooms) ? workspaceData.rooms : [];
  const sites = Array.isArray(workspaceData.sites) ? workspaceData.sites : [];
  const bills = Array.isArray(workspaceData.billRecords) ? workspaceData.billRecords : [];
  const tasks = Array.isArray(workspaceData.tasks) ? workspaceData.tasks : [];

  const orgName = org.name || 'your organization';
  const tariff = Number(org.tariffRate) || 0;
  const opHours = Number(org.operatingHours) || 0;
  const carbonFactor = Number(org.carbonFactor) || 0.82;
  const q = String(question || '').toLowerCase();

  const ranked = rooms
    .map((room) => {
      const est = roomEstimate(room, tariff, carbonFactor, opHours);
      return {
        room,
        est,
      };
    })
    .sort((a, b) => b.est.wasteKwh - a.est.wasteKwh);

  const totalIdleKwh = ranked.reduce((sum, item) => sum + item.est.wasteKwh, 0);
  const totalIdleInr = ranked.reduce((sum, item) => sum + item.est.cost, 0);
  const monthlyIdleInr = totalIdleInr * 30;
  const dueBills = bills.filter((bill) => bill.status === 'due' || bill.status === 'overdue');
  const dueAmount = dueBills.reduce((sum, bill) => sum + Number(bill.amount || 0), 0);
  const openTasks = tasks.filter((task) => task.status !== 'completed');

  if (!ranked.length) {
    const lines = [
      `${orgName} currently has ${sites.length} site(s) and 0 rooms configured.`,
      '',
      'Start with these steps:',
      '1. Add a building location in Section 02 (Buildings & Map).',
      '2. Add your rooms and equipment in Section 08 (Rooms & Efficiency).',
      '3. Import a timetable CSV in Section 09 so SyncSpace can calculate idle energy and daily cost.',
    ];
    if (dueBills.length) {
      lines.push(`4. Review ${dueBills.length} due electricity bill(s) totaling ₹${dueAmount.toLocaleString('en-IN', { maximumFractionDigits: 0 })} in Section 10.`);
    }
    return lines.join('\n');
  }

  const topLines = ranked.slice(0, 3).map(({ room, est }) => (
    `- ${room.name} (${room.block || 'Unassigned block'}): ~${est.wasteKwh.toFixed(1)} kWh/day idle estimate (₹${est.cost.toLocaleString('en-IN', { maximumFractionDigits: 0 })}/day, ${est.scheduledHours.toFixed(1)}h scheduled vs ${opHours}h baseline, ${est.connectedKw.toFixed(2)} kW connected)`
  ));

  if (/(bill|cost|rupee|tariff|pay|money|due)/.test(q)) {
    return [
      `At ₹${tariff.toFixed(2)}/kWh, unscheduled/idle hours across ${ranked.length} room(s) in ${orgName} represent ~₹${totalIdleInr.toLocaleString('en-IN', { maximumFractionDigits: 0 })}/day (~₹${monthlyIdleInr.toLocaleString('en-IN', { maximumFractionDigits: 0 })}/month) in avoidable spend (planning estimates, not meter readings).`,
      '',
      'Bill & cost priorities:',
      `- Open electricity bills: ${dueBills.length} due/overdue bill(s) totaling ₹${dueAmount.toLocaleString('en-IN', { maximumFractionDigits: 0 })}.`,
      ...topLines.slice(0, 2),
      '- Review Time-of-Day tariff windows in Section 05 and shift heavy HVAC/lab loads out of peak hours.',
    ].join('\n');
  }

  if (/(30-day|30 day|plan|roadmap|month|action)/.test(q)) {
    const top = ranked[0];
    const lines = [
      `30-day saving plan for ${orgName} (based on planning estimates, not meter readings — total idle estimate is ${totalIdleKwh.toFixed(1)} kWh/day or ~₹${monthlyIdleInr.toLocaleString('en-IN', { maximumFractionDigits: 0 })}/month):`,
      '',
      `Week 1 (Quick wins): Cut standby and after-hours AC/lighting waste in ${top.room.name} (~₹${top.est.cost.toLocaleString('en-IN', { maximumFractionDigits: 0 })}/day estimated gap).`,
      `Week 2 (Schedules): Tighten room timetables in Section 09 against your ${opHours}h/day baseline.`,
      'Week 3 (Verify with meters): Upload historical meter CSVs in Section 04 (Estimated vs Actual) to check modeled vs measured usage.',
      'Week 4 (Lock in savings): Record before/after meter readings in Section 06 (Saving Tasks) to verify actual kWh & ₹ savings.',
    ];
    if (openTasks.length) {
      lines.push(`Active task in queue: "${openTasks[0].title}" (${openTasks[0].status}).`);
    }
    return lines.join('\n');
  }

  if (/(solar|rooftop|ecbc|bee|benchmark|efficiency)/.test(q)) {
    return [
      `For ${orgName} (${org.state || 'India'}), your rooms model ${totalIdleKwh.toFixed(1)} kWh/day of idle gap at ₹${tariff.toFixed(2)}/kWh.`,
      '',
      'Efficiency & solar checks:',
      '1. Open Section 08 (Rooms & Efficiency) and click "Check Efficiency" on any room to compare EPI (kWh/m²/yr) against ECBC/BEE benchmarks.',
      '2. Use Section 07 (Savings Calculator) to test AC setpoint (+1–2 °C) and LED upgrades.',
      '3. Run the Rooftop Solar Estimator in Section 07 before requesting an installer quote.',
    ].join('\n');
  }

  const lines = [
    `Across ${ranked.length} room(s) in ${orgName}, planning estimates show ~${totalIdleKwh.toFixed(1)} kWh/day (~₹${totalIdleInr.toLocaleString('en-IN', { maximumFractionDigits: 0 })}/day) in idle/unscheduled electricity use (planning estimates, not meter readings).`,
    '',
    'Rooms to inspect first:',
    ...topLines,
    '',
    'Recommended next actions:',
    `1. Turn off HVAC and lighting outside scheduled classes/hours in ${ranked[0].room.name}.`,
    '2. Compare modeled usage with meter CSVs in Section 04 (Estimated vs Actual).',
  ];
  if (dueBills.length) {
    lines.push(`3. Review ${dueBills.length} due bill(s) totaling ₹${dueAmount.toLocaleString('en-IN', { maximumFractionDigits: 0 })} in Section 10.`);
  } else if (openTasks.length) {
    lines.push(`3. Track "${openTasks[0].title}" in Section 06 (Saving Tasks).`);
  }
  return lines.join('\n');
}
