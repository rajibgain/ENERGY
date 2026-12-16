import axios from 'axios';

const localApiHost = typeof window !== 'undefined' && window.location.hostname === 'localhost' ? 'localhost' : '127.0.0.1';
const configuredApiRoot = import.meta.env?.VITE_API_BASE_URL?.trim().replace(/\/$/, '');
const API_ROOT = configuredApiRoot || (import.meta.env?.DEV ? `http://${localApiHost}:8000` : '');
export const API_BASE = `${API_ROOT}/api/v1`;

const apiNotConfiguredError = () => Object.assign(
  new Error('The workspace API is not configured for this deployment.'),
  { code: 'API_NOT_CONFIGURED' },
);

const API = axios.create({
  baseURL: API_BASE,
  timeout: 15000,
  withCredentials: true,
});

API.interceptors.request.use((config) => {
  if (!API_ROOT) throw apiNotConfiguredError();
  return config;
});

const stripPydanticPrefix = (message) => String(message || '').replace(/^Value error,\s*/i, '');

const formatApiDetail = (detail) => {
  if (!detail) return '';
  if (typeof detail === 'string') return stripPydanticPrefix(detail);
  if (Array.isArray(detail)) {
    return detail
      .map((item) => {
        if (typeof item === 'string') return stripPydanticPrefix(item);
        const message = stripPydanticPrefix(item?.msg || item?.message || '');
        const location = Array.isArray(item?.loc)
          ? item.loc.filter((part) => part !== 'body' && part !== 'query').join(' · ')
          : '';
        return location && message ? `${location}: ${message}` : message;
      })
      .filter(Boolean)
      .join(' · ');
  }
  if (typeof detail === 'object') {
    return stripPydanticPrefix(detail.msg || detail.message || 'Invalid request data.');
  }
  return stripPydanticPrefix(String(detail));
};

export const errorMessage = (error, fallback = 'Something went wrong. Please try again.') =>
  formatApiDetail(error?.response?.data?.detail)
  || (error?.code === 'API_NOT_CONFIGURED'
    ? 'Account workspaces are not configured on this site. Explore the demo or contact the administrator.'
    : error?.code === 'ERR_NETWORK'
      ? 'The workspace service is unavailable. Start the API and try again.'
      : fallback);

export const checkBackendHealth = async () => {
  if (!API_ROOT) throw apiNotConfiguredError();
  return (await axios.get(`${API_ROOT}/`, { timeout: 5000 })).data;
};
export const signUp = async (payload) => (await API.post('/auth/register', payload)).data;
export const signInWithGoogle = async (credential) => (await API.post('/auth/google/login', { credential })).data;
export const signUpWithGoogle = async (payload) => (await API.post('/auth/google/register', payload)).data;
export const askEnergyAdvisor = async (payload) => (await API.post('/advisor/chat', payload, { timeout: 45000 })).data;
export const acceptInvitation = async (payload) => (await API.post('/auth/register-invitation', payload)).data;
export const signIn = async (payload) => (await API.post('/auth/login', payload)).data;
export const signOut = async () => API.post('/auth/logout');
export const fetchSession = async () => (await API.get('/auth/me')).data;
export const updateOrganization = async (payload) => (await API.patch('/auth/organization', payload)).data;
export const fetchMembers = async () => (await API.get('/auth/members')).data;
export const fetchInvitations = async () => (await API.get('/auth/invitations')).data;
export const createInvitation = async (payload) => (await API.post('/auth/invitations', payload)).data;
export const revokeInvitation = async (id) => API.delete(`/auth/invitations/${id}`);
export const updateMember = async (id, payload) => (await API.patch(`/auth/members/${id}`, payload)).data;
export const suspendMember = async (id) => (await API.delete(`/auth/members/${id}`)).data;

