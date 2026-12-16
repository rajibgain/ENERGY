import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, ArrowDownRight, ArrowRight, ArrowUpRight, Award, BookOpen, Building2, Check,
  CheckCircle2, ChevronDown, ChevronRight, CircleDollarSign, CircleHelp,
  Clock3, Cpu, CreditCard, Download, ExternalLink, FileDown, FileText, Gauge, Leaf,
  MapPin, Mail, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Plus, RefreshCw, Search, ShieldCheck, Sliders, Sun,
  Trash2, UploadCloud, X, Zap, Users, LogOut, Copy, UserPlus,
} from 'lucide-react';
import { archiveBillRecord, createBillRecord, createInvitation, dispatchAlerts, errorMessage, fetchInvitations, fetchMembers, fetchRoomAnalysis, recordBillPayment, revokeInvitation, suspendMember, updateMember, uploadScheduleCSV } from '../services/api';
import { ELECTRICITY_DIRECTORY_SOURCES, INDIAN_STATES, STATE_ELECTRICITY_PROVIDERS } from '../data/electricityProviders';
import { DEMO_TEAM } from '../data/demoWorkspace';
import { buildScheduleProfile, resolveEffectiveTariffRate, roomEstimate } from '../utils/energyModel';
import { serializeCsv } from '../utils/csv';
import PortfolioMap from './PortfolioMap';
import EnergyAdvisor from './EnergyAdvisor';
import ScenarioTools from './ScenarioTools';
import ModeledVsMeasuredChart from './ModeledVsMeasuredChart';
import TaskManager from './TaskManager';
import BillAnalyticsView from './BillAnalyticsView';
import SmartGridLab from './SmartGridLab';
import OnboardingTutorial from './OnboardingTutorial';
const ZoneBenchmarkingModal = lazy(() => import('./ZoneBenchmarkingModal'));

const NAV = [
  { id: 'overview', label: 'Overview', number: '01', icon: Gauge },
  { id: 'locations', label: 'Buildings & Map', number: '02', icon: MapPin },
  { id: 'performance', label: 'Daily Power Plan', number: '03', icon: Activity },
  { id: 'measured-analytics', label: 'Estimated vs Actual', number: '04', icon: Zap },
  { id: 'smart-grid', label: 'Smart Meters & Alerts', number: '05', icon: Cpu },
  { id: 'tasks', label: 'Saving Tasks', number: '06', icon: CheckCircle2 },
  { id: 'simulator', label: 'Savings Calculator', number: '07', icon: Sliders },
  { id: 'zones', label: 'Rooms & Efficiency', number: '08', icon: Building2 },
  { id: 'imports', label: 'Upload Timetables', number: '09', icon: UploadCloud },
  { id: 'bills', label: 'Electricity Bills', number: '10', icon: CircleDollarSign },
];
const MOBILE_PRIMARY_NAV = [
  { id: 'overview', label: 'Home', icon: Zap },
  { id: 'locations', label: 'Buildings', icon: MapPin },
  { id: 'performance', label: 'Power', icon: Activity },
  { id: 'zones', label: 'Rooms', icon: Building2 },
  { id: 'bills', label: 'Bills', icon: CircleDollarSign },
];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const ORGANIZATION_TYPES = ['Company', 'Office', 'Education', 'Healthcare', 'Manufacturing', 'Retail', 'Hospitality', 'Logistics', 'Property portfolio', 'Public sector', 'Nonprofit', 'Other'];
let demoBillSequence = 0;
let applianceRowSeq = 1;
const makeApplianceRow = () => ({ _key: `app-${applianceRowSeq++}`, name: '', quantity: '1', power_watts: '', load_factor: '1', standby_watts: '0' });
const localIsoDate = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};
function number(value, digits = 1) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '—';
}

function makeLine(points, valueKey, chart) {
  const { left, top, width, height, max } = chart;
  return points.map((point, index) => {
    const x = left + (index / (points.length - 1)) * width;
    const y = top + height - (point[valueKey] / max) * height;
    return (index === 0 ? 'M' : 'L') + x.toFixed(1) + ',' + y.toFixed(1);
  }).join(' ');
}

function downloadCsv(filename, rows) {
  const csv = serializeCsv(rows);
  const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function ScheduleChart({ profile, mode, onModeChange }) {
  const [hover, setHover] = useState(null);
  const chart = { left: 48, top: 18, width: 642, height: 166, max: Math.max(1, profile.capacity) };
  const line = makeLine(profile.points, 'load', chart);
  const area = line + ' L' + (chart.left + chart.width) + ',' + (chart.top + chart.height) + ' L' + chart.left + ',' + (chart.top + chart.height) + ' Z';
  const yFor = (value) => chart.top + chart.height - (value / chart.max) * chart.height;

  const handlePointer = (event) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const viewX = ((event.clientX - bounds.left) / bounds.width) * 720;
    const selected = Math.max(0, Math.min(24, Math.round(((viewX - chart.left) / chart.width) * 24)));
    setHover(selected);
  };

  return (
    <section className="ss-card ss-profile" id="performance" data-section>
      <div className="ss-card-heading">
        <div>
          <div className="ss-kicker"><span className="ss-kicker-dot" /> DAILY POWER PLAN</div>
          <h2>Hourly Power Usage (Planned)</h2>
          <p>Shows how much electricity your rooms are scheduled to use hour by hour.</p>
        </div>
        <label className="ss-select-wrap" aria-label="Profile time period">
          <select value={mode} onChange={(event) => { onModeChange(event.target.value); setHover(null); }}>
            <option value="today">Today</option>
            <option value="week">Week average</option>
          </select>
          <ChevronDown size={14} aria-hidden="true" />
        </label>
      </div>
      {!profile.hasSchedules ? (
        <div className="ss-chart-empty">
          <div className="ss-empty-mark"><Activity size={21} /></div>
          <strong>Add room timetables to see your hourly chart.</strong>
          <span>Set when rooms are open and closed so we can show expected power use each hour.</span>
        </div>
      ) : (
        <>
          <div className="ss-chart-wrap" onPointerMove={handlePointer} onPointerLeave={() => setHover(null)}>
            <svg className="ss-chart" viewBox="0 0 720 224" role="img" aria-label="Estimated scheduled electrical load across the day">
              <defs>
                <linearGradient id="ss-load-fill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="#a7d65c" stopOpacity=".28" />
                  <stop offset="100%" stopColor="#a7d65c" stopOpacity="0" />
                </linearGradient>
              </defs>
              {[0, 1, 2, 3].map((step) => {
                const value = (profile.capacity * step) / 3;
                const y = yFor(value);
                return <g key={step}><line x1={chart.left} x2={chart.left + chart.width} y1={y} y2={y} className="ss-grid-line" /><text x="0" y={y + 4} className="ss-axis-label">{number(value, 0)} kW</text></g>;
              })}
              <path d={area} fill="url(#ss-load-fill)" />
              <line x1={chart.left} x2={chart.left + chart.width} y1={yFor(profile.capacity)} y2={yFor(profile.capacity)} className="ss-capacity-line" />
              <path d={line} className="ss-load-line" />
              {profile.points.map((point, index) => {
                if (index % 2 !== 0 && index !== 24) return null;
                const x = chart.left + (index / 24) * chart.width;
                const y = yFor(point.load);
                return <circle key={point.hour} cx={x} cy={y} r={hover === index ? 5 : 2.6} className="ss-chart-point"><title>{String(index).padStart(2, '0')}:00 — {number(point.load, 1)} kW scheduled</title></circle>;
              })}
              {[0, 6, 12, 18, 24].map((hour) => <text key={hour} x={chart.left + (hour / 24) * chart.width} y="218" textAnchor={hour === 0 ? 'start' : hour === 24 ? 'end' : 'middle'} className="ss-axis-label" aria-hidden="true">{String(hour).padStart(2, '0')}:00</text>)}
              {hover != null && <line x1={chart.left + (hover / 24) * chart.width} x2={chart.left + (hover / 24) * chart.width} y1={chart.top} y2={chart.top + chart.height} className="ss-hover-line" />}
            </svg>
            {hover != null && <div className="ss-chart-readout"><span>{String(hover).padStart(2, '0')}:00</span><strong>{number(profile.points[hover].load, 2)} kW</strong><small>scheduled load</small></div>}
          </div>
          <div className="ss-chart-legend"><span><i className="ss-legend-load" /> Planned usage</span><span><i className="ss-legend-capacity" /> Max equipment power</span><small>Estimated from timetables · not live meter readings</small></div>
        </>
      )}
    </section>
  );
}

function Metric({ icon: Icon, label, value, unit, detail }) {
  return (
    <article className="ss-metric ss-card">
      <div className="ss-metric-top"><span className="ss-metric-icon"><Icon size={16} strokeWidth={1.7} /></span><span className="ss-metric-label">{label}</span></div>
      <div className="ss-metric-value">{value}<span>{unit}</span></div>
      <p className="ss-metric-detail">{detail}</p>
    </article>
  );
}

