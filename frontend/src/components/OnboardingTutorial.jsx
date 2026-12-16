import { useEffect, useMemo, useState } from 'react';
import {
  Activity, ArrowLeft, ArrowRight, Award, BookOpen, Building2, Calculator,
  Check, CheckCircle2, CircleDollarSign, Compass, Cpu, FileSpreadsheet,
  HelpCircle, Layers, MapPin, Play, ShieldAlert, Sparkles, Users, X, Zap,
} from 'lucide-react';

const TOUR_STEPS = [
  {
    id: 'welcome',
    sectionId: 'overview',
    badge: 'Welcome',
    title: 'Welcome to SyncSpace!',
    subtitle: 'Your simple electricity & energy-saving assistant.',
    description:
      'Think of SyncSpace as a smart notebook and calculator for your building’s electricity. Instead of guessing why bills are high, you list your buildings, rooms, and appliances—and SyncSpace shows where power is wasted, predicts upcoming bills, and helps you save money.',
    howItWorks: [
      'No smart hardware is required to start—just add rooms, appliances, and when they are used.',
      'In this app, 1 kWh equals 1 unit on your electricity bill.',
      'You can revisit this guide anytime using the "Tutorial & Guide" button at the top.',
    ],
    tip: 'If you just signed up, follow the 8 quick steps in this tour—it takes under 2 minutes!',
  },
  {
    id: 'locations',
    sectionId: 'locations',
    badge: 'Step 1 of 8 · Buildings',
    title: 'Add Your Buildings & Locations',
    subtitle: 'Organize your spaces by building or campus.',
    description:
      'Start by adding each building, office, or campus you manage. You can drop a pin on the map (or paste a Google Maps link) and optionally upload a floor plan image or PDF.',
    howItWorks: [
      'Click "Add building" to create a building or site.',
      'Click on the map—or paste a Google Maps link—to save its location.',
      'Optional: upload a floor plan image or PDF so your team can see the layout beside your rooms.',
    ],
    tip: 'Don’t have a floor plan? No problem—rooms and energy tracking work completely fine without one.',
  },
  {
    id: 'zones',
    sectionId: 'zones',
    badge: 'Step 2 of 8 · Rooms & Devices',
    title: 'Add Rooms, Appliances & Check Efficiency',
    subtitle: 'Tell SyncSpace what equipment uses power in each room.',
    description:
      'Every room (or area) holds its own appliances—like ACs, lights, fans, or computers. SyncSpace uses quick-pick templates so you don’t have to guess wattages from scratch.',
    howItWorks: [
      'Click "Add room" and pick standard appliances from the dropdown (like "1.5-ton Split AC" or "LED Light").',
      'Click any room row to add/remove devices or edit its daily timetable.',
      'Click "Check Efficiency" on any room to compare its yearly electricity use against official India (BEE / ECBC) targets.',
    ],
    tip: 'Load Factor simply means "how hard an appliance works on average" (for example, an AC cycles on and off, so 0.6 means it runs at 60% average power).',
  },
  {
    id: 'schedule',
    sectionId: 'performance',
    badge: 'Step 3 of 8 · Daily Timetables',
    title: 'Timetables & Hourly Power Plan',
    subtitle: 'Compare when a room is actually needed vs. when power stays on.',
    description:
      'By adding room schedules (either one-by-one inside a room or in bulk via a CSV spreadsheet in "Upload Timetables"), SyncSpace builds an hourly power chart and spots "empty-room waste" when devices stay active outside scheduled hours.',
    howItWorks: [
      'The Hourly Power Usage chart shows expected electricity draw across 24 hours.',
      'The "Best places to save first" box ranks your top 3 rooms with the most wasted energy.',
      'Use "Upload Timetables" below to upload a simple spreadsheet (.csv) with Day, Start Time, and End Time.',
    ],
    tip: 'Click "How numbers are calculated" in the sidebar anytime for a plain-English breakdown of the math.',
  },
  {
    id: 'measured',
    sectionId: 'measured-analytics',
    badge: 'Step 4 of 8 · Plan vs. Reality',
    title: 'Compare Estimated vs. Actual Meter Usage',
    subtitle: 'Check how close your schedule estimate is to real meter readings.',
    description:
      'Have past readings from your electricity meter or sub-meter? Upload them as a simple CSV file to see side-by-side bars comparing what your rooms were planned to use vs. what the meter actually recorded.',
    howItWorks: [
      'Click "Upload Meter CSV" and download the sample template if you want to see the format.',
      'Compare "Expected Total" against "Actual Meter Total".',
      'If Actual is higher than Expected, equipment may be left on overnight or running harder than rated.',
    ],
    tip: 'No live sensor or hardware integration is needed—a simple CSV export from your meter or Excel works.',
  },
  {
    id: 'smart-grid',
    sectionId: 'smart-grid',
    badge: 'Step 5 of 8 · Smart Meters & Alerts',
    title: 'Power Forecast & Unusual Usage Alerts',
    subtitle: 'Predict the next 1–7 days and catch sudden spikes automatically.',
    description:
      'This tool acts like an early-warning system for electricity meters. It learns from past readings to forecast upcoming power demand, flags unusual spikes or equipment failures, and shows cheaper off-peak hours.',
    howItWorks: [
      '1. Add a meter (Main meter, AC meter, Lighting, etc.).',
      '2. Click "Load 14-Day Sample" to try it right away, or upload your own CSV readings.',
      '3. Click "Predict & Scan" to generate a 24h, 3-day, or 7-day forecast and detect sudden spikes or overnight waste.',
      'Use the tabs below the chart to inspect Forecast Accuracy, Unusual Usage Alerts, and Time-of-Day Rates.',
    ],
    tip: 'Use the "Test Live Alerts" buttons (+ Sudden Spike, + Low Voltage) to watch how the system immediately catches a problem!',
  },
  {
    id: 'tasks',
    sectionId: 'tasks',
    badge: 'Step 6 of 8 · Saving Tasks',
    title: 'Track Fixes & Verify Real Savings',
    subtitle: 'Turn ideas into action items with before-and-after proof.',
    description:
      'Whenever you find a problem—like replacing old tube lights with LEDs or putting a timer on a hallway AC—create a Saving Task for your team and record the meter reading before and after the fix.',
    howItWorks: [
      'Click "New Saving Task" to assign a fix, priority, and due date.',
      'Once done, click "Verify Meter Savings" and enter the meter reading before and after.',
      'SyncSpace automatically calculates exact kWh units and ₹ Rupees saved.',
    ],
    tip: 'Verified tasks give you hard numbers to show management or building owners how much money was saved.',
  },
  {
    id: 'simulator',
    sectionId: 'simulator',
    badge: 'Step 7 of 8 · What-If & Solar',
    title: 'Savings Calculator & Rooftop Solar',
    subtitle: 'Test money-saving ideas before spending a single rupee.',
    description:
      'Want to know how much you would save by turning ACs up by 2°C, switching to LEDs, closing rooms 1 hour earlier, or putting solar panels on the roof? Move the sliders to see instant daily, monthly, and payback estimates.',
    howItWorks: [
      'Schedule & Appliance Calculator: adjust closing time, LED savings %, or AC temperature.',
      'Rooftop Solar Calculator: enter your roof area in m² and an optional installer quote.',
      'See estimated monthly ₹ savings and how many months it takes to earn back the cost.',
    ],
    tip: 'These calculators are 100% safe to experiment with—they never change your real building settings or devices.',
  },
  {
    id: 'bills',
    sectionId: 'bills',
    badge: 'Step 8 of 8 · Bills, Settings & AI',
    title: 'Electricity Bills, Team & AI Advisor',
    subtitle: 'Keep all utility bills in one ledger and get instant help.',
    description:
      'Log your monthly electricity bills to spot sudden >20% bill jumps, see a prediction for next month’s bill, and link your provider’s official payment portal (BBPS). You can also customize your electricity rate in Settings, invite teammates, or ask the "Ask AI" assistant anytime.',
    howItWorks: [
      'Click "Add bill record" to track due and paid bills across your Indian electricity provider.',
      'Open "Settings" in the top bar to set your ₹/unit electricity rate and normal open hours.',
      'Open "Team" to invite Managers or Staff, or click "Ask AI" in the bottom-right corner for quick advice.',
    ],
    tip: 'You’re all set! Close this tour whenever you’re ready, or switch to "All Features & Glossary" anytime.',
  },
];

