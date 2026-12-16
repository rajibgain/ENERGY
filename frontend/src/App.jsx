import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Zap } from 'lucide-react';
import AuthScreen from './components/AuthScreen';
import {
  addAppliance as addApplianceRequest, addSchedule as addScheduleRequest,
  checkBackendHealth, clearSiteSchematic as clearSiteSchematicRequest,
  createRoom as createRoomRequest, createSite as createSiteRequest,
  deleteAppliance as deleteApplianceRequest, deleteBlock as deleteBlockRequest, deleteRoom as deleteRoomRequest,
  deleteSchedule as deleteScheduleRequest, fetchBillRecords, fetchCampusDashboard,
  fetchRooms, fetchSession, fetchSites, moveRoomToSite as moveRoomToSiteRequest,
  signOut, updateOrganization as saveOrganization, updateRoom as updateRoomRequest,
  updateSite as updateSiteRequest, uploadSiteSchematic as uploadSiteSchematicRequest,
  fetchApplianceTemplates, fetchMeterSummary, fetchTasks, fetchBillTrends, fetchBillForecast,
} from './services/api';
import {
  buildDemoBillAnalytics, calculateDemoDashboard, DEMO_BILLS, DEMO_ROOMS, DEMO_SESSION,
  DEMO_SITES, DEMO_APPLIANCE_TEMPLATES, DEMO_TASKS, DEMO_METER_SUMMARY, DEMO_BILL_TRENDS, DEMO_FORECAST,
} from './data/demoWorkspace';
import { canonicalScheduleDay, resolveEffectiveTariffRate, validateScheduleEntry } from './utils/energyModel';

const EnergyWorkspace = lazy(() => import('./components/EnergyWorkspace'));

const EMPTY_DASHBOARD = {
  total_rooms_analyzed: 0,
  campus_wasted_energy_kwh: 0,
  campus_financial_loss_inr: 0,
  campus_carbon_footprint_kg: 0,
  campus_efficiency_score: 0,
};

const mapOrganization = (org) => ({
  id: org.id,
  name: org.name,
  type: org.organization_type,
  state: org.state,
  tariffRate: Number(org.effective_tariff_rate ?? resolveEffectiveTariffRate(org)),
  flatTariffRate: Number(org.tariff_rate ?? 8),
  tariffMode: org.tariff_mode || 'flat',
  peakTariffRate: Number(org.peak_tariff_rate ?? org.tariff_rate ?? 8),
  offpeakTariffRate: Number(org.offpeak_tariff_rate ?? org.tariff_rate ?? 8),
  peakStartTime: org.peak_start_time || '17:00:00',
  peakEndTime: org.peak_end_time || '22:00:00',
  carbonFactor: org.carbon_factor,
  operatingHours: org.operating_hours,
  bbpsPartner: org.bbps_partner || 'Setu',
  paymentPortalUrl: org.payment_portal_url || '',
});