export default function EnergyWorkspace({
  dashboard, rooms, billRecords, setBillRecords, sites,
  onCreateRoom, onUpdateRoom, onDeleteRoom, onDeleteBlock, onAddAppliance, onDeleteAppliance, onAddSchedule, onDeleteSchedule,
  onCreateSite, onUpdateSite, onUploadSchematic, onClearSchematic, onMoveRoom,
  isOnline, isDemo, demoResetKey = 0, isNewSignup = false, refreshing, lastUpdated, dataError, onRefresh,
  organization, onOrganizationChange, user, role, onLogout,
  applianceTemplates = [], meterSummary = null, tasks = [], setTasks, billTrends = [], forecast = null
}) {
  const canManageWorkspace = role === 'owner' || role === 'admin';
  const canManageFacilities = role !== 'staff';
  const canViewBills = role !== 'staff';
  const visibleNav = NAV.filter((item) => (item.id !== 'imports' || canManageFacilities) && (item.id !== 'bills' || canViewBills));
  const mobilePrimaryNav = MOBILE_PRIMARY_NAV.filter((item) => visibleNav.some((navItem) => navItem.id === item.id));
  const mobileMoreNav = visibleNav.filter((item) => !MOBILE_PRIMARY_NAV.some((primaryItem) => primaryItem.id === item.id));
  const [activeSection, setActiveSection] = useState('overview');
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const mobileMoreOpenRef = useRef(false);
  const [profileMode, setProfileMode] = useState('today');
  const [search, setSearch] = useState('');
  const [needsAttention, setNeedsAttention] = useState(false);
  const [methodologyOpen, setMethodologyOpen] = useState(false);
  const [selectedRoomId, setSelectedRoomId] = useState(null);
  const selectedRoom = useMemo(() => rooms.find((room) => room.id === selectedRoomId) || null, [rooms, selectedRoomId]);
  const [drawerBusy, setDrawerBusy] = useState(false);
  const [confirmDeleteRoom, setConfirmDeleteRoom] = useState(false);
  const [editingRoomMeta, setEditingRoomMeta] = useState(false);
  const [roomMetaDraft, setRoomMetaDraft] = useState({ name: '', block: '', zone_type: 'office', area_sqm: '50' });
  const [newAppliance, setNewAppliance] = useState({ name: '', quantity: '1', power_watts: '', load_factor: '1', standby_watts: '0' });
  const [newSchedule, setNewSchedule] = useState({ day_of_week: 'Monday', start_time: '09:00', end_time: '17:00' });
  const [alertsBusy, setAlertsBusy] = useState(false);
  const [benchmarkingRoom, setBenchmarkingRoom] = useState(null);
  const [roomAnalysis, setRoomAnalysis] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [importRoomId, setImportRoomId] = useState('');
  const [file, setFile] = useState(null);
  const [timetableMode, setTimetableMode] = useState('file');
  const [pastedTimetable, setPastedTimetable] = useState('');
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [toast, setToast] = useState('');
  const [organizationModal, setOrganizationModal] = useState(false);
  const [organizationDraft, setOrganizationDraft] = useState(organization);
  const [orgBusy, setOrgBusy] = useState(false);
  const [orgError, setOrgError] = useState('');
  const [zoneModal, setZoneModal] = useState(false);
  const [zoneDraft, setZoneDraft] = useState(() => ({ name: '', block: '', site_id: '', zone_type: 'office', area_sqm: '50', appliances: [makeApplianceRow()] }));
  const [zoneBusy, setZoneBusy] = useState(false);
  const [zoneError, setZoneError] = useState('');
  const [billModal, setBillModal] = useState('');
  const [billBusy, setBillBusy] = useState(false);
  const [billModalError, setBillModalError] = useState('');
  const [confirmArchiveBillId, setConfirmArchiveBillId] = useState(null);
  const [editingBill, setEditingBill] = useState(null);
  const [newBill, setNewBill] = useState({ biller: '', providerKey: '', customBiller: '', state: organization.state || 'Maharashtra', site: '', reference: '', amount: '', dueDate: '' });
  const [paymentReference, setPaymentReference] = useState('');
  const [bbpsPartner, setBbpsPartner] = useState(organization.bbpsPartner || 'Setu');
  const [paymentPortalUrl, setPaymentPortalUrl] = useState(organization.paymentPortalUrl || '');
  const [portalDraft, setPortalDraft] = useState(organization.paymentPortalUrl || '');
  const [billFilter, setBillFilter] = useState('all');
  const [teamModal, setTeamModal] = useState(false);
  const [teamLoading, setTeamLoading] = useState(false);
  const [teamMembers, setTeamMembers] = useState([]);
  const [teamInvitations, setTeamInvitations] = useState([]);
  const [confirmRemoveMemberId, setConfirmRemoveMemberId] = useState(null);
  const [inviteDraft, setInviteDraft] = useState({ email: '', role: 'staff' });
  const [inviteLink, setInviteLink] = useState('');
  const [teamError, setTeamError] = useState('');
  const [teamBusy, setTeamBusy] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [tutorialInitialTab, setTutorialInitialTab] = useState('tour');
  const tutorialAutoChecked = useRef(false);
  const fileRef = useRef(null);
  const searchInputRef = useRef(null);
  const today = useMemo(() => new Date(), []);
  const todayIso = useMemo(() => localIsoDate(), []);
  const orgTypeOptions = useMemo(() => (
    organizationDraft.type && !ORGANIZATION_TYPES.includes(organizationDraft.type)
      ? [organizationDraft.type, ...ORGANIZATION_TYPES]
      : ORGANIZATION_TYPES
  ), [organizationDraft.type]);

  const profile = useMemo(() => buildScheduleProfile(rooms, profileMode), [rooms, profileMode]);
  const rankedRooms = useMemo(() => rooms.map((room) => ({ ...room, estimate: roomEstimate(room, organization.tariffRate, organization.carbonFactor, organization.operatingHours) })).sort((a, b) => b.estimate.wasteKwh - a.estimate.wasteKwh), [rooms, organization]);
  const actionOpportunities = rankedRooms.filter((room) => room.estimate.wasteKwh > 0).slice(0, 3);
  const filteredRooms = useMemo(() => rooms.filter((room) => {
    const matchesText = (room.name + ' ' + room.block).toLowerCase().includes(search.trim().toLowerCase());
    const hasGap = roomEstimate(room, organization.tariffRate, organization.carbonFactor, organization.operatingHours).idleHours > 0 || !(room.schedules || []).length;
    return matchesText && (!needsAttention || hasGap);
  }), [rooms, search, needsAttention, organization]);
  const score = Number(dashboard?.campus_efficiency_score || 0);
  const hasFacilityData = rooms.length > 0;
  const scoreAngle = Math.max(0, Math.min(100, score)) * 3.6;
  const dueBills = billRecords.filter((bill) => bill.status === 'due');
  const dueTotal = dueBills.reduce((total, bill) => total + Number(bill.amount || 0), 0);
  const visibleBills = billRecords.filter((bill) => billFilter === 'all' || (billFilter === 'archived' ? bill.status === 'void' : bill.status === billFilter)).sort((a, b) => String(b.dueDate).localeCompare(String(a.dueDate)));
  const stateProviders = STATE_ELECTRICITY_PROVIDERS[newBill.state] || [];
  const selectedProvider = stateProviders.find((provider) => provider.id === newBill.providerKey);

  useEffect(() => {
    if (tutorialAutoChecked.current) return undefined;
    const key = `syncspace_tutorial_seen_${isDemo ? 'demo' : (user?.id || user?.email || 'user')}`;
    const alreadySeen = window.localStorage.getItem(key) === '1';
    if (isNewSignup || (!alreadySeen && !isDemo)) {
      const timer = window.setTimeout(() => {
        tutorialAutoChecked.current = true;
        setTutorialInitialTab('tour');
        setTutorialOpen(true);
      }, 250);
      return () => window.clearTimeout(timer);
    }
    tutorialAutoChecked.current = true;
    return undefined;
  }, [isNewSignup, isDemo, user?.id, user?.email]);

  const markTutorialSeen = () => {
    const key = `syncspace_tutorial_seen_${isDemo ? 'demo' : (user?.id || user?.email || 'user')}`;
    try { window.localStorage.setItem(key, '1'); } catch { /* ignore storage errors */ }
  };

  const openTutorial = (nextTab = 'tour') => {
    setTutorialInitialTab(nextTab);
    setTutorialOpen(true);
  };

  const closeTutorial = () => {
    markTutorialSeen();
    setTutorialOpen(false);
  };

  useEffect(() => {
    const sections = NAV.map(({ id }) => document.getElementById(id)).filter(Boolean);
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
      if (visible) setActiveSection(visible.target.id);
    }, { rootMargin: '-15% 0px -45% 0px', threshold: [0, 0.1, 0.25, 0.5] });
    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(''), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    mobileMoreOpenRef.current = mobileMoreOpen;
  }, [mobileMoreOpen]);

  useEffect(() => {
    const handleShortcut = (event) => {
      const tag = event.target?.tagName?.toLowerCase();
      if (event.key === '/' && !event.metaKey && !event.ctrlKey && !['input', 'textarea', 'select'].includes(tag)) {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
      if (event.key === 'Escape') {
        if (mobileMoreOpenRef.current) setMobileMoreOpen(false);
        if (selectedRoom && !drawerBusy) {
          setSelectedRoomId(null);
          setRoomAnalysis(null);
          setEditingRoomMeta(false);
          setConfirmDeleteRoom(false);
        }
        if (!orgBusy) setOrganizationModal(false);
        if (!zoneBusy) setZoneModal(false);
        if (!teamBusy) setTeamModal(false);
        if (!billBusy) setBillModal('');
        setMethodologyOpen(false);
        setBenchmarkingRoom(null);
      }
    };
    document.addEventListener('keydown', handleShortcut);
    return () => document.removeEventListener('keydown', handleShortcut);
  }, [selectedRoom, drawerBusy, orgBusy, zoneBusy, teamBusy, billBusy]);

  const goToSection = (id) => {
    setMobileMoreOpen(false);
    setSidebarExpanded(false);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setActiveSection(id);
  };

  const openOrganizationSettings = () => {
    setOrganizationDraft(organization);
    setBbpsPartner(organization.bbpsPartner || 'Setu');
    setPaymentPortalUrl(organization.paymentPortalUrl || '');
    setPortalDraft(organization.paymentPortalUrl || '');
    setOrgError('');
    setOrganizationModal(true);
  };

  const openZoneModal = (preferredSiteId = null) => {
    if (!sites.length) {
      setToast({ text: 'Add a building first, then connect rooms to it.', isError: true });
      goToSection('locations');
      return;
    }
    const targetSiteId = (typeof preferredSiteId === 'number' || typeof preferredSiteId === 'string')
      && sites.some((site) => String(site.id) === String(preferredSiteId))
      ? String(preferredSiteId)
      : String(sites[0].id);
    setZoneDraft({
      name: '',
      block: '',
      site_id: targetSiteId,
      zone_type: 'office',
      area_sqm: '50',
      appliances: [makeApplianceRow()],
    });
    setZoneError('');
    setZoneModal(true);
  };

  const applyTemplateToAppliance = (index, templateId) => {
    const t = (applianceTemplates || []).find((item) => String(item.id) === String(templateId));
    if (!t) return;
    setZoneDraft((current) => ({
      ...current,
      appliances: current.appliances.map((app, idx) => idx === index ? {
        ...app,
        name: t.name,
        power_watts: String(t.power_watts),
        load_factor: String(t.load_factor),
        standby_watts: String(t.standby_watts),
      } : app),
    }));
  };

  const addEquipmentRow = () => setZoneDraft((current) => ({
    ...current,
    appliances: [...current.appliances, makeApplianceRow()],
  }));

  const updateEquipmentRow = (index, field, value) => setZoneDraft((current) => ({
    ...current,
    appliances: current.appliances.map((appliance, itemIndex) => itemIndex === index ? { ...appliance, [field]: value } : appliance),
  }));

  const removeEquipmentRow = (index) => setZoneDraft((current) => ({
    ...current,
    appliances: current.appliances.filter((_, itemIndex) => itemIndex !== index),
  }));

  const saveZone = async (event) => {
    event.preventDefault();
    setZoneError('');
    if (
      !zoneDraft.name.trim()
      || !zoneDraft.block.trim()
      || !zoneDraft.site_id
      || zoneDraft.appliances.some((appliance) => {
        const qty = Number(appliance.quantity || 1);
        const power = Number(appliance.power_watts);
        const lf = Number(appliance.load_factor);
        const standby = Number(appliance.standby_watts);
        return !appliance.name.trim() || !Number.isFinite(qty) || qty < 1 || qty > 500 || !(power > 0) || lf < 0.05 || lf > 1 || standby < 0 || standby > power * lf;
      })
    ) {
      setZoneError('Add valid equipment data (Qty >= 1, Power > 0, Avg. Usage 0.05–1, and Idle Power <= active power).');
      return;
    }
    setZoneBusy(true);
    try {
      await onCreateRoom({
        name: zoneDraft.name.trim(),
        block: zoneDraft.block.trim(),
        site_id: Number(zoneDraft.site_id),
        zone_type: zoneDraft.zone_type || 'office',
        area_sqm: zoneDraft.area_sqm ? Number(zoneDraft.area_sqm) : 50,
        appliances: zoneDraft.appliances.map((appliance) => {
          const qty = Math.max(1, Math.round(Number(appliance.quantity || 1)));
          const baseName = appliance.name.trim();
          return {
            name: qty > 1 ? `${qty}× ${baseName}` : baseName,
            power_watts: Number(appliance.power_watts) * qty,
            load_factor: Number(appliance.load_factor),
            standby_watts: Number(appliance.standby_watts) * qty,
          };
        }),
      });
      if (!isDemo) await onRefresh();
      setZoneModal(false);
      setToast({ text: 'Room added. Import its timetable to calculate energy estimates.', isError: false });
    } catch (error) {
      setZoneError(errorMessage(error, 'Could not create this room. Please try again.'));
    } finally {
      setZoneBusy(false);
    }
  };

  const exportRooms = () => {
    const rows = [['Zone', 'Building', 'Rated capacity (kW)', 'Active load (kW)', 'Standby load (kW)', 'Scheduled hours/day', `Idle hours (${organization.operatingHours}h baseline)`, 'Modeled energy (kWh/day)', 'Estimated gap (kWh/day)', `Estimated cost (INR/day at ${organization.tariffRate}/kWh)`, 'Estimated carbon (kg/day)']];
    for (const room of rooms) {
      const estimate = roomEstimate(room, organization.tariffRate, organization.carbonFactor, organization.operatingHours);
      rows.push([room.name, room.block, number(estimate.connectedKw, 2), number(estimate.activeLoadKw, 2), number(estimate.standbyLoadKw, 2), number(estimate.scheduledHours, 2), number(estimate.idleHours, 2), number(estimate.modeledEnergyKwh, 2), number(estimate.wasteKwh, 2), number(estimate.cost, 2), number(estimate.carbon, 2)]);
    }
    downloadCsv('syncspace-energy-estimates.csv', rows);
    setToast('Energy estimates exported.');
  };

  const exportPortfolioReport = () => {
    const rows = [
      ['SyncSpace portfolio energy report'],
      ['Organization', organization.name],
      ['Generated at (UTC)', new Date().toISOString()],
      ['Tariff mode', organization.tariffMode === 'time_of_use' ? 'Time of use · blended duration-weighted estimate' : 'Flat'],
      ['Flat tariff (INR/kWh)', organization.flatTariffRate],
      ...(organization.tariffMode === 'time_of_use' ? [
        ['Peak rate (INR/kWh)', organization.peakTariffRate],
        ['Off-peak rate (INR/kWh)', organization.offpeakTariffRate],
        ['Peak time window', `${String(organization.peakStartTime).slice(0, 5)}–${String(organization.peakEndTime).slice(0, 5)}`],
      ] : []),
      ['Effective tariff (INR/kWh)', number(organization.tariffRate, 2)],
      ['Grid emissions factor (kg CO2e/kWh)', organization.carbonFactor],
      ['Daily operating baseline (hours)', organization.operatingHours],
      [],
      ['Portfolio totals'],
      ['Zones analyzed', rooms.length],
      ['Estimated idle-time gap (kWh/day)', dashboard?.campus_wasted_energy_kwh ?? 0],
      ['Estimated gap cost (INR/day)', dashboard?.campus_financial_loss_inr ?? 0],
      ['Estimated gap emissions (kg CO2e/day)', dashboard?.campus_carbon_footprint_kg ?? 0],
      ['Schedule coverage score (%)', dashboard?.campus_efficiency_score ?? 0],
      [],
      ['Top 3 zones by modeled daily gap'],
      ['Rank', 'Zone', 'Building', 'Estimated gap (kWh/day)', 'Estimated cost (INR/day)', 'Estimated emissions (kg CO2e/day)'],
    ];
    if (!rankedRooms.length) rows.push(['', 'No zones to rank']);
    else rankedRooms.slice(0, 3).forEach((room, index) => rows.push([index + 1, room.name, room.block, number(room.estimate.wasteKwh, 2), number(room.estimate.cost, 2), number(room.estimate.carbon, 2)]));
    rows.push([], ['Zone estimates'], ['Zone', 'Building', 'Rated capacity (kW)', 'Active load (kW)', 'Standby load (kW)', 'Scheduled hours/day', 'Idle hours/day', 'Modeled energy (kWh/day)', 'Estimated gap (kWh/day)', 'Estimated cost (INR/day)', 'Estimated emissions (kg CO2e/day)']);
    for (const room of rankedRooms) {
      const estimate = room.estimate;
      rows.push([room.name, room.block, number(estimate.connectedKw, 2), number(estimate.activeLoadKw, 2), number(estimate.standbyLoadKw, 2), number(estimate.scheduledHours, 2), number(estimate.idleHours, 2), number(estimate.modeledEnergyKwh, 2), number(estimate.wasteKwh, 2), number(estimate.cost, 2), number(estimate.carbon, 2)]);
    }
    downloadCsv('syncspace-portfolio-report.csv', rows);
    setToast('Portfolio report CSV exported.');
  };

  const downloadTemplate = () => {
    downloadCsv('syncspace-schedule-template.csv', [['day_of_week', 'start_time', 'end_time'], ['Monday', '09:00', '11:00'], ['Wednesday', '13:00', '15:00']]);
    setToast('Schedule template downloaded.');
  };

  const acceptFile = async (nextFile) => {
    if (!nextFile) return;
    if (!/\.(csv|tsv|txt|json|ics|xlsx)$/i.test(nextFile.name)) {
      setFile(null);
      setToast({ text: 'Supported timetable formats: CSV, TSV, TXT, JSON, ICS, or XLSX.', isError: true });
      return;
    }
    if (nextFile.size > 10 * 1024 * 1024) {
      setFile(null);
      setToast({ text: 'This file is larger than 10 MB. Choose a smaller timetable file.', isError: true });
      return;
    }
    setFile(nextFile);
  };

  const submitSchedule = async (event) => {
    event.preventDefault();
    if (isDemo) return setToast({ text: 'Timetable uploads require a signed-in account. Add individual slots inside any room instead.', isError: true });
    if (!isOnline) return setToast({ text: 'Connect the SyncSpace server before uploading a timetable.', isError: true });
    if (!importRoomId) return setToast({ text: 'Choose a room for this timetable.', isError: true });

    let uploadTarget = file;
    if (timetableMode === 'paste') {
      const text = pastedTimetable.trim();
      if (!text) return setToast({ text: 'Paste timetable text before uploading.', isError: true });
      uploadTarget = new File([text], 'pasted-timetable.txt', { type: 'text/plain' });
    } else if (!uploadTarget) {
      return setToast({ text: 'Choose a timetable file to upload.', isError: true });
    }

    setUploading(true);
    try {
      const response = await uploadScheduleCSV(importRoomId, uploadTarget);
      setToast({ text: response.message || 'Timetable added to the selected room.', isError: false });
      setFile(null);
      setPastedTimetable('');
      setImportRoomId('');
      if (fileRef.current) fileRef.current.value = '';
      await onRefresh();
    } catch (error) {
      setToast({ text: errorMessage(error, 'Upload failed. Check the timetable format and try again.'), isError: true });
    } finally {
      setUploading(false);
    }
  };

  const openRoomDrawer = (room) => {
    setSelectedRoomId(room.id);
    setRoomAnalysis(null);
    setConfirmDeleteRoom(false);
    setEditingRoomMeta(false);
    setRoomMetaDraft({
      name: room.name || '',
      block: room.block || '',
      zone_type: room.zone_type || 'office',
      area_sqm: String(room.area_sqm || 50),
    });
    setNewAppliance({ name: '', quantity: '1', power_watts: '', load_factor: '1', standby_watts: '0' });
    setNewSchedule({ day_of_week: 'Monday', start_time: '09:00', end_time: '17:00' });
  };

  const closeRoomDrawer = () => {
    if (drawerBusy) return;
    setSelectedRoomId(null);
    setRoomAnalysis(null);
    setEditingRoomMeta(false);
    setConfirmDeleteRoom(false);
  };

  const handleSaveRoomMeta = async (event) => {
    event.preventDefault();
    if (!selectedRoom || !onUpdateRoom) return;
    const areaNum = Number(roomMetaDraft.area_sqm);
    if (!roomMetaDraft.name.trim() || !roomMetaDraft.block.trim() || !(areaNum >= 1)) {
      setToast({ text: 'Enter room name, block, and an area of at least 1 m².', isError: true });
      return;
    }
    setDrawerBusy(true);
    try {
      await onUpdateRoom(selectedRoom.id, {
        name: roomMetaDraft.name.trim(),
        block: roomMetaDraft.block.trim(),
        zone_type: roomMetaDraft.zone_type,
        area_sqm: areaNum,
      });
      setRoomAnalysis(null);
      if (!isDemo) await onRefresh();
      setEditingRoomMeta(false);
      setToast({ text: 'Room details updated.', isError: false });
    } catch (error) {
      setToast({ text: errorMessage(error, 'Could not update room details.'), isError: true });
    } finally {
      setDrawerBusy(false);
    }
  };

  const handleRemoveRoom = async () => {
    if (!selectedRoom || !onDeleteRoom) return;
    setConfirmDeleteRoom(false);
    setDrawerBusy(true);
    try {
      await onDeleteRoom(selectedRoom.id);
      setSelectedRoomId(null);
      setRoomAnalysis(null);
      setEditingRoomMeta(false);
      if (!isDemo) await onRefresh();
      setToast({ text: 'Room deleted.', isError: false });
    } catch (error) {
      setToast({ text: errorMessage(error, 'Could not delete this room.'), isError: true });
    } finally {
      setDrawerBusy(false);
    }
  };

  const handleDrawerAddAppliance = async (event) => {
    event.preventDefault();
    if (!selectedRoom || !onAddAppliance) return;
    const qty = Math.max(1, Math.round(Number(newAppliance.quantity || 1)));
    const power = Number(newAppliance.power_watts);
    const lf = Number(newAppliance.load_factor);
    const standby = Number(newAppliance.standby_watts);
    if (!newAppliance.name.trim() || !Number.isFinite(qty) || qty < 1 || qty > 500 || !(power > 0) || lf < 0.05 || lf > 1 || standby < 0 || standby > power * lf) {
      setToast({ text: 'Enter valid equipment quantity, power, load factor (0.05–1), and standby watts.', isError: true });
      return;
    }
    setDrawerBusy(true);
    try {
      const baseName = newAppliance.name.trim();
      await onAddAppliance(selectedRoom.id, {
        name: qty > 1 ? `${qty}× ${baseName}` : baseName,
        power_watts: power * qty,
        load_factor: lf,
        standby_watts: standby * qty,
      });
      setNewAppliance({ name: '', quantity: '1', power_watts: '', load_factor: '1', standby_watts: '0' });
      setRoomAnalysis(null);
      if (!isDemo) await onRefresh();
      setToast({ text: 'Appliance added to room.', isError: false });
    } catch (error) {
      setToast({ text: errorMessage(error, 'Could not add appliance.'), isError: true });
    } finally {
      setDrawerBusy(false);
    }
  };

  const handleDrawerDeleteAppliance = async (applianceId) => {
    if (!selectedRoom || !onDeleteAppliance) return;
    setDrawerBusy(true);
    try {
      await onDeleteAppliance(selectedRoom.id, applianceId);
      setRoomAnalysis(null);
      if (!isDemo) await onRefresh();
      setToast({ text: 'Appliance removed.', isError: false });
    } catch (error) {
      setToast({ text: errorMessage(error, 'Could not remove appliance.'), isError: true });
    } finally {
      setDrawerBusy(false);
    }
  };

  const handleDrawerAddSchedule = async (event) => {
    event.preventDefault();
    if (!selectedRoom || !onAddSchedule) return;
    setDrawerBusy(true);
    try {
      await onAddSchedule(selectedRoom.id, newSchedule);
      setRoomAnalysis(null);
      if (!isDemo) await onRefresh();
      setToast({ text: 'Schedule slot added.', isError: false });
    } catch (error) {
      setToast({ text: errorMessage(error, error?.message || 'Could not add schedule slot.'), isError: true });
    } finally {
      setDrawerBusy(false);
    }
  };

  const handleDrawerDeleteSchedule = async (scheduleId) => {
    if (!selectedRoom || !onDeleteSchedule) return;
    setDrawerBusy(true);
    try {
      await onDeleteSchedule(selectedRoom.id, scheduleId);
      setRoomAnalysis(null);
      if (!isDemo) await onRefresh();
      setToast({ text: 'Schedule entry removed.', isError: false });
    } catch (error) {
      setToast({ text: errorMessage(error, 'Could not remove schedule entry.'), isError: true });
    } finally {
      setDrawerBusy(false);
    }
  };

  const triggerAlertsDispatch = async () => {
    if (isDemo) {
      setToast({ text: 'Email reminders are disabled in demo mode.', isError: true });
      return;
    }
    setAlertsBusy(true);
    try {
      const result = await dispatchAlerts();
      const status = result?.delivery_status;
      if (status === 'smtp_not_configured' || status === 'failed' || status === 'partial_failure') {
        setToast({ text: result.message || 'Alert emails could not be delivered.', isError: true });
      } else if (status === 'none_needed') {
        setToast({ text: result.message || 'No due bills or high-waste rooms needed alerts; 0 emails sent.', isError: false });
      } else {
        setToast({ text: result?.message || `Sent ${(result?.bill_alerts_sent || 0) + (result?.gap_alerts_sent || 0)} email alert(s).`, isError: false });
      }
    } catch (error) {
      setToast({ text: errorMessage(error, 'Could not dispatch alerts.'), isError: true });
    } finally {
      setAlertsBusy(false);
    }
  };

  const analyzeRoom = async () => {
    if (!selectedRoom) return;
    setAnalyzing(true);
    try {
      const estimate = isDemo ? roomEstimate(selectedRoom, organization.tariffRate, organization.carbonFactor, organization.operatingHours) : await fetchRoomAnalysis(selectedRoom.id, organization);
      setRoomAnalysis(estimate);
    } catch {
      setToast({ text: 'Could not calculate this room right now. Refresh and try again.', isError: true });
    } finally {
      setAnalyzing(false);
    }
  };

  const saveOrganization = async (event) => {
    event.preventDefault();
    setOrgError('');
    const next = {
      ...organizationDraft,
      name: organizationDraft.name.trim(),
      flatTariffRate: Number(organizationDraft.flatTariffRate ?? organizationDraft.tariffRate),
      peakTariffRate: Number(organizationDraft.peakTariffRate ?? organizationDraft.flatTariffRate ?? organizationDraft.tariffRate),
      offpeakTariffRate: Number(organizationDraft.offpeakTariffRate ?? organizationDraft.flatTariffRate ?? organizationDraft.tariffRate),
      peakStartTime: String(organizationDraft.peakStartTime || '17:00').slice(0, 5),
      peakEndTime: String(organizationDraft.peakEndTime || '22:00').slice(0, 5),
      carbonFactor: Number(organizationDraft.carbonFactor),
      operatingHours: Number(organizationDraft.operatingHours),
    };
    setOrgBusy(true);
    try {
      await onOrganizationChange(next);
      setOrganizationModal(false);
      setToast({ text: 'Workspace profile updated. Estimates are recalculating.', isError: false });
    } catch (error) {
      setOrgError(errorMessage(error, 'Could not update the workspace profile.'));
    } finally {
      setOrgBusy(false);
    }
  };

  const addBillRecord = async (event) => {
    event.preventDefault();
    setBillModalError('');
    const providerName = newBill.providerKey === '__other' ? newBill.customBiller.trim() : selectedProvider?.name;
    if (!providerName || !newBill.amount || Number(newBill.amount) <= 0 || !newBill.dueDate) {
      setBillModalError('Choose a provider, enter a positive amount, and choose the due date.');
      return;
    }
    setBillBusy(true);
    try {
      const payload = { ...newBill, biller: providerName, reference: newBill.reference.trim() || '—', site: newBill.site.trim() || 'Portfolio' };
      const created = isDemo
        ? { id: `demo-bill-${++demoBillSequence}`, biller: payload.biller, state: payload.state, site: payload.site, reference: payload.reference, amount: Number(payload.amount), dueDate: payload.dueDate, status: 'due', paidDate: null, paymentReference: null }
        : await createBillRecord(payload);
      setBillRecords((current) => [created, ...current]);
      setNewBill({ biller: '', providerKey: '', customBiller: '', state: organization.state || 'Maharashtra', site: '', reference: '', amount: '', dueDate: '' });
      setBillModal('');
      if (!isDemo) await onRefresh();
      setToast({ text: 'Bill record added to this organization’s ledger.', isError: false });
    } catch (error) {
      setBillModalError(errorMessage(error, 'Could not add this bill record.'));
    } finally {
      setBillBusy(false);
    }
  };

  const recordExternalPayment = async (event) => {
    event.preventDefault();
    setBillModalError('');
    if (!editingBill || !paymentReference.trim()) {
      setBillModalError('Add the transaction reference from your provider.');
      return;
    }
    setBillBusy(true);
    try {
      const updated = isDemo
        ? { ...editingBill, status: 'paid', paidDate: todayIso, paymentReference: paymentReference.trim() }
        : await recordBillPayment(editingBill.id, paymentReference.trim());
      setBillRecords((current) => current.map((bill) => bill.id === editingBill.id ? updated : bill));
      setBillModal('');
      setEditingBill(null);
      setPaymentReference('');
      if (!isDemo) await onRefresh();
      setToast({ text: 'Payment record updated. SyncSpace did not initiate the payment.', isError: false });
    } catch (error) {
      setBillModalError(errorMessage(error, 'Could not save this payment record.'));
    } finally {
      setBillBusy(false);
    }
  };

  const archiveRecord = async (bill) => {
    setConfirmArchiveBillId(null);
    setBillBusy(true);
    try {
      const updated = isDemo ? { ...bill, status: 'void' } : await archiveBillRecord(bill.id);
      setBillRecords((current) => current.map((item) => item.id === bill.id ? updated : item));
      if (!isDemo) await onRefresh();
      setToast({ text: 'Bill record archived.', isError: false });
    } catch (error) {
      setToast({ text: errorMessage(error, 'Could not archive this bill record.'), isError: true });
    } finally {
      setBillBusy(false);
    }
  };

  const exportBillRecords = () => {
    const rows = [['Provider', 'State / territory', 'Site', 'Consumer / bill reference', 'Amount (INR)', 'Due date', 'Status', 'Paid date', 'Provider transaction reference']];
    for (const bill of billRecords) rows.push([bill.biller, bill.state, bill.site, bill.reference, bill.amount, bill.dueDate, bill.status, bill.paidDate || '', bill.paymentReference || '']);
    downloadCsv('syncspace-electricity-records.csv', rows);
    setToast({ text: 'Electricity records exported.', isError: false });
  };

  const openPaymentRecord = (bill) => {
    setEditingBill(bill);
    setPaymentReference('');
    setBillModalError('');
    setBillModal('payment');
  };

  const openProviderPortal = () => {
    if (!paymentPortalUrl) {
      setPortalDraft('');
      setBillModalError('');
      setBillModal('bbps');
      return;
    }
    window.open(paymentPortalUrl, '_blank', 'noopener,noreferrer');
  };

  const saveBbpsSetup = async () => {
    setBillModalError('');
    const portal = portalDraft.trim();
    if (portal) {
      try {
        const parsed = new URL(portal);
        if (parsed.protocol !== 'https:') throw new Error('HTTPS required');
      } catch {
        setBillModalError('Enter a valid HTTPS bill-pay portal link supplied by your provider.');
        return;
      }
    }
    setBillBusy(true);
    try {
      await onOrganizationChange({ ...organization, bbpsPartner, paymentPortalUrl: portal });
      setPaymentPortalUrl(portal);
      setBillModal('');
      setToast({ text: portal ? `${bbpsPartner} portal saved for this organization.` : `${bbpsPartner} saved as the preferred partner.`, isError: false });
    } catch (error) {
      setBillModalError(errorMessage(error, 'Could not save the provider configuration.'));
    } finally {
      setBillBusy(false);
    }
  };

  const loadTeam = async () => {
    setTeamLoading(true);
    setTeamError('');
    setConfirmRemoveMemberId(null);
    if (isDemo) {
      setTeamMembers(DEMO_TEAM);
      setTeamInvitations([]);
      setTeamLoading(false);
      return;
    }
    try {
      const [members, invitations] = await Promise.all([fetchMembers(), fetchInvitations()]);
      setTeamMembers(members);
      setTeamInvitations(invitations);
    } catch (error) {
      setTeamError(errorMessage(error, 'Could not load team access.'));
    } finally {
      setTeamLoading(false);
    }
  };

  const openTeam = async () => {
    setTeamModal(true);
    setInviteLink('');
    await loadTeam();
  };

  const inviteTeamMember = async (event) => {
    event.preventDefault();
    if (isDemo) return setTeamError('Invitations are disabled in read-only Sample Demo mode.');
    setTeamBusy(true);
    setTeamError('');
    try {
      const invitation = await createInvitation(inviteDraft);
      const inviteUrl = new URL(import.meta.env.BASE_URL, window.location.origin);
      inviteUrl.hash = `invite=${encodeURIComponent(invitation.token)}`;
      const link = inviteUrl.toString();
      setInviteLink(link);
      setInviteDraft({ email: '', role: 'staff' });
      await loadTeam();
    } catch (error) {
      setTeamError(errorMessage(error, 'Could not create this invitation.'));
    } finally {
      setTeamBusy(false);
    }
  };

  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink);
      setToast({ text: 'Invitation link copied. Share it with the invited teammate.', isError: false });
    } catch {
      setToast({ text: 'Select and copy the invitation link manually.', isError: true });
    }
  };

  const changeMemberRole = async (member, nextRole) => {
    if (isDemo) return setTeamError('Role changes are disabled in read-only Sample Demo mode.');
    try {
      const changed = await updateMember(member.id, { role: nextRole });
      setTeamMembers((current) => current.map((item) => item.id === changed.id ? changed : item));
    } catch (error) {
      setTeamError(errorMessage(error, 'Could not change this role.'));
    }
  };

  const removeMember = async (member) => {
    if (isDemo) return setTeamError('Member changes are disabled in read-only Sample Demo mode.');
    setConfirmRemoveMemberId(null);
    setTeamBusy(true);
    try {
      const changed = await suspendMember(member.id);
      setTeamMembers((current) => current.map((item) => item.id === changed.id ? changed : item));
    } catch (error) {
      setTeamError(errorMessage(error, 'Could not remove this team member.'));
    } finally {
      setTeamBusy(false);
    }
  };

  const cancelInvitation = async (invitation) => {
    if (isDemo) return setTeamError('Invitation changes are disabled in read-only Sample Demo mode.');
    try {
      await revokeInvitation(invitation.id);
      setTeamInvitations((current) => current.filter((item) => item.id !== invitation.id));
    } catch (error) {
      setTeamError(errorMessage(error, 'Could not revoke this invitation.'));
    }
  };

  return (
    <div className="ss-app">
      {sidebarExpanded && <div className="ss-sidebar-backdrop" aria-hidden="true" onClick={() => setSidebarExpanded(false)} />}
      <aside className={'ss-sidebar' + (sidebarExpanded ? ' is-expanded' : '')}>
        <div className="ss-sidebar-head">
          <button className="ss-brand" onClick={() => goToSection('overview')} aria-label="SyncSpace home">
            <span className="ss-brand-mark"><Zap size={17} fill="currentColor" /></span>
            <span className="ss-brand-copy"><strong>syncspace</strong><small>Energy intelligence</small></span>
          </button>
          <button
            type="button"
            className="ss-sidebar-toggle"
            onClick={() => setSidebarExpanded((open) => !open)}
            aria-label={sidebarExpanded ? 'Collapse navigation sidebar' : 'Expand navigation sidebar'}
            title={sidebarExpanded ? 'Collapse sidebar' : 'Expand sidebar'}
          >
            {sidebarExpanded ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
          </button>
        </div>
        <div className="ss-side-label">WORKSPACE</div>
        <nav className="ss-navigation" aria-label="Main navigation">
          {visibleNav.map((item) => {
            const NavIcon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className={'ss-nav-item' + (activeSection === item.id ? ' is-active' : '')}
                onClick={() => goToSection(item.id)}
                aria-current={activeSection === item.id ? 'page' : undefined}
                aria-label={item.label}
                title={item.label}
                data-label={item.label}
              >
                <span className="ss-nav-icon"><NavIcon size={16} strokeWidth={1.8} aria-hidden="true" /></span>
                <span className="ss-nav-number">{item.number}</span>
                <span className="ss-nav-label">{item.label}</span>
                <ChevronRight size={14} className="ss-nav-chevron" aria-hidden="true" />
              </button>
            );
          })}
        </nav>
        <div className="ss-sidebar-bottom">
          <div className="ss-mission-card">
            <span className="ss-mission-icon"><BookOpen size={14} /></span>
            <span className="ss-side-label">WORKSPACE GUIDE</span>
            <p>Setup steps &amp; calculation formulas.</p>
            <div className="ss-mission-actions">
              <button type="button" className="ss-mission-method" onClick={() => openTutorial('tour')}>Start tutorial <ArrowRight size={12} /></button>
              <button type="button" className="ss-mission-method" onClick={() => setMethodologyOpen(true)}>How math works <ArrowRight size={12} /></button>
            </div>
          </div>
          <button
            type="button"
            className="ss-profile-chip"
            onClick={() => canManageWorkspace && openOrganizationSettings()}
            aria-label={canManageWorkspace ? 'Open workspace settings' : 'Your account'}
            disabled={!canManageWorkspace}
          >
            <span className="ss-avatar">{user.full_name.charAt(0).toUpperCase()}</span>
            <span><strong>{user.full_name}</strong><small>{role} · {organization.name}</small></span>
            {canManageWorkspace && <Sliders size={14} aria-hidden="true" />}
          </button>
        </div>
      </aside>

      <main className="ss-main">
        <header className="ss-topbar">
          <div className="ss-breadcrumb">
            <strong>{organization.name}</strong>
            <span className="ss-breadcrumb-sep">/</span>
            <span>Workspace summary</span>
          </div>
          <div className="ss-topbar-right">
            <button type="button" className="ss-org-switch" onClick={() => openTutorial('tour')} aria-label="Tutorial and Guide" title="Open guided walkthrough and glossary"><BookOpen size={14} /><span>Tutorial &amp; Guide</span></button>
            <button type="button" className="ss-org-switch" onClick={exportPortfolioReport} aria-label="Export portfolio report CSV" title="Export portfolio report CSV"><Download size={14} /><span>Export CSV</span></button>
            {canManageWorkspace && <button type="button" className="ss-org-switch" onClick={openOrganizationSettings} aria-label="Workspace settings" title="Workspace settings"><Building2 size={14} /><span>Settings</span></button>}
            {canManageWorkspace && <button type="button" className="ss-org-switch" onClick={openTeam} aria-label="Manage team" title="Manage team members"><Users size={14} /><span>Team</span></button>}
            <span className={'ss-connection' + (isOnline ? ' is-online' : '') + (isDemo ? ' is-demo' : '')}><i />{isDemo ? 'SAMPLE DEMO' : isOnline ? 'Connected' : refreshing ? 'Connecting…' : 'Offline'}</span>
            <span className="ss-topbar-divider" />
            <span className="ss-topbar-date">{today.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
            <button type="button" className="ss-logout-button" onClick={onLogout} aria-label="Sign out" title="Sign out"><LogOut size={15} /><span>Sign out</span></button>
          </div>
        </header>

        <div className="ss-content">
          <section className="ss-hero-banner" id="overview" data-section>
            <div className="ss-hero-copy">
              <div className="ss-hero-kicker">
                <span className="ss-hero-pulse" />
                <span>{organization.type.toUpperCase()}</span>
                <span>· {organization.state.toUpperCase()}, INDIA</span>
              </div>
              <h1>See where power<br />goes, <em>simply.</em></h1>
              <p className="ss-hero-desc">Spot rooms leaving ACs or lights on after hours, monitor smart meters, and track monthly electricity bills across your sites.</p>
              <div className="ss-hero-actions">
                <button type="button" className="ss-hero-cta" onClick={() => openTutorial('tour')}>Take 2-min tour <ArrowRight size={15} /></button>
                <button type="button" className="ss-hero-link" onClick={() => goToSection('locations')}>Buildings <ArrowDownRight size={14} /></button>
                <button type="button" className="ss-hero-link" onClick={() => goToSection('smart-grid')}>Smart meters <ArrowRight size={14} /></button>
                {canViewBills && <button type="button" className="ss-hero-link" onClick={() => goToSection('bills')}>Electricity bills <ArrowRight size={14} /></button>}
              </div>
              <div className="ss-hero-meta">
                <span><i />{organization.name}</span>
                <span>
                  {refreshing ? 'Refreshing…' : lastUpdated ? 'Updated ' + lastUpdated.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : 'Based on room timetables'}
                  <button type="button" onClick={onRefresh} disabled={refreshing} aria-label="Refresh workspace data" title="Refresh workspace data" className="ss-cinematic-refresh">
                    <RefreshCw size={12} className={refreshing ? 'ss-spin' : ''} />
                  </button>
                </span>
              </div>
            </div>

            <div className="ss-hero-snapshot" aria-label="Workspace snapshot">
              <div className="ss-snapshot-item">
                <small>BUILDINGS</small>
                <strong>{sites.length}</strong>
                <span>active sites</span>
              </div>
              <div className="ss-snapshot-item">
                <small>TRACKED ROOMS</small>
                <strong>{rooms.length}</strong>
                <span>monitored spaces</span>
              </div>
              <div className="ss-snapshot-item">
                <small>ELECTRICITY RATE</small>
                <strong>₹{number(organization.tariffRate, 2)}</strong>
                <span>{organization.tariffMode === 'time_of_use' ? 'ToU weighted / unit' : 'flat rate / unit'}</span>
              </div>
              <div className="ss-snapshot-item">
                <small>OPEN HOURS / DAY</small>
                <strong>{organization.operatingHours}h</strong>
                <span>daily schedule target</span>
              </div>
            </div>
          </section>

          {isDemo && <div className="ss-demo-note"><span className="ss-demo-icon"><CircleHelp size={15} /></span><span><strong>Sample Demo Mode</strong> — Explore sample buildings, rooms, bills, smart meters, and calculators. Want a quick walkthrough? <button type="button" className="ss-inline-link" onClick={() => openTutorial('tour')}>Take the 2-min tour</button>.</span><button type="button" onClick={onRefresh}>Reset sample <RefreshCw size={12} /></button></div>}
          {!isDemo && rooms.length === 0 && <div className="ss-demo-note"><span className="ss-demo-icon"><BookOpen size={15} /></span><span><strong>First time here?</strong> Start by adding a building, adding a room with its appliances, and uploading a timetable. <button type="button" className="ss-inline-link" onClick={() => openTutorial('guide')}>Open Setup Checklist &amp; Tutorial</button></span></div>}
          {dataError && <div className="ss-data-error" role="status"><span>{dataError}</span><button type="button" onClick={onRefresh} disabled={refreshing}>{refreshing ? 'Refreshing…' : 'Refresh data'}</button></div>}

          <section className="ss-metrics" aria-label="Organization energy estimates">
            <article className="ss-primary-metric">
              <div className="ss-primary-content">
                <div className="ss-primary-label">
                  <span className="ss-primary-mark"><Activity size={15} /></span>
                  <span>ESTIMATED DAILY WASTE</span>
                  <button type="button" className="ss-metric-help" onClick={() => setMethodologyOpen(true)} aria-label="How this number is calculated" title="How this is calculated"><CircleHelp size={14} /></button>
                </div>
                <div className="ss-primary-number">{hasFacilityData ? number(dashboard?.campus_wasted_energy_kwh, 1) : '—'}<span>{hasFacilityData ? 'units (kWh)' : ''}</span></div>
                <div className="ss-primary-foot"><span>{hasFacilityData ? 'Power used during empty hours (from your timetables)' : 'Add rooms & appliances to see your estimate'}</span><span className="ss-primary-count">{rooms.length} ROOMS</span></div>
              </div>
            </article>
            <Metric icon={CircleDollarSign} label="Estimated daily cost" value={hasFacilityData ? '₹' + number(dashboard?.campus_financial_loss_inr, 0) : '—'} unit="" detail={hasFacilityData ? `Per day · at ₹${number(organization.tariffRate, 2)} per unit (kWh)` : 'Add rooms to estimate daily cost'} />
            <Metric icon={Leaf} label="Carbon footprint" value={hasFacilityData ? number(dashboard?.campus_carbon_footprint_kg, 1) : '—'} unit={hasFacilityData ? 'kg CO₂' : ''} detail={hasFacilityData ? `Daily emissions from waste · ${organization.carbonFactor} kg/unit` : 'Add rooms to estimate emissions'} />
            <article className="ss-metric ss-card ss-efficiency">
              <div className="ss-metric-top"><span className="ss-metric-icon"><ShieldCheck size={16} strokeWidth={1.7} /></span><span className="ss-metric-label">Schedule match</span></div>
              <div className="ss-efficiency-row"><div className="ss-efficiency-value">{hasFacilityData ? number(score, 0) : '—'}<span>{hasFacilityData ? '%' : ''}</span></div><div className="ss-efficiency-ring" style={{ '--ss-angle': scoreAngle + 'deg' }}><span><Check size={13} /></span></div></div>
              <p className="ss-metric-detail">{hasFacilityData ? 'Scheduled room hours vs. open building hours' : 'Add timetables to check schedule match'}</p>
            </article>
          </section>

          <PortfolioMap
            sites={sites}
            rooms={rooms}
            role={role}
            isDemo={isDemo}
            organization={organization}
            onCreateSite={onCreateSite}
            onUpdateSite={onUpdateSite}
            onUploadSchematic={onUploadSchematic}
            onClearSchematic={onClearSchematic}
            onMoveRoom={onMoveRoom}
            onSelectRoom={openRoomDrawer}
            onAddRoom={(siteId) => openZoneModal(siteId)}
            onDeleteRoom={onDeleteRoom}
            onDeleteBlock={onDeleteBlock}
          />

          <div className="ss-section-caption"><span>READ THE PATTERN</span><span>DAILY PLAN</span></div>
          <div className="ss-analysis-grid">
            <ScheduleChart profile={profile} mode={profileMode} onModeChange={setProfileMode} />
            <aside className="ss-card ss-opportunity ss-action-center">
              <div className="ss-card-heading ss-opportunity-heading"><div><div className="ss-kicker"><span className="ss-kicker-dot" /> QUICK WINS</div><h2>Best places to start.</h2></div><span className="ss-opportunity-icon"><Sun size={17} /></span></div>
              <p className="ss-opportunity-copy">Rooms likely wasting the most electricity during empty hours, ranked by daily impact.</p>
              {actionOpportunities.length ? <div className="ss-action-list">{actionOpportunities.map((room, index) => <button className="ss-action-item" key={room.id} onClick={() => { openRoomDrawer(room); goToSection('zones'); }}><span className="ss-action-rank">0{index + 1}</span><span className="ss-action-copy"><strong>Check timetable</strong><small>{room.name} · {room.block}</small></span><span className="ss-action-impact"><strong>{number(room.estimate.wasteKwh, 1)} <small>units/d</small></strong><em>₹{number(room.estimate.cost, 0)}/day</em></span><ArrowUpRight size={14} /></button>)}</div> : <div className="ss-opportunity-empty"><span className="ss-empty-mark"><Check size={19} /></span><strong>{rooms.length ? 'No wasted hours found.' : 'No rooms added yet.'}</strong><p>{rooms.length ? 'Your rooms look well-scheduled. Update timetables or appliances anytime.' : 'Add a room with its appliances, then add its opening hours to get started.'}</p>{canManageFacilities && rooms.length > 0 && <button className="ss-text-action" onClick={() => goToSection('imports')}>Upload a timetable <ArrowRight size={14} /></button>}</div>}
              <div className="ss-opportunity-foot"><span><Clock3 size={12} /> Estimated from appliances &amp; empty hours · not a live meter</span><button className="ss-methodology-link" onClick={() => setMethodologyOpen(true)}>How it works <ArrowRight size={11} /></button></div>
            </aside>
          </div>

          <ModeledVsMeasuredChart
            summary={meterSummary}
            onRefresh={onRefresh}
            isDemo={isDemo}
            canManage={canManageFacilities}
          />

          <SmartGridLab
            rooms={rooms}
            organization={organization}
            isDemo={isDemo}
            canManage={canManageFacilities}
            demoResetKey={demoResetKey}
          />

          <TaskManager
            tasks={tasks}
            setTasks={setTasks}
            rooms={rooms}
            organization={organization}
            onRefresh={onRefresh}
            isDemo={isDemo}
            canManage={canManageFacilities}
            canDelete={canManageWorkspace}
          />

          <ScenarioTools rooms={rooms} organization={organization} />

          <section id="zones" data-section className="ss-zones-section">
            <div className="ss-section-caption"><span>YOUR SPACES</span><span>ROOM INVENTORY</span></div>
            <div className="ss-zones-heading">
              <div><div className="ss-kicker"><span className="ss-kicker-dot" /> ROOMS &amp; EQUIPMENT</div><h2>Every room, <em>in view.</em></h2><p>Appliances, opening hours, and efficiency scores for each room.</p></div>
              <div className="ss-zones-heading-actions"><button type="button" className="ss-button ss-button-quiet" onClick={exportRooms}><Download size={15} /> Export CSV <ArrowRight size={14} /></button>{canManageFacilities && <button type="button" className="ss-button ss-button-primary" onClick={openZoneModal}><Plus size={15} /> Add room</button>}</div>
            </div>
            <div className="ss-card ss-zone-table-card">
              <div className="ss-zone-toolbar">
                <div className="ss-zone-count"><strong>{rooms.length.toString().padStart(2, '0')}</strong><span>rooms tracked</span></div>
                <div className="ss-zone-tools">
                  <label className="ss-search"><Search size={15} /><input ref={searchInputRef} type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find a room" aria-label="Search rooms" /><kbd>/</kbd></label>
                  <button type="button" className={'ss-filter-button' + (needsAttention ? ' is-selected' : '')} onClick={() => setNeedsAttention(!needsAttention)} aria-pressed={needsAttention}><span className="ss-filter-dot" /> Needs attention</button>
                </div>
              </div>
              {rooms.length === 0 ? <div className="ss-table-empty"><div className="ss-empty-mark"><Zap size={18} /></div><strong>No rooms added yet.</strong><p>Add your first room and pick its appliances (like ACs or lights), then add opening hours to see savings estimates.</p>{canManageFacilities && <button type="button" className="ss-text-action" onClick={openZoneModal}><Plus size={13} /> Add your first room</button>}</div> : filteredRooms.length === 0 ? <div className="ss-table-empty"><strong>No rooms match this search.</strong><p>Clear your search or filter to see all rooms.</p><button type="button" className="ss-text-action" onClick={() => { setSearch(''); setNeedsAttention(false); }}>Clear filters <X size={13} /></button></div> : <div className="ss-table-scroll"><table className="ss-zone-table"><thead><tr><th>ROOM / BUILDING</th><th>TOTAL DEVICE POWER</th><th>TIMETABLES</th><th>EST. DAILY WASTE</th><th>STATUS</th><th><span className="ss-visually-hidden">Actions</span></th></tr></thead><tbody>
                {filteredRooms.map((room, index) => {
                  const estimate = roomEstimate(room, organization.tariffRate, organization.carbonFactor, organization.operatingHours);
                  const attention = estimate.idleHours > 0 || !(room.schedules || []).length;
                  return <tr
                    key={room.id}
                    onClick={() => openRoomDrawer(room)}
                    tabIndex="0"
                    onKeyDown={(event) => {
                      if (event.target !== event.currentTarget) return;
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        openRoomDrawer(room);
                      }
                    }}
                  >
                    <td><span className="ss-table-index">{String(index + 1).padStart(2, '0')}</span><span className="ss-zone-name"><strong>{room.name}</strong><small>{room.block}</small></span></td>
                    <td><strong>{number(estimate.connectedKw, 2)} <small>kW</small></strong></td>
                    <td><span className="ss-schedule-count"><span />{(room.schedules || []).length} {(room.schedules || []).length === 1 ? 'slot' : 'slots'}</span></td>
                    <td><strong>{number(estimate.wasteKwh, 1)} <small>units</small></strong></td>
                    <td><span className={'ss-status-tag' + (attention ? ' is-attention' : '')}><i />{attention ? 'Check hours' : 'On track'}</span></td>
                    <td>
                      <div className="ss-zone-row-actions">
                        <button
                          type="button"
                          className="ss-zone-bench-btn"
                          title="Compare this room against official India (BEE / ECBC) energy targets"
                          onClick={(e) => {
                            e.stopPropagation();
                            setBenchmarkingRoom(room);
                          }}
                        >
                          <Award size={13} /> Check Efficiency
                        </button>
                        <button type="button" className="ss-row-open" aria-label={'View ' + room.name}><ArrowUpRight size={15} /></button>
                      </div>
                    </td>
                  </tr>;
                })}
              </tbody></table></div>}
              <div className="ss-table-foot"><span>Estimate uses {organization.operatingHours} open hrs/day and ₹{number(organization.tariffRate, 2)}/unit.</span><span>{canManageFacilities ? 'CLICK ANY ROOM TO EDIT' : 'CLICK ANY ROOM TO INSPECT'} <ArrowRight size={12} /></span></div>
            </div>
          </section>

          {canManageFacilities && <section id="imports" data-section className="ss-import-section">
            <div className="ss-section-caption"><span>ROOM TIMETABLES</span><span>ANY FORMAT</span></div>
            <div className="ss-import-grid">
              <div className="ss-import-intro"><div className="ss-kicker"><span className="ss-kicker-dot" /> UPLOAD SCHEDULES</div><h2>Upload room<br /><em>timetables.</em></h2><p>Upload any timetable file (.csv, .xlsx, .json, .ics, .tsv, .txt) or paste your schedule directly. SyncSpace extracts days and hours automatically.</p><button type="button" className="ss-template-link" onClick={downloadTemplate}><FileDown size={15} /> Download sample CSV <ArrowRight size={13} /></button><div className="ss-import-foot"><span><ShieldCheck size={13} /> Supports 12h/24h times, day ranges (Mon-Fri), and spreadsheet formats.</span></div></div>
              <form className="ss-card ss-upload-card" onSubmit={submitSchedule}>
                <div className="ss-upload-heading"><div><div className="ss-kicker"><span className="ss-kicker-dot" /> TIMETABLE UPLOAD</div><h3>Add a timetable</h3></div><span className="ss-upload-step">ANY FORMAT · 2 STEPS</span></div>
                <label className="ss-field-label" htmlFor="ss-zone-select">CHOOSE A ROOM</label>
                <div className="ss-room-select"><select id="ss-zone-select" value={importRoomId} onChange={(event) => setImportRoomId(event.target.value)} disabled={rooms.length === 0}><option value="">Select a room</option>{rooms.map((room) => <option key={room.id} value={room.id}>{room.name} · {room.block}</option>)}</select><ChevronDown size={15} /></div>
                <div className="ss-map-method-tabs ss-timetable-mode-tabs" role="tablist" aria-label="Timetable input method">
                  <button type="button" role="tab" aria-selected={timetableMode === 'file'} className={timetableMode === 'file' ? 'is-active' : ''} onClick={() => setTimetableMode('file')}>Upload file</button>
                  <button type="button" role="tab" aria-selected={timetableMode === 'paste'} className={timetableMode === 'paste' ? 'is-active' : ''} onClick={() => setTimetableMode('paste')}>Paste schedule text</button>
                </div>
                {timetableMode === 'file' ? (
                  <div className={'ss-dropzone' + (dragging ? ' is-dragging' : '') + (file ? ' has-file' : '')} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }} onDrop={(event) => { event.preventDefault(); setDragging(false); acceptFile(event.dataTransfer.files[0]); }}>
                    <input ref={fileRef} type="file" accept=".csv,.tsv,.txt,.json,.ics,.xlsx,text/csv,text/plain,application/json,text/calendar,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-label="Choose schedule file" onChange={(event) => acceptFile(event.target.files?.[0])} />
                    <button type="button" className="ss-dropzone-action" onClick={() => fileRef.current?.click()}><span className="ss-drop-icon">{file ? <Check size={19} /> : <UploadCloud size={20} />}</span><strong>{file ? file.name : dragging ? 'Drop your file here' : 'Drop any timetable file here'}</strong><span>{file ? number(file.size / 1024, 0) + ' KB · Ready to upload' : 'CSV, Excel (.xlsx), JSON, ICS, TSV, or TXT up to 10 MB'}</span></button>
                    {file && <button type="button" className="ss-remove-file" onClick={() => { setFile(null); if (fileRef.current) fileRef.current.value = ''; }} aria-label="Remove selected file"><X size={13} /></button>}
                  </div>
                ) : (
                  <textarea
                    className="ss-timetable-paste"
                    rows={5}
                    value={pastedTimetable}
                    onChange={(event) => setPastedTimetable(event.target.value)}
                    placeholder={'Examples:\nMon-Fri 09:00 AM - 05:00 PM\nSaturday 10:00 - 14:00\nOr paste CSV / JSON lines'}
                    aria-label="Paste timetable text"
                  />
                )}
                {!isOnline && <p className="ss-upload-offline"><span /> Timetable upload requires a signed-in account. Add individual timetable slots inside any room above.</p>}
                <div className="ss-upload-actions"><span><span className="ss-required-mark">*</span> Accepts CSV, XLSX, JSON, ICS, TSV, TXT, or pasted text</span><button className="ss-button ss-button-primary" type="submit" disabled={uploading || !isOnline || !rooms.length}>{uploading ? <><RefreshCw className="ss-spin" size={14} /> Uploading</> : <>Upload timetable <ArrowRight size={14} /></>}</button></div>
              </form>
            </div>
          </section>}

          {canViewBills && <section id="bills" data-section className="ss-bills-section">
            <div className="ss-section-caption"><span>ELECTRICITY BILLS</span><span>LEDGER &amp; PAY</span></div>
            <div className="ss-bills-heading">
              <div><div className="ss-kicker"><span className="ss-kicker-dot" /> BILLING &amp; RECORDS</div><h2>All your bills,<br /><em>in one place.</em></h2><p>Keep track of your electricity bills, due dates, and payment receipts across Indian electricity providers.</p></div>
              <div className="ss-bills-heading-actions">
                {canManageWorkspace && (
                  <button type="button" className="ss-button ss-button-quiet" onClick={triggerAlertsDispatch} disabled={alertsBusy} title="Email admins about bills due within 7 days and rooms with high daily waste">
                    <Mail size={15} /> {alertsBusy ? 'Sending…' : 'Email reminders'}
                  </button>
                )}
                <button type="button" className="ss-button ss-button-quiet" onClick={exportBillRecords}><Download size={15} /> Export bills</button>
                <button type="button" className="ss-button ss-button-primary" onClick={() => { setBillModalError(''); setBillModal('add'); }}><Plus size={15} /> Add bill record</button>
              </div>
            </div>

            <BillAnalyticsView billTrends={billTrends} forecast={forecast} />

            <div className="ss-bill-overview">
              <article className="ss-bbps-card">
                <div className="ss-bbps-card-top"><span className="ss-bbps-monogram">BB</span><span className="ss-bbps-network">ONLINE BILL PAY (BBPS)</span><span className={'ss-bbps-status' + (paymentPortalUrl ? ' is-linked' : '')}><i />{paymentPortalUrl ? 'Payment portal linked' : `${bbpsPartner} · optional setup`}</span></div>
                <div className="ss-bbps-copy"><h3>Quick link to<br /><em>pay bills online.</em></h3><p>Save your official electricity bill-pay portal link here so your team can pay bills in one click and save the receipt number.</p></div>
                <div className="ss-bbps-card-foot"><span><MapPin size={13} /> {organization.state} · India</span><button type="button" onClick={paymentPortalUrl ? openProviderPortal : canManageWorkspace ? () => { setPortalDraft(''); setBillModalError(''); setBillModal('bbps'); } : () => setToast({ text: 'Ask a workspace owner or admin to connect a bill-pay portal.', isError: true })}>{paymentPortalUrl ? <>Open bill-pay portal <ExternalLink size={13} /></> : canManageWorkspace ? <>Connect payment link <ArrowRight size={14} /></> : <>Ask an admin to connect <ArrowRight size={14} /></>}</button></div>
              </article>
              <article className="ss-bill-due-card"><div className="ss-bill-due-top"><span className="ss-bill-icon"><FileText size={16} /></span><span className="ss-bill-due-label">OPEN ELECTRICITY BILLS</span><span className="ss-bill-due-mark"><Activity size={15} /></span></div><strong>₹{number(dueTotal, 0)}</strong><p>{dueBills.length} bill{dueBills.length === 1 ? '' : 's'} marked due across this workspace</p><div className="ss-bill-due-foot"><span>Records only</span><span>External portal payments</span></div></article>
            </div>

            <div className="ss-bill-ledger ss-card">
              <div className="ss-bill-ledger-head"><div><div className="ss-kicker"><span className="ss-kicker-dot" /> ELECTRICITY LEDGER</div><h3>Provider records</h3><p>Track due amounts, settlements, and transaction references.</p></div><div className="ss-bill-filters" role="group" aria-label="Filter electricity records">{[['all', 'All'], ['due', 'Due'], ['paid', 'Paid'], ['archived', 'Archived']].map(([id, label]) => <button type="button" key={id} className={billFilter === id ? 'is-selected' : ''} onClick={() => setBillFilter(id)} aria-pressed={billFilter === id}>{label}</button>)}</div></div>
              {visibleBills.length === 0 ? <div className="ss-bill-empty"><span><CreditCard size={19} /></span><strong>No {billFilter === 'all' ? '' : billFilter + ' '}bill records yet.</strong><p>Add an electricity statement or connect a bill-pay partner after onboarding.</p><button type="button" className="ss-text-action" onClick={() => { setBillModalError(''); setBillModal('add'); }}>Add a bill record <ArrowRight size={14} /></button></div> : <div className="ss-bill-table-scroll"><table className="ss-bill-table"><thead><tr><th>PROVIDER / SITE</th><th>STATE</th><th>BILL REFERENCE</th><th>DUE DATE</th><th>AMOUNT</th><th>STATUS</th><th><span className="ss-visually-hidden">Actions</span></th></tr></thead><tbody>{visibleBills.map((bill) => {
                const isOverdue = bill.status === 'due' && String(bill.dueDate || '') < todayIso;
                const confirmingArchive = confirmArchiveBillId === bill.id;
                return (
                  <tr key={bill.id}>
                    <td><span className="ss-bill-provider-icon"><Zap size={14} /></span><span className="ss-bill-provider-name"><strong>{bill.biller}</strong><small>{bill.site}</small></span></td>
                    <td>{bill.state}</td><td><code>{bill.reference}</code></td><td>{new Date(`${bill.dueDate}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</td><td><strong>₹{number(bill.amount, 0)}</strong></td>
                    <td>{bill.status === 'paid' ? <><span className="ss-bill-status is-paid"><i />Paid</span><small className="ss-bill-paid-meta">{bill.paidDate ? new Date(`${bill.paidDate}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : 'Date not recorded'} · {bill.paymentReference || 'No transaction reference'}</small></> : bill.status === 'void' ? <span className="ss-bill-status is-archived"><i />Archived</span> : <span className={'ss-bill-status ' + (isOverdue ? 'is-overdue' : 'is-due')}><i />{isOverdue ? 'Overdue' : 'Due'}</span>}</td>
                    <td>{bill.status === 'due' ? <div className="ss-bill-actions">{paymentPortalUrl && <button type="button" className="ss-bill-row-action ss-bill-pay-action" onClick={openProviderPortal}>Pay via portal <ExternalLink size={11} /></button>}<button type="button" className="ss-bill-row-action" onClick={() => openPaymentRecord(bill)}>Record payment</button>{confirmingArchive ? <div className="ss-inline-confirm"><button type="button" className="ss-inline-confirm-danger" disabled={billBusy} onClick={() => archiveRecord(bill)}>Archive</button><button type="button" className="ss-inline-confirm-cancel" disabled={billBusy} onClick={() => setConfirmArchiveBillId(null)}>Keep</button></div> : <button type="button" className="ss-bill-remove" aria-label={'Archive ' + bill.biller + ' bill record'} title="Archive record" onClick={() => setConfirmArchiveBillId(bill.id)}><X size={12} /></button>}</div> : bill.status === 'paid' ? <div className="ss-bill-actions"><span className="ss-bill-reference-note"><CheckCircle2 size={14} /> Recorded</span>{confirmingArchive ? <div className="ss-inline-confirm"><button type="button" className="ss-inline-confirm-danger" disabled={billBusy} onClick={() => archiveRecord(bill)}>Archive</button><button type="button" className="ss-inline-confirm-cancel" disabled={billBusy} onClick={() => setConfirmArchiveBillId(null)}>Keep</button></div> : <button type="button" className="ss-bill-remove" aria-label={'Archive ' + bill.biller + ' bill record'} title="Archive record" onClick={() => setConfirmArchiveBillId(bill.id)}><X size={12} /></button>}</div> : <span className="ss-bill-reference-note">Kept for audit</span>}</td>
                  </tr>
                );
              })}</tbody></table></div>}
              <div className="ss-bill-ledger-foot"><span><ShieldCheck size={13} /> Stored in your organization workspace. Payments happen on the provider site; reconcile confirmations here.</span><button type="button" onClick={() => canManageWorkspace ? (setBillModalError(''), setBillModal('bbps')) : setToast({ text: 'Provider settings are managed by workspace owners and admins.', isError: true })}>Payment integration details <ArrowRight size={13} /></button></div>
            </div>
          </section>}

          <footer className="ss-footer"><button type="button" className="ss-brand ss-footer-brand" onClick={() => goToSection('overview')}><span className="ss-brand-mark"><Zap size={15} fill="currentColor" /></span><span><strong>syncspace</strong><small>Energy intelligence</small></span></button><span>Energy, considered.</span><span>{isDemo ? 'Sample facilities · Preview only' : 'Estimates use operating schedules and equipment ratings'}</span></footer>
        </div>
      </main>

      <nav className={'ss-mobile-nav' + (mobileMoreOpen ? ' is-more-open' : '')} aria-label="Mobile navigation" style={{ gridTemplateColumns: `repeat(${mobilePrimaryNav.length + (mobileMoreNav.length ? 1 : 0)}, minmax(0, 1fr))` }}>
        {mobileMoreOpen && <div className="ss-mobile-more-panel" id="ss-mobile-more-panel" role="group" aria-label="More workspace sections">
          {mobileMoreNav.map((item) => {
            const NavIcon = item.icon;
            return (
              <button type="button" key={item.id} onClick={() => goToSection(item.id)} className={activeSection === item.id ? 'is-active' : ''}>
                <NavIcon size={14} aria-hidden="true" />
                <strong>{item.id === 'imports' ? 'Schedule import' : item.id === 'simulator' ? 'What-if tools' : item.label}</strong>
                <ArrowRight size={13} />
              </button>
            );
          })}
        </div>}
        {mobilePrimaryNav.map(({ id, label, icon: Icon }) => <button type="button" key={id} onClick={() => goToSection(id)} className={activeSection === id ? 'is-active' : ''} aria-current={activeSection === id ? 'page' : undefined}><span className="ss-mobile-nav-icon"><Icon size={15} strokeWidth={1.7} /></span><span className="ss-mobile-nav-label">{label}</span></button>)}
        {mobileMoreNav.length > 0 && <button type="button" className={'ss-mobile-nav-more' + (mobileMoreOpen || mobileMoreNav.some((item) => item.id === activeSection) ? ' is-active' : '')} onClick={() => setMobileMoreOpen((open) => !open)} aria-expanded={mobileMoreOpen} aria-controls="ss-mobile-more-panel"><span className="ss-mobile-nav-icon"><MoreHorizontal size={16} /></span><span className="ss-mobile-nav-label">More</span></button>}
      </nav>

      {zoneModal && <div className="ss-modal-backdrop ss-form-backdrop" onClick={() => !zoneBusy && setZoneModal(false)}>
        <section className="ss-form-modal ss-zone-modal" role="dialog" aria-modal="true" aria-labelledby="ss-zone-create-title" onClick={(event) => event.stopPropagation()}>
          <div className="ss-modal-heading"><span className="ss-form-modal-icon"><Zap size={17} /></span><button className="ss-icon-button" aria-label="Close add zone" disabled={zoneBusy} onClick={() => setZoneModal(false)}><X size={17} /></button></div>
          <div className="ss-modal-copy"><div className="ss-kicker"><span className="ss-kicker-dot" /> ADD ROOM</div><h2 id="ss-zone-create-title">Add a room<br /><em>&amp; its appliances.</em></h2><p>Pick the appliances inside this room so SyncSpace can estimate daily power use and savings.</p></div>
          <form className="ss-form-grid" onSubmit={saveZone}>
            <label className="ss-form-field"><span>ROOM NAME</span><input required minLength="1" maxLength="120" value={zoneDraft.name} onChange={(event) => setZoneDraft({ ...zoneDraft, name: event.target.value })} placeholder="e.g. Main Office, Classroom 2…" /></label>
            <label className="ss-form-field"><span>FLOOR / BLOCK</span><input required minLength="1" maxLength="120" value={zoneDraft.block} onChange={(event) => setZoneDraft({ ...zoneDraft, block: event.target.value })} placeholder="e.g. Ground Floor, Block A" /></label>
            <label className="ss-form-field ss-field-wide"><span>BUILDING / LOCATION</span><select required value={zoneDraft.site_id} onChange={(event) => setZoneDraft({ ...zoneDraft, site_id: event.target.value })}>{sites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}</select></label>
            <label className="ss-form-field"><span>ROOM TYPE</span>
              <select value={zoneDraft.zone_type || 'office'} onChange={(event) => setZoneDraft({ ...zoneDraft, zone_type: event.target.value })}>
                <option value="office">Office</option>
                <option value="classroom">Classroom / Lecture Hall</option>
                <option value="lab">Lab / Workshop</option>
                <option value="education">School / College Room</option>
                <option value="it_datacenter">Server / IT Room</option>
                <option value="hospital">Clinic / Hospital</option>
                <option value="hotel">Hotel / Guest Room</option>
                <option value="retail">Shop / Retail</option>
                <option value="warehouse">Storage / Warehouse</option>
                <option value="general">General Room</option>
              </select>
            </label>
            <label className="ss-form-field"><span>ROOM SIZE (m² / sq. meters)</span>
              <input type="number" min="1" max="100000" step="any" required value={zoneDraft.area_sqm} onChange={(event) => setZoneDraft({ ...zoneDraft, area_sqm: event.target.value })} placeholder="50" />
            </label>
            <div className="ss-zone-equipment ss-field-wide">
              <div className="ss-zone-equipment-head"><span>APPLIANCES IN THIS ROOM ({zoneDraft.appliances.length})</span><button type="button" disabled={zoneDraft.appliances.length >= 50} onClick={addEquipmentRow}><Plus size={12} /> Add appliance</button></div>
              {zoneDraft.appliances.map((appliance, index) => <div className="ss-zone-equipment-row" key={appliance._key || index}>
                {applianceTemplates && applianceTemplates.length > 0 && (
                  <label className="ss-form-field ss-field-wide ss-zone-preset-field">
                    <span>QUICK-PICK A COMMON APPLIANCE (OPTIONAL)</span>
                    <select value="" onChange={(e) => { applyTemplateToAppliance(index, e.target.value); }}>
                      <option value="" disabled>Choose a preset (AC, fan, light, computer)...</option>
                      {applianceTemplates.map((t) => (
                        <option key={t.id} value={t.id}>{t.name} ({t.power_watts}W)</option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="ss-form-field"><span>{index === 0 ? 'APPLIANCE NAME' : `APPLIANCE ${index + 1}`}</span><input required minLength="1" maxLength="120" value={appliance.name} onChange={(event) => updateEquipmentRow(index, 'name', event.target.value)} placeholder="e.g. Split AC" /></label>
                <label className="ss-form-field"><span>QTY</span><input type="number" required min="1" max="500" step="1" value={appliance.quantity ?? '1'} onChange={(event) => updateEquipmentRow(index, 'quantity', event.target.value)} title="Number of identical units in this room" /></label>
                <label className="ss-form-field"><span>POWER (W EACH)</span><input type="number" required min="0.01" max="10000000" step="any" value={appliance.power_watts} onChange={(event) => updateEquipmentRow(index, 'power_watts', event.target.value)} placeholder="1500" /></label>
                <label className="ss-form-field"><span>AVG. USAGE</span><input type="number" required min="0.05" max="1" step="0.05" value={appliance.load_factor} onChange={(event) => updateEquipmentRow(index, 'load_factor', event.target.value)} title="1.0 = runs at full power non-stop; 0.6 = cycles on and off like an AC" /></label>
                <label className="ss-form-field"><span>IDLE (W)</span><input type="number" required min="0" max="10000000" step="any" value={appliance.standby_watts} onChange={(event) => updateEquipmentRow(index, 'standby_watts', event.target.value)} title="Small power used when plugged in / sleeping (usually 0–20 W)" /></label>
                {zoneDraft.appliances.length > 1 && <button type="button" className="ss-zone-equipment-remove" aria-label={`Remove appliance ${index + 1}`} onClick={() => removeEquipmentRow(index)}><X size={14} /></button>}
              </div>)}
              {zoneDraft.appliances.length < 50 && (
                <button type="button" className="ss-btn-subtle ss-add-more-appliance-btn" onClick={addEquipmentRow}><Plus size={13} /> Add another appliance to this room</button>
              )}
            </div>
            {zoneError && <div className="ss-auth-error ss-field-wide" role="alert">{zoneError}</div>}
            <div className="ss-form-note ss-field-wide"><Activity size={14} /> <strong>Quick tip:</strong> &ldquo;Avg. Usage&rdquo; is 1.0 for lights/fans that stay steady, or ~0.6 for ACs that cycle on and off. Leave Idle Power at 0 if unsure.</div>
            <div className="ss-form-actions ss-field-wide"><button type="button" className="ss-button ss-button-quiet" disabled={zoneBusy} onClick={() => setZoneModal(false)}>Cancel</button><button type="submit" className="ss-button ss-button-primary" disabled={zoneBusy}>{zoneBusy ? 'Saving…' : 'Save room'} <ArrowRight size={14} /></button></div>
          </form>
        </section>
      </div>}

      {organizationModal && <div className="ss-modal-backdrop ss-form-backdrop" onClick={() => !orgBusy && setOrganizationModal(false)}>
        <section className="ss-form-modal" role="dialog" aria-modal="true" aria-labelledby="ss-org-modal-title" onClick={(event) => event.stopPropagation()}>
          <div className="ss-modal-heading"><span className="ss-form-modal-icon"><Building2 size={17} /></span><button type="button" className="ss-icon-button" aria-label="Close workspace settings" disabled={orgBusy} onClick={() => setOrganizationModal(false)}><X size={17} /></button></div>
          <div className="ss-modal-copy"><div className="ss-kicker"><span className="ss-kicker-dot" /> WORKSPACE SETTINGS</div><h2 id="ss-org-modal-title">Rates &amp; open <em>hours.</em></h2><p>Set your electricity price per unit and normal daily open hours so estimates match your real bills.</p></div>
          <form className="ss-form-grid" onSubmit={saveOrganization}>
            <label className="ss-form-field ss-field-wide"><span>ORGANIZATION NAME</span><input value={organizationDraft.name} minLength="2" maxLength="120" required onChange={(event) => setOrganizationDraft({ ...organizationDraft, name: event.target.value })} placeholder="Your organization" /></label>
            <label className="ss-form-field"><span>ORGANIZATION TYPE</span><select value={organizationDraft.type} onChange={(event) => setOrganizationDraft({ ...organizationDraft, type: event.target.value })}>{orgTypeOptions.map((type) => <option key={type}>{type}</option>)}</select></label>
            <label className="ss-form-field"><span>STATE / TERRITORY</span><select value={organizationDraft.state} onChange={(event) => setOrganizationDraft({ ...organizationDraft, state: event.target.value })}>{INDIAN_STATES.map((state) => <option key={state}>{state}</option>)}</select></label>
            <label className="ss-form-field"><span>ELECTRICITY RATE TYPE</span><select value={organizationDraft.tariffMode || 'flat'} onChange={(event) => setOrganizationDraft({ ...organizationDraft, tariffMode: event.target.value })}><option value="flat">Fixed rate all day</option><option value="time_of_use">Different peak &amp; off-peak rates</option></select></label>
            <label className="ss-form-field"><span>PRICE PER UNIT (₹/kWh)</span><input type="number" min="0" max="1000" step="0.01" required value={organizationDraft.flatTariffRate ?? organizationDraft.tariffRate} onChange={(event) => setOrganizationDraft({ ...organizationDraft, flatTariffRate: event.target.value })} /></label>
            {organizationDraft.tariffMode === 'time_of_use' && <>
              <label className="ss-form-field"><span>PEAK HOUR RATE · ₹/unit</span><input type="number" min="0" max="1000" step="0.01" required value={organizationDraft.peakTariffRate} onChange={(event) => setOrganizationDraft({ ...organizationDraft, peakTariffRate: event.target.value })} /></label>
              <label className="ss-form-field"><span>OFF-PEAK RATE · ₹/unit</span><input type="number" min="0" max="1000" step="0.01" required value={organizationDraft.offpeakTariffRate} onChange={(event) => setOrganizationDraft({ ...organizationDraft, offpeakTariffRate: event.target.value })} /></label>
              <label className="ss-form-field"><span>PEAK HOURS START</span><input type="time" required value={String(organizationDraft.peakStartTime || '17:00').slice(0, 5)} onChange={(event) => setOrganizationDraft({ ...organizationDraft, peakStartTime: event.target.value })} /></label>
              <label className="ss-form-field"><span>PEAK HOURS END</span><input type="time" required value={String(organizationDraft.peakEndTime || '22:00').slice(0, 5)} onChange={(event) => setOrganizationDraft({ ...organizationDraft, peakEndTime: event.target.value })} /></label>
              <div className="ss-form-note ss-field-wide"><Activity size={14} /> Blended average rate: ₹{number(resolveEffectiveTariffRate(organizationDraft), 2)}/unit across the day.</div>
            </>}
            <label className="ss-form-field"><span>CARBON FACTOR (kg CO₂/unit)</span><input type="number" min="0" max="3" step="0.01" required value={organizationDraft.carbonFactor} onChange={(event) => setOrganizationDraft({ ...organizationDraft, carbonFactor: event.target.value })} /></label>
            <label className="ss-form-field"><span>NORMAL OPEN HOURS / DAY</span><input type="number" min="0.5" max="24" step="0.5" required value={organizationDraft.operatingHours} onChange={(event) => setOrganizationDraft({ ...organizationDraft, operatingHours: event.target.value })} /></label>
            {orgError && <div className="ss-auth-error ss-field-wide" role="alert">{orgError}</div>}
            <div className="ss-form-note ss-field-wide"><MapPin size={14} /> Check your monthly electricity bill to find your exact price per unit (₹/kWh). Default India grid carbon factor is 0.82.</div>
            <div className="ss-form-actions ss-field-wide"><button type="button" className="ss-button ss-button-quiet" disabled={orgBusy} onClick={() => setOrganizationModal(false)}>Cancel</button><button type="submit" className="ss-button ss-button-primary" disabled={orgBusy}>{orgBusy ? 'Saving…' : 'Save settings'} <ArrowRight size={14} /></button></div>
          </form>
        </section>
      </div>}

      {teamModal && <div className="ss-modal-backdrop ss-form-backdrop" onClick={() => !teamBusy && setTeamModal(false)}>
        <section className="ss-form-modal ss-team-modal" role="dialog" aria-modal="true" aria-labelledby="ss-team-title" onClick={(event) => event.stopPropagation()}>
          <div className="ss-modal-heading"><span className="ss-form-modal-icon"><Users size={17} /></span><button type="button" className="ss-icon-button" aria-label="Close team settings" disabled={teamBusy} onClick={() => setTeamModal(false)}><X size={17} /></button></div>
          <div className="ss-modal-copy"><div className="ss-kicker"><span className="ss-kicker-dot" /> PEOPLE &amp; PERMISSIONS</div><h2 id="ss-team-title">The right people.<br /><em>The right access.</em></h2><p>{isDemo ? 'Sample organization roles show how the owner, manager and staff hierarchy works. Team changes are disabled in read-only Sample Demo mode.' : <>Invite teammates into {organization.name}. Invitations expire after seven days. Copy the link once it appears and share it with the invited email address.</>}</p></div>
          <form className="ss-team-invite-form" onSubmit={inviteTeamMember}>
            <label className="ss-form-field"><span>WORK EMAIL</span><input type="email" required maxLength="254" disabled={teamBusy || isDemo} value={inviteDraft.email} onChange={(event) => setInviteDraft({ ...inviteDraft, email: event.target.value })} placeholder="teammate@organization.com" /></label>
            <label className="ss-form-field"><span>ROLE</span><select disabled={teamBusy || isDemo} value={inviteDraft.role} onChange={(event) => setInviteDraft({ ...inviteDraft, role: event.target.value })}>{role === 'owner' && <option value="admin">Admin</option>}<option value="manager">Manager</option><option value="staff">Staff</option></select></label>
            <button className="ss-button ss-button-primary" type="submit" disabled={teamBusy || isDemo}><UserPlus size={14} />{isDemo ? 'Read-only demo' : teamBusy ? 'Creating link…' : 'Create invitation'}</button>
          </form>
          {inviteLink && <div className="ss-invite-link-card"><div><strong>Invitation link created</strong><small>It works for the invited email and expires in seven days.</small><input readOnly value={inviteLink} aria-label="Invitation link" onFocus={(event) => event.target.select()} /></div><button type="button" className="ss-button ss-button-quiet" onClick={copyInvite}><Copy size={14} /> Copy link</button></div>}
          {teamError && <div className="ss-auth-error ss-team-error" role="alert">{teamError}</div>}
          <div className="ss-team-list-heading"><span>TEAM MEMBERS</span><small>{teamMembers.filter((member) => member.is_active).length} active</small></div>
          {teamLoading ? <div className="ss-team-empty">Loading workspace access…</div> : <div className="ss-team-list">{teamMembers.map((member) => {
            const self = member.user.id === user.id;
            const protectedAdmin = role === 'admin' && member.role === 'admin';
            const confirmingRemove = confirmRemoveMemberId === member.id;
            return <div className="ss-team-row" key={member.id}><span className="ss-team-avatar">{member.user.full_name.charAt(0).toUpperCase()}</span><span className="ss-team-person"><strong>{member.user.full_name}{self ? ' · you' : ''}</strong><small>{member.user.email}</small></span>{!member.is_active ? <span className="ss-role-badge is-suspended">suspended</span> : member.role === 'owner' || protectedAdmin || self ? <span className={'ss-role-badge is-' + member.role}>{member.role}</span> : <><select aria-label={'Role for ' + member.user.full_name} value={member.role} disabled={isDemo || teamBusy} onChange={(event) => changeMemberRole(member, event.target.value)}><option value="manager">Manager</option><option value="staff">Staff</option>{role === 'owner' && <option value="admin">Admin</option>}</select>{confirmingRemove ? <div className="ss-inline-confirm"><button type="button" className="ss-inline-confirm-danger" disabled={teamBusy} onClick={() => removeMember(member)}>Remove</button><button type="button" className="ss-inline-confirm-cancel" disabled={teamBusy} onClick={() => setConfirmRemoveMemberId(null)}>Keep</button></div> : <button type="button" className="ss-team-remove" disabled={isDemo || teamBusy} onClick={() => setConfirmRemoveMemberId(member.id)} aria-label={'Remove ' + member.user.full_name} title="Remove access"><X size={13} /></button>}</>}</div>;
          })}</div>}
          {teamInvitations.length > 0 && <><div className="ss-team-list-heading ss-invites-heading"><span>PENDING INVITATIONS</span><small>{teamInvitations.length}</small></div><div className="ss-team-list">{teamInvitations.map((invitation) => <div className="ss-team-row" key={invitation.id}><span className="ss-team-avatar is-invite"><Mail size={14} /></span><span className="ss-team-person"><strong>{invitation.email}</strong><small>{invitation.role} · expires {new Date(invitation.expires_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}</small></span><span className="ss-role-badge is-pending">pending</span><button type="button" className="ss-team-remove" onClick={() => cancelInvitation(invitation)} aria-label={'Revoke invitation to ' + invitation.email} title="Revoke invitation"><X size={13} /></button></div>)}</div></>}
          <div className="ss-team-permission-note"><ShieldCheck size={14} /><span>Owner manages admins. Admin manages managers and staff. Managers maintain facilities and bill records. Staff can view energy performance.</span></div>
        </section>
      </div>}

      {billModal && <div className="ss-modal-backdrop ss-form-backdrop" onClick={() => !billBusy && setBillModal('')}>
        {billModal === 'add' && <section className="ss-form-modal" role="dialog" aria-modal="true" aria-labelledby="ss-add-bill-title" onClick={(event) => event.stopPropagation()}>
          <div className="ss-modal-heading"><span className="ss-form-modal-icon"><FileText size={17} /></span><button type="button" className="ss-icon-button" aria-label="Close add bill" disabled={billBusy} onClick={() => setBillModal('')}><X size={17} /></button></div>
          <div className="ss-modal-copy"><div className="ss-kicker"><span className="ss-kicker-dot" /> ORGANIZATION LEDGER</div><h2 id="ss-add-bill-title">Add a bill.</h2><p>Log an electricity statement from a state utility or private provider. This does not fetch a live bill.</p></div>
          <form className="ss-form-grid" onSubmit={addBillRecord}>
            <label className="ss-form-field ss-field-wide"><span>STATE / UNION TERRITORY</span><select value={newBill.state} onChange={(event) => setNewBill({ ...newBill, state: event.target.value, providerKey: '', biller: '', customBiller: '' })}>{INDIAN_STATES.map((state) => <option key={state}>{state}</option>)}</select></label>
            <label className="ss-form-field ss-field-wide"><span>ELECTRICITY BOARD / PROVIDER</span><select value={newBill.providerKey} required onChange={(event) => { const providerKey = event.target.value; const provider = stateProviders.find((item) => item.id === providerKey); setNewBill({ ...newBill, providerKey, biller: provider?.name || '', customBiller: '' }); }}><option value="">Choose a provider for {newBill.state}</option>{stateProviders.map((provider) => <option value={provider.id} key={provider.id}>{provider.name} · {provider.kind}</option>)}<option value="__other">Other / not listed</option></select></label>
            {selectedProvider && <div className="ss-provider-info ss-field-wide"><span>{selectedProvider.kind}</span><p>{selectedProvider.coverage}</p></div>}
            {newBill.providerKey === '__other' && <label className="ss-form-field ss-field-wide"><span>PROVIDER NAME AS SHOWN ON YOUR BILL</span><input value={newBill.customBiller} maxLength="120" required onChange={(event) => setNewBill({ ...newBill, customBiller: event.target.value })} placeholder="Enter the exact electricity provider name" /></label>}
            <div className="ss-form-note ss-provider-sources ss-field-wide"><ShieldCheck size={14} /><span>Utilities are grouped by state and licensed service area. Match the name on your bill; boundaries and supported billers can vary. Sources: {ELECTRICITY_DIRECTORY_SOURCES.map((source, index) => <span key={source.url}>{index > 0 ? ' · ' : ''}<a href={source.url} target="_blank" rel="noreferrer">{source.label}</a></span>)}</span></div>
            <label className="ss-form-field"><span>SITE / FACILITY</span><input value={newBill.site} maxLength="120" onChange={(event) => setNewBill({ ...newBill, site: event.target.value })} placeholder="Building or site name" /></label>
            <label className="ss-form-field"><span>BILL REFERENCE</span><input value={newBill.reference} maxLength="64" onChange={(event) => setNewBill({ ...newBill, reference: event.target.value })} placeholder="Use a masked reference" /></label>
            <label className="ss-form-field"><span>AMOUNT · ₹</span><input type="number" min="0.01" step="0.01" required value={newBill.amount} onChange={(event) => setNewBill({ ...newBill, amount: event.target.value })} placeholder="0.00" /></label>
            <label className="ss-form-field"><span>DUE DATE</span><input type="date" required value={newBill.dueDate} onChange={(event) => setNewBill({ ...newBill, dueDate: event.target.value })} /></label>
            {billModalError && <div className="ss-auth-error ss-field-wide" role="alert">{billModalError}</div>}
            <div className="ss-form-note ss-field-wide"><ShieldCheck size={14} /> This record is stored for your organization. Use a masked bill reference; don’t add full consumer account numbers.</div>
            <div className="ss-form-actions ss-field-wide"><button type="button" className="ss-button ss-button-quiet" disabled={billBusy} onClick={() => setBillModal('')}>Cancel</button><button type="submit" className="ss-button ss-button-primary" disabled={billBusy}>{billBusy ? 'Adding…' : 'Add record'} <ArrowRight size={14} /></button></div>
          </form>
        </section>}

        {billModal === 'payment' && editingBill && <section className="ss-form-modal" role="dialog" aria-modal="true" aria-labelledby="ss-payment-title" onClick={(event) => event.stopPropagation()}>
          <div className="ss-modal-heading"><span className="ss-form-modal-icon"><CreditCard size={17} /></span><button type="button" className="ss-icon-button" aria-label="Close payment record" disabled={billBusy} onClick={() => setBillModal('')}><X size={17} /></button></div>
          <div className="ss-modal-copy"><div className="ss-kicker"><span className="ss-kicker-dot" /> EXTERNAL PAYMENT RECORD</div><h2 id="ss-payment-title">Reconcile this bill.</h2><p>After you have paid using your electricity provider or bank, add its transaction reference to this ledger.</p></div>
          <div className="ss-payment-confirm"><span>{editingBill.biller}</span><strong>₹{number(editingBill.amount, 2)}</strong><small>{editingBill.site} · {editingBill.reference}</small></div>
          <form className="ss-form-grid" onSubmit={recordExternalPayment}>
            <label className="ss-form-field ss-field-wide"><span>PROVIDER TRANSACTION REFERENCE</span><input required value={paymentReference} maxLength="120" onChange={(event) => setPaymentReference(event.target.value)} placeholder="Reference shown by your provider" /></label>
            {billModalError && <div className="ss-auth-error ss-field-wide" role="alert">{billModalError}</div>}
            <div className="ss-form-note ss-payment-notice ss-field-wide"><CircleHelp size={14} /> This only records an external payment. No funds move through SyncSpace.</div>
            <div className="ss-form-actions ss-field-wide"><button type="button" className="ss-button ss-button-quiet" disabled={billBusy} onClick={() => setBillModal('')}>Cancel</button><button type="submit" className="ss-button ss-button-primary" disabled={billBusy}>{billBusy ? 'Saving…' : 'Save payment record'} <Check size={14} /></button></div>
          </form>
        </section>}

        {billModal === 'bbps' && <section className="ss-form-modal" role="dialog" aria-modal="true" aria-labelledby="ss-bbps-modal-title" onClick={(event) => event.stopPropagation()}>
          <div className="ss-modal-heading"><span className="ss-form-modal-icon"><CreditCard size={17} /></span><button type="button" className="ss-icon-button" aria-label="Close bill-pay setup" disabled={billBusy} onClick={() => setBillModal('')}><X size={17} /></button></div>
          <div className="ss-modal-copy"><div className="ss-kicker"><span className="ss-kicker-dot" /> INDIA · BBPS</div><h2 id="ss-bbps-modal-title">Connect bill pay.</h2><p>Use the provider-hosted payment experience after your organization completes BBPS onboarding. SyncSpace opens its link in a new tab.</p></div>
          <label className="ss-form-field ss-bbps-partner-field"><span>PREFERRED BILL-PAY PARTNER</span><select value={bbpsPartner} onChange={(event) => setBbpsPartner(event.target.value)}><option>Setu</option><option>Other BBPOU</option></select></label>
          <label className="ss-form-field ss-bbps-partner-field"><span>PROVIDER-HOSTED BILL-PAY URL · OPTIONAL</span><input type="url" value={portalDraft} onChange={(event) => setPortalDraft(event.target.value)} placeholder="https://… · URL supplied by your onboarded partner" /></label>
          {billModalError && <div className="ss-auth-error ss-field-wide" role="alert">{billModalError}</div>}
          <div className="ss-bbps-steps"><div><span>01</span><p>Complete business and agent onboarding with the BBPS partner.</p></div><div><span>02</span><p>Get an official hosted bill-pay URL from the partner and save it here over HTTPS.</p></div><div><span>03</span><p>Pay on the partner’s site, then reconcile the confirmation reference in this ledger.</p></div></div>
          <div className="ss-form-note ss-bbps-notice"><ShieldCheck size={14} /> The link is stored in your organization profile. Payments happen on the partner site; provider confirmations still need to be reconciled here.</div>
          <div className="ss-form-actions ss-bbps-actions"><a className="ss-template-link" href="https://docs.setu.co/payments/billpay/pre-built-screens/quickstart/website" target="_blank" rel="noreferrer">Read Setu hosted-screen setup <ExternalLink size={13} /></a><button type="button" className="ss-button ss-button-primary" disabled={billBusy} onClick={saveBbpsSetup}>{billBusy ? 'Saving…' : 'Save provider link'} <ArrowRight size={14} /></button></div>
        </section>}
      </div>}

      {methodologyOpen && <div className="ss-modal-backdrop ss-methodology-backdrop" onClick={() => setMethodologyOpen(false)}>
        <section className="ss-form-modal ss-methodology-modal" role="dialog" aria-modal="true" aria-labelledby="ss-method-title" onClick={(event) => event.stopPropagation()}>
          <div className="ss-modal-heading"><span className="ss-form-modal-icon"><Activity size={17} /></span><button type="button" className="ss-icon-button" aria-label="Close how numbers are calculated" onClick={() => setMethodologyOpen(false)}><X size={17} /></button></div>
          <div className="ss-modal-copy"><div className="ss-kicker"><span className="ss-kicker-dot" /> PLAIN-ENGLISH MATH</div><h2 id="ss-method-title">How your numbers are calculated.</h2><p>Here is how SyncSpace turns your appliances and room timetables into simple daily estimates.</p></div>
          <div className="ss-model-equation"><span>REAL RUNNING POWER</span><strong>(Appliance Watts × Avg. Usage) ÷ 1,000</strong><i>kW</i></div>
          <div className="ss-model-equation"><span>ESTIMATED DAILY WASTE</span><strong>(Running kW − Idle kW) × Unscheduled Hours</strong><i>units (kWh)/day</i></div>
          <div className="ss-model-formulas"><article><span>01 · DAILY COST</span><strong>Wasted units × electricity rate</strong><small>₹ per day</small></article><article><span>02 · CARBON</span><strong>Wasted units × carbon factor</strong><small>kg CO₂ per day</small></article><article><span>03 · SCHEDULE MATCH</span><strong>Scheduled hours ÷ open building hours</strong><small>Average across all rooms</small></article></div>
          <div className="ss-model-caveat"><ShieldCheck size={15} /><p><strong>Remember: these are helpful planning estimates, not live meter readings.</strong> SyncSpace assumes devices left on outside scheduled hours could be turned off or placed on standby. Compare with your real electricity meter CSVs in &ldquo;Estimated vs Actual&rdquo; for full accuracy.</p></div>
          <div className="ss-form-actions ss-method-actions"><button type="button" className="ss-button ss-button-quiet" onClick={() => { setMethodologyOpen(false); openTutorial('glossary'); }}>View Simple Glossary</button><button type="button" className="ss-button ss-button-primary" onClick={() => setMethodologyOpen(false)}>Got it <ArrowRight size={14} /></button></div>
        </section>
      </div>}

      {selectedRoom && <div className="ss-modal-backdrop" onClick={closeRoomDrawer}>
        <section className="ss-room-drawer" role="dialog" aria-modal="true" aria-labelledby="ss-drawer-title" onClick={(event) => event.stopPropagation()}>
          <div className="ss-drawer-top">
            <span className="ss-kicker"><span className="ss-kicker-dot" /> ROOM DETAILS</span>
            <div className="ss-drawer-top-actions">
              {canManageFacilities && (
                <>
                  <button type="button" className="ss-btn-subtle" onClick={() => setEditingRoomMeta((v) => !v)} disabled={drawerBusy}>
                    {editingRoomMeta ? 'Cancel edit' : 'Edit room'}
                  </button>
                  {confirmDeleteRoom ? (
                    <div className="ss-inline-confirm">
                      <button type="button" className="ss-inline-confirm-danger" onClick={handleRemoveRoom} disabled={drawerBusy}>Confirm delete</button>
                      <button type="button" className="ss-inline-confirm-cancel" onClick={() => setConfirmDeleteRoom(false)} disabled={drawerBusy}>Keep</button>
                    </div>
                  ) : (
                    <button type="button" className="ss-icon-button ss-icon-danger" aria-label="Delete room" title="Delete room" onClick={() => setConfirmDeleteRoom(true)} disabled={drawerBusy}>
                      <Trash2 size={15} />
                    </button>
                  )}
                </>
              )}
              <button type="button" className="ss-icon-button" aria-label="Close room details" disabled={drawerBusy} onClick={closeRoomDrawer}><X size={17} /></button>
            </div>
          </div>

          {editingRoomMeta ? (
            <form onSubmit={handleSaveRoomMeta} className="ss-drawer-meta-form">
              <label className="ss-form-field"><span>ROOM NAME</span><input required minLength="1" maxLength="120" value={roomMetaDraft.name} onChange={(e) => setRoomMetaDraft({ ...roomMetaDraft, name: e.target.value })} /></label>
              <label className="ss-form-field"><span>FLOOR / BLOCK</span><input required minLength="1" maxLength="120" value={roomMetaDraft.block} onChange={(e) => setRoomMetaDraft({ ...roomMetaDraft, block: e.target.value })} /></label>
              <label className="ss-form-field"><span>ROOM TYPE</span>
                <select value={roomMetaDraft.zone_type} onChange={(e) => setRoomMetaDraft({ ...roomMetaDraft, zone_type: e.target.value })}>
                  <option value="office">Office</option>
                  <option value="classroom">Classroom</option>
                  <option value="lab">Lab / Workshop</option>
                  <option value="education">School / College Room</option>
                  <option value="it_datacenter">Server / IT Room</option>
                  <option value="hospital">Clinic / Hospital</option>
                  <option value="hotel">Hotel / Guest Room</option>
                  <option value="retail">Shop / Retail</option>
                  <option value="warehouse">Storage / Warehouse</option>
                  <option value="general">General Room</option>
                </select>
              </label>
              <label className="ss-form-field"><span>SIZE (m²)</span><input type="number" min="1" step="any" required value={roomMetaDraft.area_sqm} onChange={(e) => setRoomMetaDraft({ ...roomMetaDraft, area_sqm: e.target.value })} /></label>
              <div className="ss-drawer-meta-actions">
                <button type="submit" className="ss-button ss-button-primary" disabled={drawerBusy}>{drawerBusy ? 'Saving…' : 'Save changes'}</button>
              </div>
            </form>
          ) : (
            <div className="ss-drawer-title-row"><span className="ss-zone-initial ss-zone-initial-large">{selectedRoom.name.charAt(0)}</span><div><h2 id="ss-drawer-title">{selectedRoom.name}</h2><p>{selectedRoom.block}{selectedRoom.area_sqm ? ` · ${selectedRoom.area_sqm} m²` : ''}</p></div></div>
          )}

          <div className="ss-drawer-stats"><div><span>Total device power</span><strong>{number(roomEstimate(selectedRoom, organization.tariffRate, organization.carbonFactor, organization.operatingHours).connectedKw, 2)} kW</strong></div><div><span>Timetable slots</span><strong>{(selectedRoom.schedules || []).length}</strong></div><div><span>Est. daily waste</span><strong>{number(roomEstimate(selectedRoom, organization.tariffRate, organization.carbonFactor, organization.operatingHours).wasteKwh, 1)} units</strong></div></div>

          <div className="ss-drawer-section">
            <div className="ss-drawer-section-head"><h3>Appliances &amp; Devices</h3><span>{(selectedRoom.appliances || []).length} items</span></div>
            {!(selectedRoom.appliances || []).length ? <p className="ss-drawer-empty">No appliances added to this room yet.</p> : selectedRoom.appliances.map((appliance, index) => (
              <div className="ss-equipment-row" key={appliance.id || appliance.name + index}>
                <span className="ss-equipment-icon"><Zap size={14} /></span>
                <strong>{appliance.name}</strong>
                <span>{number(appliance.power_watts, 0)} W · Avg {Math.round((appliance.load_factor ?? 1) * 100)}% · {number(appliance.standby_watts ?? 0, 0)} W idle</span>
                {canManageFacilities && appliance.id && (
                  <button type="button" className="ss-icon-button ss-icon-danger ss-row-end-btn" aria-label={`Remove ${appliance.name}`} title="Remove appliance" onClick={() => handleDrawerDeleteAppliance(appliance.id)} disabled={drawerBusy}>
                    <X size={13} />
                  </button>
                )}
              </div>
            ))}
            {canManageFacilities && (
              <form onSubmit={handleDrawerAddAppliance} className="ss-drawer-inline-form ss-drawer-appliance-form">
                {applianceTemplates && applianceTemplates.length > 0 && (
                  <select
                    className="ss-drawer-preset-select"
                    aria-label="Quick-pick appliance preset"
                    value=""
                    onChange={(e) => {
                      const t = applianceTemplates.find((item) => String(item.id) === String(e.target.value));
                      if (t) {
                        setNewAppliance((cur) => ({
                          ...cur,
                          name: t.name,
                          power_watts: String(t.power_watts),
                          load_factor: String(t.load_factor),
                          standby_watts: String(t.standby_watts),
                        }));
                      }
                    }}
                  >
                    <option value="" disabled>Quick-pick preset (AC, Fan, LED, PC)...</option>
                    {applianceTemplates.map((t) => (
                      <option key={t.id} value={t.id}>{t.name} ({t.power_watts}W)</option>
                    ))}
                  </select>
                )}
                <input required placeholder="Appliance name" value={newAppliance.name} onChange={(e) => setNewAppliance({ ...newAppliance, name: e.target.value })} />
                <input type="number" required min="1" max="500" step="1" placeholder="Qty" title="Number of identical units" value={newAppliance.quantity ?? '1'} onChange={(e) => setNewAppliance({ ...newAppliance, quantity: e.target.value })} />
                <input type="number" required min="1" step="any" placeholder="Watts" title="Power rating in Watts (each)" value={newAppliance.power_watts} onChange={(e) => setNewAppliance({ ...newAppliance, power_watts: e.target.value })} />
                <input type="number" required min="0.05" max="1" step="0.05" placeholder="Usage" title="Average usage (1 = full power, 0.6 = cycles like AC)" value={newAppliance.load_factor} onChange={(e) => setNewAppliance({ ...newAppliance, load_factor: e.target.value })} />
                <input type="number" required min="0" step="any" placeholder="Idle W" title="Idle/standby Watts when sleeping" value={newAppliance.standby_watts} onChange={(e) => setNewAppliance({ ...newAppliance, standby_watts: e.target.value })} />
                <button type="submit" className="ss-btn-subtle" disabled={drawerBusy}><Plus size={12} /> Add</button>
              </form>
            )}
          </div>

          <div className="ss-drawer-section">
            <div className="ss-drawer-section-head"><h3>Opening Timetable</h3><span>{(selectedRoom.schedules || []).length} slots</span></div>
            {!(selectedRoom.schedules || []).length ? <p className="ss-drawer-empty">No timetable yet. Add opening hours below or upload a CSV.</p> : selectedRoom.schedules.map((schedule, index) => (
              <div className="ss-schedule-row" key={schedule.id || schedule.day_of_week + schedule.start_time + index}>
                <span>{String(schedule.day_of_week || 'Day').slice(0, 3)}</span>
                <strong>{String(schedule.start_time).slice(0, 5)} — {String(schedule.end_time).slice(0, 5)}</strong>
                {canManageFacilities && schedule.id && (
                  <button type="button" className="ss-icon-button ss-icon-danger ss-row-end-btn" aria-label="Delete schedule slot" title="Remove slot" onClick={() => handleDrawerDeleteSchedule(schedule.id)} disabled={drawerBusy}>
                    <X size={13} />
                  </button>
                )}
              </div>
            ))}
            {canManageFacilities && (
              <form onSubmit={handleDrawerAddSchedule} className="ss-drawer-schedule-form">
                <select value={newSchedule.day_of_week} onChange={(e) => setNewSchedule({ ...newSchedule, day_of_week: e.target.value })}>
                  {['Everyday', ...WEEKDAYS].map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
                <input type="time" required value={newSchedule.start_time} onChange={(e) => setNewSchedule({ ...newSchedule, start_time: e.target.value })} />
                <input type="time" required value={newSchedule.end_time} onChange={(e) => setNewSchedule({ ...newSchedule, end_time: e.target.value })} />
                <button type="submit" className="ss-btn-subtle" disabled={drawerBusy}><Plus size={12} /> Add Slot</button>
              </form>
            )}
          </div>

          {roomAnalysis && <div className="ss-analysis-result"><span>ESTIMATED DAILY WASTE</span><strong>{number(roomAnalysis.wasteKwh ?? roomAnalysis.wasted_energy_kwh, 2)} units (kWh)</strong><p>Possible empty-hour waste · about ₹{number(roomAnalysis.cost ?? roomAnalysis.financial_loss_inr, 0)} per day at your current electricity rate.</p></div>}
          <button type="button" className="ss-button ss-button-primary ss-analyze-button" onClick={analyzeRoom} disabled={analyzing}>{analyzing ? <><RefreshCw size={14} className="ss-spin" /> Calculating</> : <>Calculate room estimate <ArrowRight size={14} /></>}</button>
          {canManageFacilities && <button type="button" className="ss-drawer-import" onClick={() => { const roomId = selectedRoom.id; closeRoomDrawer(); setImportRoomId(String(roomId)); goToSection('imports'); }}>Upload CSV timetable for this room <ArrowRight size={13} /></button>}
        </section>
      </div>}

      {toast && (() => {
        const toastText = typeof toast === 'string' ? toast : toast.text;
        const isErrorToast = typeof toast === 'object' && Boolean(toast.isError);
        return (
          <div
            className={'ss-toast' + (isErrorToast ? ' is-error' : '')}
            role={isErrorToast ? 'alert' : 'status'}
          >
            {isErrorToast ? <X size={15} /> : <Check size={15} />}
            {toastText}
            <button type="button" aria-label="Dismiss message" onClick={() => setToast('')}><X size={13} /></button>
          </div>
        );
      })()}
      {benchmarkingRoom && (
        <Suspense fallback={null}>
          <ZoneBenchmarkingModal
            room={benchmarkingRoom}
            organization={organization}
            onClose={() => setBenchmarkingRoom(null)}
            isDemo={isDemo}
          />
        </Suspense>
      )}
      {tutorialOpen && (
        <OnboardingTutorial
          key={tutorialInitialTab}
          open={tutorialOpen}
          initialTab={tutorialInitialTab}
          onClose={closeTutorial}
          onComplete={markTutorialSeen}
          onNavigate={goToSection}
          onQuickAction={(action) => {
            if (action === 'settings') openOrganizationSettings();
            else if (action === 'add-zone') openZoneModal();
          }}
          sites={sites}
          rooms={rooms}
          organization={organization}
          isDemo={isDemo}
          canManageWorkspace={canManageWorkspace}
          canManageFacilities={canManageFacilities}
          canViewBills={canViewBills}
        />
      )}
      <EnergyAdvisor
        isDemo={isDemo}
        isOnline={isOnline}
        hidden={mobileMoreOpen}
        workspaceData={{ organization, dashboard, rooms, sites, billRecords, tasks }}
      />
    </div>
  );
}