const FEATURE_CARDS = [
  {
    icon: MapPin,
    title: 'Buildings & Floor Plans',
    sectionId: 'locations',
    summary: 'Group rooms into buildings or campuses, pin them on a map, and optionally upload a floor plan image/PDF.',
    steps: 'Click "Add building" → name your building → click map or paste Google Maps link → save.',
  },
  {
    icon: Layers,
    title: 'Rooms & Appliances',
    sectionId: 'zones',
    summary: 'List each room’s ACs, lights, fans, or computers using built-in presets, and view daily waste estimates.',
    steps: 'Click "Add room" → pick presets or enter Watts → click a room row anytime to add timetables.',
  },
  {
    icon: Award,
    title: 'Room Efficiency Check',
    sectionId: 'zones',
    summary: 'Compares a room’s yearly electricity per m² against India energy efficiency benchmarks (BEE / ECBC).',
    steps: 'In the Rooms table, click "Check Efficiency" next to any room to see if it meets the target.',
  },
  {
    icon: Activity,
    title: 'Hourly Power Plan & CSV Timetables',
    sectionId: 'performance',
    summary: 'See expected power usage hour by hour, or upload a simple CSV spreadsheet of room opening hours.',
    steps: 'Add slots inside a room or scroll to "Upload Timetables" to upload a CSV file.',
  },
  {
    icon: FileSpreadsheet,
    title: 'Estimated vs. Actual Meter Usage',
    sectionId: 'measured-analytics',
    summary: 'Upload past meter readings (CSV) to check whether real consumption matches your room schedules.',
    steps: 'Click "Upload Meter CSV" → download sample template if needed → upload your readings.',
  },
  {
    icon: Cpu,
    title: 'Smart Meters, Forecasts & Alerts',
    sectionId: 'smart-grid',
    summary: 'Predict electricity use 1–7 days ahead, catch sudden spikes or overnight waste, and see cheaper hours.',
    steps: 'Add a meter → click "Load 14-Day Sample" (or import CSV) → click "Predict & Scan".',
  },
  {
    icon: CheckCircle2,
    title: 'Saving Tasks & Proof',
    sectionId: 'tasks',
    summary: 'Assign energy-saving fixes (like LED upgrades) and enter before/after meter readings to prove ₹ saved.',
    steps: 'Click "New Saving Task" → when complete, click "Verify Meter Savings" to log meter numbers.',
  },
  {
    icon: Calculator,
    title: 'Savings & Solar Calculators',
    sectionId: 'simulator',
    summary: 'Test how turning rooms off earlier, raising AC temperature, or installing rooftop solar lowers bills.',
    steps: 'Move the sliders or type your roof size in m² to preview monthly savings and payback time.',
  },
  {
    icon: CircleDollarSign,
    title: 'Electricity Bills & BBPS Portal',
    sectionId: 'bills',
    summary: 'Track due/paid bills, spot >20% bill spikes, estimate next month’s bill, and link online bill pay.',
    steps: 'Click "Add bill record" to log a statement, or "Connect provider" to link your payment portal.',
  },
  {
    icon: Users,
    title: 'Settings, Team Roles & Ask AI',
    sectionId: 'overview',
    summary: 'Set your ₹/unit electricity rate in Settings, invite team members with controlled access, or chat with Ask AI.',
    steps: 'Use "Settings" and "Team" in the top bar, or click the "Ask AI" button at the bottom-right.',
  },
];