export default function App() {
  const [session, setSession] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [dashboard, setDashboard] = useState(EMPTY_DASHBOARD);
  const [rooms, setRooms] = useState([]);
  const [sites, setSites] = useState([]);
  const [billRecords, setBillRecords] = useState([]);
  const [applianceTemplates, setApplianceTemplates] = useState([]);
  const [meterSummary, setMeterSummary] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [billTrends, setBillTrends] = useState([]);
  const [forecast, setForecast] = useState(null);
  const [isOnline, setIsOnline] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [dataError, setDataError] = useState('');
  const [demoResetKey, setDemoResetKey] = useState(0);
  const demoSelected = useRef(false);
  const demoSeq = useRef(10000);
  const nextDemoId = (prefix = '') => {
    demoSeq.current += 1;
    return prefix ? `${prefix}-${demoSeq.current}` : demoSeq.current;
  };

  const loadDemoData = useCallback((activeOrganization = DEMO_SESSION.organization) => {
    setDashboard(calculateDemoDashboard(DEMO_ROOMS, activeOrganization));
    setRooms(DEMO_ROOMS.map((room) => ({ ...room })));
    setSites(DEMO_SITES.map((site) => ({ ...site })));
    setBillRecords(DEMO_BILLS);
    setApplianceTemplates(DEMO_APPLIANCE_TEMPLATES);
    setMeterSummary(DEMO_METER_SUMMARY);
    setTasks(DEMO_TASKS);
    const analytics = buildDemoBillAnalytics(DEMO_BILLS, activeOrganization);
    setBillTrends(analytics.billTrends || DEMO_BILL_TRENDS);
    setForecast(analytics.forecast || DEMO_FORECAST);
    setIsOnline(false);
    setDataError('');
    setLastUpdated(new Date());
    setDemoResetKey((value) => value + 1);
  }, []);

  const startDemo = () => {
    demoSelected.current = true;
    setCheckingSession(false);
    loadDemoData();
    setSession(DEMO_SESSION);
  };

  useEffect(() => {
    let active = true;
    fetchSession().then((value) => { if (active && !demoSelected.current) setSession(value); }).catch(() => { if (active && !demoSelected.current) setSession(null); }).finally(() => { if (active && !demoSelected.current) setCheckingSession(false); });
    return () => { active = false; };
  }, []);

  const organization = session ? mapOrganization(session.organization) : null;
  const role = session?.role || null;
  const isDemo = Boolean(session?.isDemo);

  const loadData = useCallback(async () => {
    if (!session || session.isDemo) return;
    setRefreshing(true);
    setDataError('');
    try {
      await checkBackendHealth();
      const liveOrganization = mapOrganization(session.organization);
      const requests = [
        fetchCampusDashboard(liveOrganization),
        fetchRooms(),
        fetchSites(),
        fetchApplianceTemplates(),
        fetchMeterSummary(),
        fetchTasks(),
      ];
      if (role !== 'staff') {
        requests.push(fetchBillTrends(), fetchBillForecast(), fetchBillRecords());
      }
      const [
        dashboardData, roomsData, sitesData, templatesData = [],
        meterData = null, tasksData = [],
        trendsData = [], forecastData = null, billsData = [],
      ] = await Promise.all(requests);
      setDashboard(dashboardData);
      setRooms(roomsData);
      setSites(sitesData);
      setApplianceTemplates(templatesData);
      setMeterSummary(meterData);
      setTasks(tasksData);
      setBillTrends(trendsData);
      setForecast(forecastData);
      setBillRecords(billsData);
      setIsOnline(true);
    } catch (error) {
      setIsOnline(false);
      setDataError(error?.response?.status === 401 ? 'Your session ended. Sign in again to continue.' : 'Some workspace data could not load. Check your connection and refresh.');
      if (error?.response?.status === 401) setSession(null);
    } finally {
      setLastUpdated(new Date());
      setRefreshing(false);
    }
  }, [session, role]);

  useEffect(() => {
    if (!session || session.isDemo) return undefined;
    const request = window.setTimeout(() => { void loadData(); }, 0);
    return () => window.clearTimeout(request);
  }, [session, role, loadData]);

  const handleOrganizationChange = async (next) => {
    if (session?.isDemo) {
      const updated = {
        ...session.organization,
        name: next.name,
        organization_type: next.type,
        state: next.state,
        tariff_rate: Number(next.flatTariffRate ?? next.tariffRate),
        tariff_mode: next.tariffMode || 'flat',
        peak_tariff_rate: Number(next.peakTariffRate ?? next.tariffRate),
        offpeak_tariff_rate: Number(next.offpeakTariffRate ?? next.tariffRate),
        peak_start_time: next.peakStartTime || '17:00:00',
        peak_end_time: next.peakEndTime || '22:00:00',
        carbon_factor: Number(next.carbonFactor),
        operating_hours: Number(next.operatingHours),
        bbps_partner: next.bbpsPartner,
        payment_portal_url: next.paymentPortalUrl,
      };
      updated.effective_tariff_rate = resolveEffectiveTariffRate(updated);
      setSession((current) => current ? { ...current, organization: updated } : current);
      setDashboard(calculateDemoDashboard(rooms, updated));
      const analytics = buildDemoBillAnalytics(billRecords, updated);
      setBillTrends(analytics.billTrends);
      setForecast(analytics.forecast);
      return updated;
    }
    const updated = await saveOrganization({
      name: next.name,
      organization_type: next.type,
      state: next.state,
      tariff_rate: Number(next.flatTariffRate ?? next.tariffRate),
      tariff_mode: next.tariffMode || 'flat',
      peak_tariff_rate: Number(next.peakTariffRate ?? next.tariffRate),
      offpeak_tariff_rate: Number(next.offpeakTariffRate ?? next.tariffRate),
      peak_start_time: next.peakStartTime || '17:00:00',
      peak_end_time: next.peakEndTime || '22:00:00',
      carbon_factor: Number(next.carbonFactor),
      operating_hours: Number(next.operatingHours),
      bbps_partner: next.bbpsPartner,
      payment_portal_url: next.paymentPortalUrl,
    });
    setSession((current) => current ? { ...current, organization: updated } : current);
  };

  const handleSetBillRecords = useCallback((updater) => {
    setBillRecords((current) => {
      const next = typeof updater === 'function' ? updater(current) : updater;
      if (isDemo && session?.organization) {
        const analytics = buildDemoBillAnalytics(next, session.organization);
        setBillTrends(analytics.billTrends);
        setForecast(analytics.forecast);
      }
      return next;
    });
  }, [isDemo, session]);

  const handleCreateSite = async (payload) => {
    const site = isDemo
      ? { ...payload, id: nextDemoId(), has_schematic: false, schematic_filename: null }
      : await createSiteRequest(payload);
    setSites((current) => [...current, site].sort((a, b) => a.name.localeCompare(b.name)));
    return site;
  };

  const handleCreateRoom = async (payload) => {
    const roomId = nextDemoId();
    const room = isDemo
      ? {
        ...payload,
        id: roomId,
        site_id: Number(payload.site_id),
        appliances: payload.appliances.map((appliance) => ({ ...appliance, id: nextDemoId('demo-app'), room_id: roomId })),
        schedules: [],
      }
      : await createRoomRequest(payload);
    setRooms((current) => [...current, room]);
    if (isDemo) setDashboard(calculateDemoDashboard([...rooms, room], session.organization));
    return room;
  };

  const handleUpdateRoom = async (roomId, payload) => {
    const updated = isDemo
      ? { ...rooms.find((room) => room.id === roomId), ...payload }
      : await updateRoomRequest(roomId, payload);
    const nextRooms = rooms.map((room) => room.id === roomId ? updated : room);
    setRooms(nextRooms);
    if (isDemo) setDashboard(calculateDemoDashboard(nextRooms, session.organization));
    return updated;
  };

  const handleDeleteRoom = async (roomId) => {
    if (!isDemo) await deleteRoomRequest(roomId);
    const nextRooms = rooms.filter((room) => room.id !== roomId);
    setRooms(nextRooms);
    if (isDemo) setDashboard(calculateDemoDashboard(nextRooms, session.organization));
    else await loadData();
  };

  const handleDeleteBlock = async (siteId, blockName) => {
    if (!isDemo) await deleteBlockRequest(siteId, blockName);
    const target = String(blockName || '').trim().toLowerCase();
    const nextRooms = rooms.filter((room) => {
      if (Number(room.site_id) !== Number(siteId)) return true;
      const roomBlock = (String(room.block || '').split('·')[0].trim() || 'Unassigned block').toLowerCase();
      return roomBlock !== target;
    });
    setRooms(nextRooms);
    if (isDemo) setDashboard(calculateDemoDashboard(nextRooms, session.organization));
    else await loadData();
  };

  const handleAddAppliance = async (roomId, payload) => {
    const created = isDemo
      ? { ...payload, id: nextDemoId('demo-app'), room_id: roomId }
      : await addApplianceRequest(roomId, payload);
    const nextRooms = rooms.map((room) => room.id === roomId ? { ...room, appliances: [...(room.appliances || []), created] } : room);
    setRooms(nextRooms);
    if (isDemo) setDashboard(calculateDemoDashboard(nextRooms, session.organization));
    return created;
  };

  const handleDeleteAppliance = async (roomId, applianceId) => {
    if (!isDemo) await deleteApplianceRequest(roomId, applianceId);
    const nextRooms = rooms.map((room) => room.id === roomId ? { ...room, appliances: (room.appliances || []).filter((item) => item.id !== applianceId) } : room);
    setRooms(nextRooms);
    if (isDemo) setDashboard(calculateDemoDashboard(nextRooms, session.organization));
  };

  const handleAddSchedule = async (roomId, payload) => {
    if (isDemo) {
      const targetRoom = rooms.find((room) => room.id === roomId);
      const validationError = validateScheduleEntry(payload, targetRoom?.schedules || []);
      if (validationError) {
        throw new Error(validationError);
      }
    }
    const created = isDemo
      ? { ...payload, day_of_week: canonicalScheduleDay(payload.day_of_week), id: nextDemoId('demo-sch'), room_id: roomId }
      : await addScheduleRequest(roomId, payload);
    const nextRooms = rooms.map((room) => {
      if (room.id !== roomId) return room;
      const exists = (room.schedules || []).some((s) => s.id === created.id);
      return exists ? room : { ...room, schedules: [...(room.schedules || []), created] };
    });
    setRooms(nextRooms);
    if (isDemo) setDashboard(calculateDemoDashboard(nextRooms, session.organization));
    return created;
  };

  const handleDeleteSchedule = async (roomId, scheduleId) => {
    if (!isDemo) await deleteScheduleRequest(roomId, scheduleId);
    const nextRooms = rooms.map((room) => room.id === roomId ? { ...room, schedules: (room.schedules || []).filter((item) => item.id !== scheduleId) } : room);
    setRooms(nextRooms);
    if (isDemo) setDashboard(calculateDemoDashboard(nextRooms, session.organization));
  };

  const handleUpdateSite = async (siteId, payload) => {
    const updated = isDemo
      ? { ...sites.find((site) => site.id === siteId), ...payload }
      : await updateSiteRequest(siteId, payload);
    setSites((current) => current.map((site) => site.id === siteId ? updated : site));
    return updated;
  };

  const handleUploadSchematic = async (siteId, file) => {
    if (isDemo) {
      const schematicDataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Could not read this schematic.'));
        reader.readAsDataURL(file);
      });
      const updated = { ...sites.find((site) => site.id === siteId), has_schematic: true, schematic_filename: file.name, schematic_data_url: schematicDataUrl };
      setSites((current) => current.map((site) => site.id === siteId ? updated : site));
      setRooms((current) => {
        const hasRoomsOnSite = current.some((room) => Number(room.site_id) === Number(siteId));
        if (hasRoomsOnSite) return current;
        const baseId = Date.now();
        return [
          ...current,
          {
            id: baseId + 1,
            site_id: Number(siteId),
            name: 'Room 1 (Floor Plan)',
            block: 'North Wing',
            zone_type: 'office',
            area_sqm: 50,
            appliances: [
              { id: baseId + 11, name: 'LED Tube', power_watts: 40, load_factor: 1, standby_watts: 0 },
              { id: baseId + 12, name: 'Standard Ceiling Fan', power_watts: 75, load_factor: 0.85, standby_watts: 0 },
            ],
            schedules: [],
          },
          {
            id: baseId + 2,
            site_id: Number(siteId),
            name: 'Room 2 (Floor Plan)',
            block: 'South Wing',
            zone_type: 'classroom',
            area_sqm: 75,
            appliances: [
              { id: baseId + 21, name: '1.5-ton Split AC', power_watts: 1500, load_factor: 0.6, standby_watts: 5 },
              { id: baseId + 22, name: 'LED Tube', power_watts: 80, load_factor: 1, standby_watts: 0 },
            ],
            schedules: [],
          },
        ];
      });
      return updated;
    }
    const updated = await uploadSiteSchematicRequest(siteId, file);
    setSites((current) => current.map((site) => site.id === siteId ? updated : site));
    await loadData();
    return updated;
  };

  const handleClearSchematic = async (siteId) => {
    const updated = isDemo
      ? { ...sites.find((site) => site.id === siteId), has_schematic: false, schematic_filename: null, schematic_data_url: null }
      : await clearSiteSchematicRequest(siteId);
    setSites((current) => current.map((site) => site.id === siteId ? updated : site));
    return updated;
  };

  const handleMoveRoom = async (roomId, siteId) => {
    const updated = isDemo
      ? { ...rooms.find((room) => room.id === roomId), site_id: Number(siteId) }
      : await moveRoomToSiteRequest(roomId, siteId);
    setRooms((current) => current.map((room) => room.id === roomId ? updated : room));
    return updated;
  };

  const handleLogout = async () => {
    try { if (!session?.isDemo) await signOut(); } finally {
      demoSelected.current = false;
      setSession(null);
      setDashboard(EMPTY_DASHBOARD);
      setRooms([]);
      setSites([]);
      setBillRecords([]);
      setApplianceTemplates([]);
      setMeterSummary(null);
      setTasks([]);
      setBillTrends([]);
      setForecast(null);
      setDataError('');
      setIsOnline(false);
      setLastUpdated(null);
    }
  };

  const loadingFallback = (
    <div className="ss-auth-loading">
      <span className="ss-brand-mark"><Zap size={16} strokeWidth={2.2} /></span>
      <span>Opening your workspace…</span>
      {!session && (
        <button className="ss-auth-loading-demo" onClick={startDemo}>
          Try sample demo <span aria-hidden="true">→</span>
        </button>
      )}
    </div>
  );

  if (checkingSession && !session) return loadingFallback;
  const queryParams = new URLSearchParams(window.location.search);
  const fragmentParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const hasAuthFlowLink = queryParams.has('invite') || queryParams.has('reset') || queryParams.has('token') || fragmentParams.has('invite') || fragmentParams.has('reset');
  if (!session || (hasAuthFlowLink && !session.isDemo)) {
    return <AuthScreen onAuthenticated={(value) => { demoSelected.current = false; setSession(value); }} onDemo={startDemo} />;
  }

  return (
    <Suspense fallback={loadingFallback}>
      <EnergyWorkspace
        dashboard={dashboard}
        rooms={rooms}
        billRecords={billRecords}
        setBillRecords={handleSetBillRecords}
        applianceTemplates={applianceTemplates}
        meterSummary={meterSummary}
        tasks={tasks}
        setTasks={setTasks}
        billTrends={billTrends}
        forecast={forecast}
        isOnline={isOnline}
        isDemo={isDemo}
        demoResetKey={demoResetKey}
        isNewSignup={Boolean(session?.isNewSignup)}
        refreshing={refreshing}
        lastUpdated={lastUpdated}
        dataError={dataError}
        onRefresh={isDemo ? () => loadDemoData(session.organization) : loadData}
        organization={organization}
        onOrganizationChange={handleOrganizationChange}
        sites={sites}
        onCreateRoom={handleCreateRoom}
        onUpdateRoom={handleUpdateRoom}
        onDeleteRoom={handleDeleteRoom}
        onDeleteBlock={handleDeleteBlock}
        onAddAppliance={handleAddAppliance}
        onDeleteAppliance={handleDeleteAppliance}
        onAddSchedule={handleAddSchedule}
        onDeleteSchedule={handleDeleteSchedule}
        onCreateSite={handleCreateSite}
        onUpdateSite={handleUpdateSite}
        onUploadSchematic={handleUploadSchematic}
        onClearSchematic={handleClearSchematic}
        onMoveRoom={handleMoveRoom}
        user={session.user}
        role={role}
        onLogout={handleLogout}
      />
    </Suspense>
  );
}