export const fetchCampusDashboard = async (organization = {}) => (await API.get('/campus-dashboard/', { params: {
  tariff_rate: organization.tariffRate,
  carbon_factor: organization.carbonFactor,
  operating_hours: organization.operatingHours,
} })).data;
export const fetchRooms = async () => (await API.get('/rooms/')).data;
export const createRoom = async (payload) => (await API.post('/rooms/', payload)).data;
export const updateRoom = async (roomId, payload) => (await API.patch(`/rooms/${roomId}/`, payload)).data;
export const deleteRoom = async (roomId) => API.delete(`/rooms/${roomId}/`);
export const addAppliance = async (roomId, payload) => (await API.post(`/rooms/${roomId}/appliances/`, payload)).data;
export const deleteAppliance = async (roomId, applianceId) => API.delete(`/rooms/${roomId}/appliances/${applianceId}`);
export const addSchedule = async (roomId, payload) => (await API.post(`/rooms/${roomId}/schedules/`, payload)).data;
export const deleteSchedule = async (roomId, scheduleId) => API.delete(`/rooms/${roomId}/schedules/${scheduleId}`);
export const fetchSites = async () => (await API.get('/sites/')).data;
export const createSite = async (payload) => (await API.post('/sites/', payload)).data;
export const updateSite = async (id, payload) => (await API.patch(`/sites/${id}/`, payload)).data;
export const uploadSiteSchematic = async (id, file) => {
  const formData = new FormData();
  formData.append('file', file);
  return (await API.post(`/sites/${id}/schematic/`, formData)).data;
};
export const fetchSiteSchematic = async (id) => (await API.get(`/sites/${id}/schematic/`, { responseType: 'blob', params: { _t: Date.now() } })).data;
export const clearSiteSchematic = async (id) => (await API.delete(`/sites/${id}/schematic/`)).data;
export const deleteBlock = async (siteId, block) => (await API.delete(`/sites/${siteId}/blocks/`, { params: { block } })).data;
export const moveRoomToSite = async (roomId, siteId) => (await API.patch(`/rooms/${roomId}/site/`, { site_id: siteId })).data;
export const fetchRoomAnalysis = async (roomId, organization = {}) => (await API.get(`/rooms/${roomId}/waste-analysis/`, { params: {
  tariff_rate: organization.tariffRate,
  carbon_factor: organization.carbonFactor,
  operating_hours: organization.operatingHours,
} })).data;
export const uploadScheduleCSV = async (roomId, file) => {
  const formData = new FormData();
  formData.append('file', file);
  return (await API.post(`/rooms/${roomId}/schedules/upload/`, formData)).data;
};

const mapBill = (bill) => ({
  id: bill.id,
  biller: bill.biller,
  state: bill.state,
  site: bill.site,
  reference: bill.reference,
  amount: bill.amount,
  dueDate: bill.due_date,
  status: bill.status,
  paidDate: bill.paid_date,
  paymentReference: bill.payment_reference,
});
export const fetchBillRecords = async () => (await API.get('/bill-records/')).data.map(mapBill);
export const createBillRecord = async (payload) => mapBill((await API.post('/bill-records/', {
  biller: payload.biller,
  state: payload.state,
  site: payload.site,
  reference: payload.reference,
  amount: Number(payload.amount),
  due_date: payload.dueDate,
})).data);
export const recordBillPayment = async (id, paymentReference) => mapBill((await API.put(`/bill-records/${id}/payment`, { payment_reference: paymentReference })).data);
export const archiveBillRecord = async (id) => mapBill((await API.patch(`/bill-records/${id}`, { status: 'void' })).data);

// ── Phase 2 & 3: Library, Meter, Tasks, Benchmarks & Analytics ─────────────

export const fetchApplianceTemplates = async () => (await API.get('/appliance-templates/')).data;

export const uploadMeterCSV = async (file) => {
  const formData = new FormData();
  formData.append('file', file);
  return (await API.post('/meter-data/upload/', formData)).data;
};

export const fetchMeterSummary = async () => (await API.get('/meter-data/summary/')).data;
export const fetchMeterReadings = async (roomId = null) => (await API.get('/meter-data/readings/', { params: roomId ? { room_id: roomId } : {} })).data;

export const fetchTasks = async (status = 'all') => (await API.get('/tasks/', { params: { status } })).data;
export const createTask = async (payload) => (await API.post('/tasks/', payload)).data;
export const updateTask = async (id, payload) => (await API.patch(`/tasks/${id}`, payload)).data;
export const deleteTask = async (id) => API.delete(`/tasks/${id}`);