const GLOSSARY = [
  {
    term: 'kWh (Unit of Electricity)',
    plain: '1 kWh is 1 "unit" on your electricity bill. Running a 1,000-watt appliance for 1 hour uses 1 unit (1 kWh).',
  },
  {
    term: 'kW (Power / Load)',
    plain: 'How fast electricity is being used right now. 1 kW = 1,000 Watts. For example, a 1.5-ton AC is roughly 1.5 kW.',
  },
  {
    term: 'Estimated Daily Waste',
    plain: 'Power likely being wasted when a room is outside its scheduled hours, based on your appliances and open hours.',
  },
  {
    term: 'Load Factor (0.05 – 1.0)',
    plain: 'How hard an appliance runs on average compared to its maximum label. Lights stay at 1.0 (100%); ACs cycle on and off (~0.6).',
  },
  {
    term: 'Standby Power (Idle Watts)',
    plain: 'Small amount of electricity a device still draws when plugged in or sleeping (like a TV or computer in sleep mode).',
  },
  {
    term: 'Tariff / Electricity Rate (₹/kWh)',
    plain: 'How many Rupees you pay for 1 unit (kWh) of electricity. Can be one flat rate or higher during busy "Peak" hours.',
  },
  {
    term: 'Time-of-Use (Peak vs. Off-Peak)',
    plain: 'Some utilities charge more per unit during busy evening hours (Peak) and less at night or midday (Off-Peak).',
  },
  {
    term: 'Efficiency Score (EPI · kWh/m²/yr)',
    plain: 'Total electricity used per square meter of floor area in a year. Lower means your room uses less energy for its size.',
  },
  {
    term: 'Anomaly / Unusual Usage Alert',
    plain: 'An automatic warning when a meter shows a sudden jump, overnight waste, low voltage, or drops to zero.',
  },
  {
    term: 'Forecast Error (MAPE) & Fit (R²)',
    plain: 'How accurate the prediction is: lower Error % is better (under 10% is great), and Fit Score closer to 1.0 (100%) means a closer match.',
  },
];

export default function OnboardingTutorial({
  open,
  initialTab = 'tour',
  onClose,
  onComplete,
  onNavigate,
  onQuickAction,
  sites = [],
  rooms = [],
  organization,
  isDemo = false,
  canManageWorkspace = false,
  canManageFacilities = false,
  canViewBills = true,
}) {
  const [tab, setTab] = useState(initialTab);
  const [requestedStepIndex, setStepIndex] = useState(0);
  const [glossaryQuery, setGlossaryQuery] = useState('');

  const visibleTourSteps = useMemo(
    () => TOUR_STEPS
      .filter((step) => canViewBills || step.id !== 'bills')
      .map((step) => {
        if (canManageFacilities) return step;
        if (step.id === 'zones') {
          return {
            ...step,
            howItWorks: [
              'Browse every tracked room, its connected power, and daily timetable slots.',
              'Click any room row to inspect its appliances and opening hours.',
              'Click "Check Efficiency" on any room to compare its yearly electricity use against official India (BEE / ECBC) targets.',
            ],
          };
        }
        if (step.id === 'schedule') {
          return {
            ...step,
            howItWorks: [
              step.howItWorks[0],
              step.howItWorks[1],
              'Switch between "Today" and "Week average" to inspect scheduled load profiles.',
            ],
          };
        }
        return step;
      }),
    [canViewBills, canManageFacilities],
  );
  const visibleFeatureCards = useMemo(
    () => FEATURE_CARDS.filter((card) => canViewBills || card.sectionId !== 'bills'),
    [canViewBills],
  );
  const stepIndex = Math.min(requestedStepIndex, Math.max(0, visibleTourSteps.length - 1));

  useEffect(() => {
    if (!open || tab !== 'tour') return undefined;
    const activeStep = visibleTourSteps[stepIndex];
    if (!activeStep?.sectionId) return undefined;
    const el = document.getElementById(activeStep.sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('ss-tour-highlight');
      return () => el.classList.remove('ss-tour-highlight');
    }
    return undefined;
  }, [open, tab, stepIndex, visibleTourSteps]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      const tag = e.target?.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable;
      if (e.key === 'Escape') {
        onClose?.();
      } else if (!isTyping && tab === 'tour' && e.key === 'ArrowRight') {
        setStepIndex((i) => Math.min(visibleTourSteps.length - 1, i + 1));
      } else if (!isTyping && tab === 'tour' && e.key === 'ArrowLeft') {
        setStepIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, tab, onClose, visibleTourSteps.length]);

  const checklist = useMemo(() => {
    const hasSite = sites.length > 0;
    const hasRoom = rooms.length > 0;
    const hasSchedule = rooms.some((r) => (r.schedules || []).length > 0);
    const hasCustomTariff = Number(organization?.flatTariffRate ?? organization?.tariffRate ?? 8) !== 8;
    return [
      {
        id: 'settings',
        done: hasCustomTariff || isDemo,
        title: 'Set your electricity rate & open hours',
        detail: `Currently ₹${Number(organization?.tariffRate || 8).toFixed(2)}/unit · ${organization?.operatingHours || 8} hrs/day`,
        actionLabel: canManageWorkspace ? 'Open Settings' : 'View Overview',
        run: () => (canManageWorkspace ? onQuickAction?.('settings') : onNavigate?.('overview')),
      },
      {
        id: 'site',
        done: hasSite,
        title: 'Add your first building or site',
        detail: hasSite ? `${sites.length} location${sites.length === 1 ? '' : 's'} added` : 'Pin a building on the map (floor plan optional)',
        actionLabel: canManageFacilities ? 'Go to Buildings' : 'View Buildings',
        run: () => onNavigate?.('locations'),
      },
      {
        id: 'room',
        done: hasRoom,
        title: 'Add a room & its appliances',
        detail: hasRoom ? `${rooms.length} room${rooms.length === 1 ? '' : 's'} tracked` : 'Pick from built-in AC, fan, and light presets',
        actionLabel: canManageFacilities ? 'Add a Room' : 'View Rooms',
        run: () => (canManageFacilities && hasSite ? onQuickAction?.('add-zone') : onNavigate?.('zones')),
      },
      {
        id: 'schedule',
        done: hasSchedule,
        title: 'Add a room timetable',
        detail: hasSchedule ? 'Timetables loaded for daily waste estimate' : 'Tell SyncSpace when rooms should be ON vs OFF',
        actionLabel: canManageFacilities ? 'Upload Timetables' : 'View Daily Plan',
        run: () => onNavigate?.(canManageFacilities ? 'imports' : 'performance'),
      },
      {
        id: 'explore',
        done: false,
        title: 'Try Smart Meters or Savings Calculator',
        detail: 'Test what-if savings or preview 24h–7d power predictions',
        actionLabel: 'Open Calculators',
        run: () => onNavigate?.('simulator'),
      },
    ];
  }, [sites, rooms, organization, isDemo, canManageWorkspace, canManageFacilities, onQuickAction, onNavigate]);

  const filteredGlossary = useMemo(() => {
    const q = glossaryQuery.trim().toLowerCase();
    if (!q) return GLOSSARY;
    return GLOSSARY.filter((item) => item.term.toLowerCase().includes(q) || item.plain.toLowerCase().includes(q));
  }, [glossaryQuery]);

  if (!open) return null;

  const currentStep = visibleTourSteps[stepIndex];
  const isLastStep = stepIndex === visibleTourSteps.length - 1;
  const completedCount = checklist.filter((c) => c.done).length;

  // In tour mode after step 0, show a compact floating tour card so the user can clearly see the highlighted section behind it!
  if (tab === 'tour' && stepIndex > 0) {
    return (
      <div className="ss-tour-dock-wrap" role="dialog" aria-modal="false" aria-labelledby="ss-tour-step-title">
        <div className="ss-tour-dock">
          <div className="ss-tour-dock-top">
            <span className="ss-tour-badge"><Compass size={12} /> {currentStep.badge}</span>
            <div className="ss-tour-dock-tools">
              <button type="button" className="ss-tour-switch-btn" onClick={() => setTab('guide')}>
                <BookOpen size={12} /> All Features
              </button>
              <button type="button" className="ss-icon-button" aria-label="Close tutorial" onClick={onClose}>
                <X size={16} />
              </button>
            </div>
          </div>

          <h3 id="ss-tour-step-title">{currentStep.title}</h3>
          <p className="ss-tour-sub">{currentStep.subtitle}</p>
          <p className="ss-tour-desc">{currentStep.description}</p>

          <ul className="ss-tour-bullets">
            {currentStep.howItWorks.map((item) => (
              <li key={item}><Check size={13} /><span>{item}</span></li>
            ))}
          </ul>

          <div className="ss-tour-tip">
            <Sparkles size={13} />
            <span><strong>Tip:</strong> {currentStep.tip}</span>
          </div>

          <div className="ss-tour-progress" aria-label="Tutorial progress">
            {visibleTourSteps.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                className={'ss-tour-dot' + (idx === stepIndex ? ' is-active' : idx < stepIndex ? ' is-done' : '')}
                onClick={() => setStepIndex(idx)}
                aria-label={`Go to ${s.title}`}
                title={s.title}
              />
            ))}
          </div>

          <div className="ss-tour-actions">
            <button type="button" className="ss-btn-subtle" onClick={() => setStepIndex((i) => Math.max(0, i - 1))}>
              <ArrowLeft size={14} /> Back
            </button>
            <button
              type="button"
              className="ss-btn-subtle"
              onClick={() => {
                onNavigate?.(currentStep.sectionId);
                onClose?.();
              }}
            >
              Try this section
            </button>
            {isLastStep ? (
              <button type="button" className="ss-btn-primary" onClick={() => { onComplete?.(); onClose?.(); }}>
                <CheckCircle2 size={14} /> Finish Tour
              </button>
            ) : (
              <button type="button" className="ss-btn-primary" onClick={() => setStepIndex((i) => i + 1)}>
                Next <ArrowRight size={14} />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="ss-modal-backdrop ss-tutorial-backdrop" onClick={onClose}>
      <section className="ss-tutorial-modal" role="dialog" aria-modal="true" aria-labelledby="ss-tutorial-main-title" onClick={(e) => e.stopPropagation()}>
        <header className="ss-tutorial-header">
          <div className="ss-tutorial-brand">
            <span className="ss-tutorial-mark"><Zap size={17} fill="currentColor" /></span>
            <div>
              <span className="ss-kicker"><span className="ss-kicker-dot" /> SYNCSPACE GUIDE &amp; TUTORIAL</span>
              <h2 id="ss-tutorial-main-title">
                {tab === 'tour' ? 'Welcome! Let’s walk through SyncSpace.' : 'Everything in plain English.'}
              </h2>
            </div>
          </div>
          <button type="button" className="ss-icon-button" aria-label="Close tutorial" onClick={onClose}>
            <X size={18} />
          </button>
        </header>

        <div className="ss-tutorial-tabs" role="tablist" aria-label="Guide sections">
          <button
            id="ss-tab-tour"
            type="button"
            role="tab"
            aria-selected={tab === 'tour'}
            aria-controls="ss-panel-tour"
            className={'ss-tab-pill' + (tab === 'tour' ? ' is-active' : '')}
            onClick={() => { setTab('tour'); setStepIndex(0); }}
          >
            <Play size={13} /> Interactive Page Tour (2 min)
          </button>
          <button
            id="ss-tab-guide"
            type="button"
            role="tab"
            aria-selected={tab === 'guide'}
            aria-controls="ss-panel-guide"
            className={'ss-tab-pill' + (tab === 'guide' ? ' is-active' : '')}
            onClick={() => setTab('guide')}
          >
            <BookOpen size={13} /> All Features &amp; Setup Checklist
          </button>
          <button
            id="ss-tab-glossary"
            type="button"
            role="tab"
            aria-selected={tab === 'glossary'}
            aria-controls="ss-panel-glossary"
            className={'ss-tab-pill' + (tab === 'glossary' ? ' is-active' : '')}
            onClick={() => setTab('glossary')}
          >
            <HelpCircle size={13} /> Simple Terms Glossary
          </button>
        </div>

        {tab === 'tour' && (
          <div id="ss-panel-tour" role="tabpanel" aria-labelledby="ss-tab-tour" className="ss-tutorial-welcome-body">
            <p className="ss-tutorial-lead">{currentStep.description}</p>

            <div className="ss-tutorial-basics-grid">
              <div className="ss-tutorial-basic-card">
                <Building2 size={18} />
                <strong>1. List Your Spaces</strong>
                <p>Add your buildings, rooms, and appliances like ACs, lights, or computers.</p>
              </div>
              <div className="ss-tutorial-basic-card">
                <Activity size={18} />
                <strong>2. Spot Hidden Waste</strong>
                <p>Add room timetables to see where power stays on when rooms are empty.</p>
              </div>
              <div className="ss-tutorial-basic-card">
                <ShieldAlert size={18} />
                <strong>3. Predict &amp; Save</strong>
                <p>Use Smart Meters, What-If calculators, and Bill tracking to cut costs.</p>
              </div>
            </div>

            <div className="ss-tour-tip ss-tour-tip-spaced">
              <Sparkles size={14} />
              <span><strong>How the tour works:</strong> Click &ldquo;Start Guided Tour&rdquo; below and we will scroll through each section of the app one by one and explain how to use it.</span>
            </div>

            <div className="ss-tutorial-welcome-actions">
              <button type="button" className="ss-btn-subtle" onClick={() => { onComplete?.(); onClose?.(); }}>
                Skip for now
              </button>
              <button type="button" className="ss-btn-subtle" onClick={() => setTab('guide')}>
                <BookOpen size={14} /> View All Features
              </button>
              <button type="button" className="ss-btn-primary" onClick={() => setStepIndex(1)}>
                Start Guided Tour <ArrowRight size={14} />
              </button>
            </div>
          </div>
        )}

        {tab === 'guide' && (
          <div id="ss-panel-guide" role="tabpanel" aria-labelledby="ss-tab-guide" className="ss-tutorial-scroll-body">
            <div className="ss-checklist-card">
              <div className="ss-checklist-head">
                <div>
                  <strong>First-Time Setup Checklist</strong>
                  <small>{completedCount} of {checklist.length} core steps ready{isDemo ? ' (Sample Demo loaded)' : ''}</small>
                </div>
                <button type="button" className="ss-btn-primary" onClick={() => { setTab('tour'); setStepIndex(1); }}>
                  <Play size={13} /> Take Live Tour
                </button>
              </div>
              <div className="ss-checklist-rows">
                {checklist.map((item) => (
                  <div key={item.id} className={'ss-checklist-row' + (item.done ? ' is-done' : '')}>
                    <span className="ss-checklist-check">{item.done ? <Check size={13} /> : <span />}</span>
                    <div className="ss-checklist-copy">
                      <strong>{item.title}</strong>
                      <small>{item.detail}</small>
                    </div>
                    <button
                      type="button"
                      className="ss-btn-subtle"
                      onClick={() => {
                        onClose?.();
                        item.run();
                      }}
                    >
                      {item.actionLabel} <ArrowRight size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <h3 className="ss-tutorial-subheading">Every Feature Explained</h3>
            <div className="ss-feature-guide-grid">
              {visibleFeatureCards.map((card) => {
                const Icon = card.icon;
                return (
                  <article key={card.title} className="ss-feature-guide-card">
                    <div className="ss-feature-guide-head">
                      <span className="ss-feature-guide-icon"><Icon size={16} /></span>
                      <strong>{card.title}</strong>
                    </div>
                    <p>{card.summary}</p>
                    <div className="ss-feature-guide-how">
                      <small>HOW TO USE</small>
                      <span>{card.steps}</span>
                    </div>
                    <button
                      type="button"
                      className="ss-text-action"
                      onClick={() => {
                        onClose?.();
                        onNavigate?.(card.sectionId);
                      }}
                    >
                      Jump to section <ArrowRight size={12} />
                    </button>
                  </article>
                );
              })}
            </div>
          </div>
        )}

        {tab === 'glossary' && (
          <div id="ss-panel-glossary" role="tabpanel" aria-labelledby="ss-tab-glossary" className="ss-tutorial-scroll-body">
            <div className="ss-glossary-search">
              <input
                type="search"
                value={glossaryQuery}
                onChange={(e) => setGlossaryQuery(e.target.value)}
                placeholder="Search any term (e.g. kWh, tariff, load factor, standby, EPI)..."
                aria-label="Search glossary terms"
              />
            </div>
            <div className="ss-glossary-grid">
              {filteredGlossary.map((entry) => (
                <article key={entry.term} className="ss-glossary-card">
                  <strong>{entry.term}</strong>
                  <p>{entry.plain}</p>
                </article>
              ))}
              {filteredGlossary.length === 0 && (
                <p className="ss-sg-muted">No matching term found. Try searching for "kWh", "tariff", or "standby".</p>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