export const fetchBillTrends = async () => (await API.get('/analytics/bill-trends/')).data;
export const fetchBillForecast = async () => (await API.get('/analytics/forecast/')).data;
export const fetchZoneBenchmark = async (roomId, areaSqm = null, zoneType = null) => (await API.get(`/analytics/benchmarks/${roomId}`, { params: { area_sqm: areaSqm, zone_type: zoneType } })).data;
export const requestPasswordReset = async (email) => (await API.post('/auth/forgot-password', { email })).data;
export const resetPassword = async (token, newPassword) => (await API.post('/auth/reset-password', { token, new_password: newPassword })).data;
export const dispatchAlerts = async () => (await API.post('/analytics/alerts/dispatch/')).data;

// ── Smart Grid Telemetry, STLF Forecasting, Hybrid Anomalies & ToU Slabs ──

export const fetchSmartMeters = async () => (await API.get('/meters/')).data;
export const createSmartMeter = async (payload) => (await API.post('/meters/', payload)).data;
export const updateSmartMeter = async (meterId, payload) => (await API.patch(`/meters/${meterId}`, payload)).data;
export const deleteSmartMeter = async (meterId) => API.delete(`/meters/${meterId}`);

export const ingestTelemetry = async (payload) => (await API.post('/telemetry/ingest', payload)).data;
export const simulateMeterTelemetry = async (meterId, payload = { days: 14, inject_anomalies: true, anomaly_profile: 'mixed' }) =>
  (await API.post(`/telemetry/simulate/${meterId}`, payload, { timeout: 30000 })).data;
export const uploadTelemetryCSV = async (meterId, file) => {
  const formData = new FormData();
  formData.append('file', file);
  return (await API.post(`/telemetry/upload-csv`, formData, { params: { meter_id: meterId }, timeout: 30000 })).data;
};
export const fetchTelemetryReadings = async (meterId, limit = 168) =>
  (await API.get(`/telemetry/readings/${meterId}`, { params: { limit } })).data;
export const fetchFeatureMatrix = async (meterId, sampleSize = 12) =>
  (await API.get(`/ml/features/${meterId}`, { params: { sample_size: sampleSize } })).data;

export const trainStlfModels = async (meterId, horizonHours = 24) =>
  (await API.post(`/forecasts/train/${meterId}`, null, { params: { horizon_hours: horizonHours }, timeout: 60000 })).data;
export const generateMeterForecast = async (meterId, horizonHours = 24) =>
  (await API.post(`/forecasts/generate/${meterId}`, null, { params: { horizon_hours: horizonHours }, timeout: 30000 })).data;
export const fetchMeterForecasts = async (meterId, horizonHours = 168) =>
  (await API.get(`/forecasts/${meterId}`, { params: { horizon_hours: horizonHours } })).data;
export const promoteMlModel = async (modelId) => (await API.post(`/ml/models/${modelId}/promote`)).data;

export const fetchAnomalies = async (meterId = null, status = 'all') =>
  (await API.get('/anomalies/', { params: { ...(meterId ? { meter_id: meterId } : {}), status } })).data;
export const scanMeterAnomalies = async (meterId) => (await API.post(`/anomalies/scan/${meterId}`)).data;
export const resolveAnomaly = async (alertId, payload) => (await API.patch(`/anomalies/${alertId}`, payload)).data;
export const runAnomalyBenchmark = async (meterId) => (await API.post(`/anomalies/benchmark/${meterId}`)).data;

export const fetchTariffSlabs = async () => (await API.get('/tariffs/slabs/')).data;
export const createTariffSlab = async (payload) => (await API.post('/tariffs/slabs/', payload)).data;
export const deleteTariffSlab = async (slabId) => API.delete(`/tariffs/slabs/${slabId}`);
export const fetchTariffProjection = async (meterId) => (await API.get(`/tariffs/projection/${meterId}`)).data;

export const downloadAuditPdfReport = async (meterId = null) =>
  (await API.get('/reports/audit.pdf', { params: meterId ? { meter_id: meterId } : {}, responseType: 'blob', timeout: 30000 })).data;
export const downloadAuditCsvReport = async (meterId = null) =>
  (await API.get('/reports/audit.csv', { params: meterId ? { meter_id: meterId } : {}, responseType: 'blob', timeout: 30000 })).data;

export default API;
