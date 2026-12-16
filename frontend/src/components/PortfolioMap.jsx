import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Building2, Check, ChevronRight, Clock3, Edit3, FileImage, FileText, MapPin, Plus, Trash2, UploadCloud, X, Zap } from 'lucide-react';
import { errorMessage, fetchSiteSchematic } from '../services/api';
import { roomEstimate } from '../utils/energyModel';
import { mergeAutoFilledSiteDraft, reverseGeocodeLocation } from '../utils/geocoding';

const LocationPinPicker = lazy(() => import('./LocationPinPicker'));
const PortfolioMapView = lazy(() => import('./PortfolioMapView'));

const emptyDraft = (state) => ({ name: '', address: '', city: '', state: state || 'West Bengal', latitude: '', longitude: '' });

function readGoogleMapsCoordinates(value) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase();
  const isGoogleMaps = host === 'maps.app.goo.gl'
    || host === 'goo.gl'
    || /(^|\.)google\.(com|in|co\.in|[a-z]{2,3})(\.[a-z]{2})?$/.test(host);
  if (!['http:', 'https:'].includes(url.protocol) || !isGoogleMaps) return null;

  let decodedUrl;
  try {
    decodedUrl = decodeURIComponent(url.href);
  } catch {
    decodedUrl = url.href;
  }
  const patterns = [
    /@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/,
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /(-?\d{1,2}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)/,
  ];
  for (const pattern of patterns) {
    const match = decodedUrl.match(pattern);
    if (!match) continue;
    const latitude = Number(match[1]);
    const longitude = Number(match[2]);
    if (latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180) {
      return { latitude, longitude };
    }
  }
  return null;
}

export default function PortfolioMap({
  sites, rooms, role, isDemo, organization, onCreateSite, onUpdateSite,
  onUploadSchematic, onClearSchematic, onMoveRoom, onSelectRoom, onAddRoom,
  onDeleteRoom, onDeleteBlock,
}) {
  const canManage = role !== 'staff';
  const [requestedSiteId, setSelectedSiteId] = useState(null);
  const [siteModal, setSiteModal] = useState(false);
  const [editingSite, setEditingSite] = useState(null);
  const [siteDraft, setSiteDraft] = useState(emptyDraft(organization.state));
  const [locationMethod, setLocationMethod] = useState('map');
  const [googleMapsLink, setGoogleMapsLink] = useState('');
  const [siteBusy, setSiteBusy] = useState(false);
  const [siteError, setSiteError] = useState('');
  const [uploadBusy, setUploadBusy] = useState(false);
  const [schematicPreview, setSchematicPreview] = useState(null);
  const [schematicError, setSchematicError] = useState(null);
  const [schematicVersion, setSchematicVersion] = useState(0);
  const [confirmClearSiteId, setConfirmClearSiteId] = useState(null);
  const [locationError, setLocationError] = useState('');
  const [movingRoomId, setMovingRoomId] = useState(null);
  const [confirmDeleteRoomId, setConfirmDeleteRoomId] = useState(null);
  const [confirmDeleteBlock, setConfirmDeleteBlock] = useState(null);
  const [deletingTarget, setDeletingTarget] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupStatus, setLookupStatus] = useState('');
  const fileInput = useRef(null);
  const manualFieldsRef = useRef(new Set());
  const geocodeAbortRef = useRef(null);

  const selectedSiteId = sites.some((site) => site.id === requestedSiteId) ? requestedSiteId : (sites[0]?.id ?? null);
  const selectedSite = sites.find((site) => site.id === selectedSiteId) || null;
  const siteRooms = useMemo(() => selectedSite
    ? rooms.filter((room) => Number(room.site_id) === Number(selectedSite.id))
    : [], [rooms, selectedSite]);
  const blocks = useMemo(() => {
    const grouped = new Map();
    for (const room of siteRooms) {
      const block = String(room.block || '').split('·')[0].trim() || 'Unassigned block';
      if (!grouped.has(block)) grouped.set(block, []);
      grouped.get(block).push(room);
    }
    return [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [siteRooms]);

  useEffect(() => {
    if (!siteModal) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !siteBusy) setSiteModal(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [siteModal, siteBusy]);

  useEffect(() => {
    let active = true;
    let objectUrl = '';
    if (!selectedSite?.has_schematic) return () => { active = false; };
    if (selectedSite.schematic_data_url) return () => { active = false; };
    fetchSiteSchematic(selectedSite.id).then((blob) => {
      if (!active) return;
      objectUrl = URL.createObjectURL(blob);
      setSchematicPreview({ siteId: selectedSite.id, src: objectUrl });
    }).catch(() => {
      if (active) setSchematicError({ siteId: selectedSite.id, message: 'Could not load this saved schematic. Try refreshing the workspace.' });
    });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [selectedSite?.id, selectedSite?.has_schematic, selectedSite?.schematic_data_url, selectedSite?.schematic_filename, schematicVersion]);

  useEffect(() => () => {
    if (geocodeAbortRef.current) geocodeAbortRef.current.abort();
  }, []);

  useEffect(() => {
    if (!siteModal) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !siteBusy) {
        if (geocodeAbortRef.current) geocodeAbortRef.current.abort();
        setSiteModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [siteModal, siteBusy]);

  const applyCoordinatesAndAutofill = async (latitude, longitude) => {
    const latNum = Number(latitude);
    const lonNum = Number(longitude);
    if (!Number.isFinite(latNum) || !Number.isFinite(lonNum)) return;

    const latStr = latNum.toFixed(6);
    const lonStr = lonNum.toFixed(6);
    setSiteDraft((current) => ({ ...current, latitude: latStr, longitude: lonStr }));
    setSiteError('');

    if (geocodeAbortRef.current) geocodeAbortRef.current.abort();
    const controller = new AbortController();
    geocodeAbortRef.current = controller;
    setLookupBusy(true);
    setLookupStatus('Looking up address details…');

    try {
      const details = await reverseGeocodeLocation(latNum, lonNum, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setSiteDraft((current) => mergeAutoFilledSiteDraft(current, details, manualFieldsRef.current));
      const filled = [details.name, details.address, details.city, details.state].some(Boolean);
      setLookupStatus(filled ? 'Location details filled automatically.' : '');
    } catch (error) {
      if (error?.name !== 'AbortError') {
        setLookupStatus('');
      }
    } finally {
      if (geocodeAbortRef.current === controller) {
        setLookupBusy(false);
      }
    }
  };

  const updateDraftField = (field, value) => {
    if (String(value).trim() === '') {
      manualFieldsRef.current.delete(field);
    } else {
      manualFieldsRef.current.add(field);
    }
    setSiteDraft((current) => ({ ...current, [field]: value }));
  };

  const openSiteModal = (site = null, initialCoordinates = null) => {
    if (geocodeAbortRef.current) geocodeAbortRef.current.abort();
    setEditingSite(site);
    const nextDraft = site ? {
      name: site.name,
      address: site.address || '',
      city: site.city || '',
      state: site.state || organization.state || 'West Bengal',
      latitude: site.latitude ?? '',
      longitude: site.longitude ?? '',
    } : emptyDraft(organization.state);

    const manual = new Set();
    if (site) {
      if (String(nextDraft.name).trim()) manual.add('name');
      if (String(nextDraft.address).trim()) manual.add('address');
      if (String(nextDraft.city).trim()) manual.add('city');
      if (String(nextDraft.state).trim()) manual.add('state');
    }
    manualFieldsRef.current = manual;

    setSiteDraft(nextDraft);
    setSiteError('');
    setLookupBusy(false);
    setLookupStatus('');
    setLocationMethod('map');
    setGoogleMapsLink('');
    setSiteModal(true);

    if (Array.isArray(initialCoordinates) && initialCoordinates.length === 2) {
      applyCoordinatesAndAutofill(initialCoordinates[0], initialCoordinates[1]);
    }
  };

  const importGoogleMapsLink = () => {
    const coordinates = readGoogleMapsCoordinates(googleMapsLink);
    if (!coordinates) {
      setSiteError('This link has no readable pin. Open it in Google Maps and copy the full address-bar URL, or choose “Mark on map”.');
      return;
    }
    applyCoordinatesAndAutofill(coordinates.latitude, coordinates.longitude);
  };

  const saveSite = async (event) => {
    event.preventDefault();
    setSiteError('');
    const hasLatitude = String(siteDraft.latitude).trim() !== '';
    const hasLongitude = String(siteDraft.longitude).trim() !== '';
    if (hasLatitude !== hasLongitude) {
      setSiteError('Enter both coordinates to place a map pin, or leave both blank.');
      return;
    }
    const payload = {
      name: siteDraft.name.trim(),
      address: siteDraft.address.trim(),
      city: siteDraft.city.trim(),
      state: siteDraft.state,
      latitude: hasLatitude ? Number(siteDraft.latitude) : null,
      longitude: hasLongitude ? Number(siteDraft.longitude) : null,
    };
    setSiteBusy(true);
    try {
      const saved = editingSite ? await onUpdateSite(editingSite.id, payload) : await onCreateSite(payload);
      setSelectedSiteId(saved.id);
      setSiteModal(false);
    } catch (error) {
      setSiteError(errorMessage(error, error?.message || 'Could not save this location.'));
    } finally {
      setSiteBusy(false);
    }
  };

  const uploadSchematic = async (file) => {
    if (!file || !selectedSite) return;
    const allowed = /\.(png|jpe?g|webp|pdf)$/i.test(file.name);
    if (!allowed) {
      setSchematicError({ siteId: selectedSite.id, message: 'Choose a PNG, JPG, WEBP or PDF schematic.' });
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setSchematicError({ siteId: selectedSite.id, message: 'Choose a schematic that is 10 MB or smaller.' });
      return;
    }
    setSchematicError(null);
    setUploadBusy(true);
    try {
      await onUploadSchematic(selectedSite.id, file);
      setSchematicPreview(null);
      setSchematicVersion((v) => v + 1);
      setConfirmClearSiteId(null);
    } catch (error) {
      setSchematicError({ siteId: selectedSite.id, message: errorMessage(error, error?.message || 'Could not upload this schematic.') });
    } finally {
      setUploadBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const clearSchematic = async () => {
    if (!selectedSite) return;
    setUploadBusy(true);
    setSchematicError(null);
    try {
      await onClearSchematic(selectedSite.id);
      setSchematicPreview(null);
      setConfirmClearSiteId(null);
    } catch (error) {
      setSchematicError({ siteId: selectedSite.id, message: errorMessage(error, 'Could not remove this schematic.') });
    } finally {
      setUploadBusy(false);
    }
  };

  const changeRoomSite = async (room, value) => {
    setMovingRoomId(room.id);
    setLocationError('');
    try {
      await onMoveRoom(room.id, Number(value));
    } catch (error) {
      setLocationError(errorMessage(error, 'Could not move this room.'));
    } finally {
      setMovingRoomId(null);
    }
  };

  const removeRoom = async (roomId) => {
    if (!onDeleteRoom) return;
    setDeletingTarget(true);
    setLocationError('');
    try {
      await onDeleteRoom(roomId);
      setConfirmDeleteRoomId(null);
    } catch (error) {
      setLocationError(errorMessage(error, 'Could not delete this room.'));
    } finally {
      setDeletingTarget(false);
    }
  };

  const removeBlock = async (blockName) => {
    if (!onDeleteBlock || !selectedSite) return;
    setDeletingTarget(true);
    setLocationError('');
    try {
      await onDeleteBlock(selectedSite.id, blockName);
      setConfirmDeleteBlock(null);
    } catch (error) {
      setLocationError(errorMessage(error, 'Could not delete this block.'));
    } finally {
      setDeletingTarget(false);
    }
  };

  const hasCoordinates = selectedSite && selectedSite.latitude != null && selectedSite.longitude != null;
  const isPdf = selectedSite?.schematic_filename?.toLowerCase().endsWith('.pdf');
  const mappedCount = sites.filter((site) => site.latitude != null && site.longitude != null).length;
  const currentSchematicError = selectedSite && schematicError?.siteId === selectedSite.id ? schematicError.message : '';
  const currentSchematicPreview = selectedSite?.schematic_data_url
    || (selectedSite && schematicPreview?.siteId === selectedSite.id ? schematicPreview.src : '');

  return (
    <>
      <section id="locations" data-section className="ss-locations-section">
        <div className="ss-section-caption"><span>YOUR ORGANIZATION · LOCATIONS</span><span>{String(sites.length).padStart(2, '0')} SITES</span></div>
        <div className="ss-locations-heading">
          <div>
            <div className="ss-kicker"><span className="ss-kicker-dot" /> BUILDINGS &amp; FLOOR PLANS</div>
            <h2>Every building,<br /><em>on the map.</em></h2>
            <p>Pick a building below to see its map pin, floors, rooms, and appliances.</p>
          </div>
          {canManage && <button className="ss-button ss-button-primary" onClick={() => openSiteModal()}><Plus size={15} /> Add building</button>}
        </div>

        <div className="ss-location-layout">
          <aside className="ss-location-list ss-card">
            <div className="ss-location-list-head"><span>ORGANIZATION LOCATIONS</span><small>{mappedCount} mapped</small></div>
            {sites.length ? sites.map((site) => {
              const count = rooms.filter((room) => Number(room.site_id) === Number(site.id)).length;
              const selected = selectedSite?.id === site.id;
              return <button className={'ss-location-item' + (selected ? ' is-selected' : '')} key={site.id} onClick={() => setSelectedSiteId(site.id)} aria-pressed={selected}>
                <span className="ss-location-pin"><MapPin size={15} /></span>
                <span className="ss-location-copy"><strong>{site.name}</strong><small>{[site.city, site.state].filter(Boolean).join(', ') || 'Location details needed'}</small></span>
                <span className="ss-location-count">{count}<small>rooms</small></span>
                <ChevronRight size={14} className="ss-location-chevron" />
              </button>;
            }) : <div className="ss-location-list-empty"><MapPin size={18} /><strong>No locations yet</strong><span>Add a site to start the map.</span></div>}
            {canManage && selectedSite && <div className="ss-location-list-actions"><button className="ss-location-edit" onClick={() => openSiteModal(selectedSite)}><Edit3 size={13} /> Edit selected location</button>{onAddRoom && <button className="ss-location-edit" onClick={() => onAddRoom(selectedSite.id)}><Plus size={13} /> Add room</button>}</div>}
            <div className="ss-location-privacy"><Building2 size={14} /><span>Visible to this organization’s team. Other organizations remain private.</span></div>
          </aside>

          <div className="ss-map-card ss-card">
            <div className="ss-map-card-head"><div><span>LOCATION MAP</span><strong>{selectedSite?.name || 'Add your first location'}</strong></div>{selectedSite && hasCoordinates && <a href={`https://www.openstreetmap.org/?mlat=${selectedSite.latitude}&mlon=${selectedSite.longitude}#map=15/${selectedSite.latitude}/${selectedSite.longitude}`} target="_blank" rel="noreferrer">Open map <ArrowUpRight size={13} /></a>}</div>
            {mappedCount > 0 ? (
              <Suspense fallback={<div className="ss-map-empty">Loading map…</div>}>
                <PortfolioMapView
                  sites={sites}
                  selectedSite={selectedSite}
                  canManage={canManage}
                  onSelectSite={(siteId) => setSelectedSiteId(siteId)}
                  onAddAtPoint={(coords) => openSiteModal(null, coords)}
                  onPinSelectedAtPoint={(coords) => selectedSite && openSiteModal(selectedSite, coords)}
                />
              </Suspense>
            ) : <div className="ss-map-empty"><span className="ss-map-orbit"><MapPin size={21} /></span><strong>{selectedSite ? 'Pin this location on the map' : 'Your organization map starts here'}</strong><span>{selectedSite ? 'Choose the site on the map or paste a Google Maps link.' : 'Add a location, then mark its spot on the map.'}</span>{canManage && <button className="ss-text-action" onClick={() => openSiteModal(selectedSite)}>{selectedSite ? 'Choose a map pin' : 'Add a location'} <ChevronRight size={14} /></button>}</div>}
          </div>
        </div>

        {selectedSite && <div className="ss-building-view">
          <div className="ss-building-view-head">
            <div><div className="ss-kicker"><span className="ss-kicker-dot" /> {selectedSite.name.toUpperCase()}</div><h3>Blocks & rooms</h3><p>{siteRooms.length} monitored spaces · Select a room to see equipment and schedules.</p></div>
            {canManage && <div className="ss-building-view-actions"><input ref={fileInput} type="file" className="ss-hidden-input" accept=".png,.jpg,.jpeg,.webp,.pdf,image/png,image/jpeg,image/webp,application/pdf" onChange={(event) => uploadSchematic(event.target.files?.[0])} /><button className="ss-button ss-button-quiet" disabled={uploadBusy} onClick={() => fileInput.current?.click()}>{uploadBusy ? <span className="ss-spin"><UploadCloud size={14} /></span> : <UploadCloud size={14} />}{selectedSite.has_schematic ? 'Replace floor plan' : 'Upload floor plan'}</button>{onAddRoom && <button className="ss-button ss-button-primary" onClick={() => onAddRoom(selectedSite.id)}><Plus size={14} /> Add room</button>}</div>}
          </div>
          {locationError && <div className="ss-location-operation-error" role="status">{locationError}</div>}
          {currentSchematicError && <div className="ss-schematic-error" role="status">{currentSchematicError}</div>}
          <div className="ss-building-view-grid">
            <div className="ss-schematic-card ss-card">
              <div className="ss-schematic-card-head">
                <span><FileImage size={14} /> FLOOR PLAN (OPTIONAL)</span>
                {selectedSite.has_schematic && canManage && (
                  confirmClearSiteId === selectedSite.id ? (
                    <div className="ss-inline-confirm">
                      <button type="button" className="ss-inline-confirm-danger" onClick={clearSchematic} disabled={uploadBusy}>Remove</button>
                      <button type="button" className="ss-inline-confirm-cancel" onClick={() => setConfirmClearSiteId(null)} disabled={uploadBusy}>Keep</button>
                    </div>
                  ) : (
                    <button type="button" onClick={() => setConfirmClearSiteId(selectedSite.id)} disabled={uploadBusy} aria-label="Remove floor plan" title="Remove floor plan"><X size={14} /></button>
                  )
                )}
              </div>
              {selectedSite.has_schematic ? currentSchematicError ? <div className="ss-schematic-empty"><FileText size={20} /><span>{currentSchematicError}</span></div> : !currentSchematicPreview ? <div className="ss-schematic-empty"><span className="ss-spin"><UploadCloud size={18} /></span><span>Loading saved floor plan…</span></div> : isPdf ? <iframe className="ss-schematic-pdf" src={currentSchematicPreview} title={`${selectedSite.name} floor plan`} /> : <img className="ss-schematic-image" src={currentSchematicPreview} alt={`${selectedSite.name} floor plan`} /> : <div className="ss-schematic-empty"><span className="ss-schematic-symbol"><Building2 size={21} /></span><strong>Rooms work fine without a floor plan.</strong><span>Optional: upload a PNG, JPG, WEBP or PDF floor plan if you want to see it beside your rooms.</span>{canManage && <button className="ss-text-action" onClick={() => fileInput.current?.click()}>Upload a floor plan <UploadCloud size={13} /></button>}</div>}
              {selectedSite.has_schematic && <div className="ss-schematic-filename"><FileText size={12} />{selectedSite.schematic_filename || 'Building schematic'}<span>PRIVATE TO THIS ORGANIZATION</span></div>}
            </div>

            <div className="ss-blocks-panel">
              {blocks.length ? blocks.map(([block, blockRooms]) => <section className="ss-block-card ss-card" key={block}>
                <div className="ss-block-card-head">
                  <span className="ss-block-icon"><Building2 size={14} /></span>
                  <div><span>BLOCK</span><strong>{block}</strong></div>
                  <small>{String(blockRooms.length).padStart(2, '0')} ROOMS</small>
                  {canManage && onDeleteBlock && (
                    confirmDeleteBlock === block ? (
                      <div className="ss-inline-confirm">
                        <button type="button" className="ss-inline-confirm-danger" disabled={deletingTarget} onClick={() => removeBlock(block)}>Delete block</button>
                        <button type="button" className="ss-inline-confirm-cancel" disabled={deletingTarget} onClick={() => setConfirmDeleteBlock(null)}>Keep</button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="ss-block-delete-btn"
                        aria-label={`Delete block ${block}`}
                        title={`Delete ${block} and its rooms`}
                        onClick={() => { setConfirmDeleteRoomId(null); setConfirmDeleteBlock(block); }}
                      >
                        <Trash2 size={14} />
                      </button>
                    )
                  )}
                </div>
                <div className="ss-room-map-grid">{blockRooms.map((room) => {
                  const estimate = roomEstimate(room, organization.tariffRate, organization.carbonFactor, organization.operatingHours);
                  const confirmingRoom = confirmDeleteRoomId === room.id;
                  return <article className="ss-room-map-tile" key={room.id}>
                    <div className="ss-room-tile-top">
                      <button className="ss-room-map-open" onClick={() => onSelectRoom(room)}>
                        <span className="ss-room-tile-mark"><Building2 size={13} /></span><strong>{room.name}</strong>
                        <span className="ss-room-tile-meta"><span><Zap size={11} /> {numberForLoad(estimate.connectedKw)} kW</span><span><Clock3 size={11} /> {(room.schedules || []).length} schedules</span></span>
                      </button>
                      {canManage && onDeleteRoom && (
                        confirmingRoom ? (
                          <div className="ss-inline-confirm ss-room-delete-confirm">
                            <button type="button" className="ss-inline-confirm-danger" disabled={deletingTarget} onClick={() => removeRoom(room.id)}>Delete</button>
                            <button type="button" className="ss-inline-confirm-cancel" disabled={deletingTarget} onClick={() => setConfirmDeleteRoomId(null)}>Keep</button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="ss-room-delete-btn"
                            aria-label={`Delete room ${room.name}`}
                            title={`Delete ${room.name}`}
                            onClick={() => { setConfirmDeleteBlock(null); setConfirmDeleteRoomId(room.id); }}
                          >
                            <Trash2 size={13} />
                          </button>
                        )
                      )}
                    </div>
                    {canManage && sites.length > 1 && <label className="ss-room-move">Location<select value={room.site_id ?? ''} disabled={movingRoomId === room.id} onChange={(event) => changeRoomSite(room, event.target.value)} aria-label={`Location for ${room.name}`}>{sites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}</select></label>}
                  </article>;
                })}</div>
              </section>) : <div className="ss-block-empty ss-card"><Building2 size={20} /><strong>No rooms are assigned here yet.</strong><span>Add a room with its appliances and schedules, or move an existing room to {selectedSite.name}.</span>{canManage && onAddRoom && <button className="ss-button ss-button-primary" onClick={() => onAddRoom(selectedSite.id)}><Plus size={14} /> Add room to {selectedSite.name}</button>}</div>}
            </div>
          </div>
        </div>}
        {isDemo && <p className="ss-map-demo-note"><Check size={13} /> Demo map pins and site names are illustrative. Changes and schematic uploads stay in this browser session.</p>}
      </section>

      {siteModal && <div className="ss-modal-backdrop" role="presentation" onClick={() => !siteBusy && setSiteModal(false)}>
        <section className="ss-form-modal ss-location-modal" role="dialog" aria-modal="true" aria-labelledby="ss-location-modal-title" onClick={(event) => event.stopPropagation()}>
          <button className="ss-modal-close" onClick={() => setSiteModal(false)} aria-label="Close location form"><X size={16} /></button>
          <div className="ss-modal-copy"><div className="ss-kicker"><span className="ss-kicker-dot" /> ORGANIZATION LOCATIONS</div><h2 id="ss-location-modal-title">{editingSite ? <>Update this<br /><em>location.</em></> : <>Add a new<br /><em>location.</em></>}</h2><p>Locations are visible to members of this organization only. Mark the site on the map or use a full Google Maps link.</p></div>
          <form className="ss-form-grid" onSubmit={saveSite}>
            <label className="ss-form-field ss-field-wide"><span>LOCATION NAME</span><input required minLength="2" maxLength="120" value={siteDraft.name} onChange={(event) => updateDraftField('name', event.target.value)} placeholder="North campus, office, plant…" /></label>
            <label className="ss-form-field ss-field-wide"><span>ADDRESS <small>OPTIONAL</small></span><input maxLength="240" value={siteDraft.address} onChange={(event) => updateDraftField('address', event.target.value)} placeholder="Street or area" /></label>
            <label className="ss-form-field"><span>CITY</span><input maxLength="100" value={siteDraft.city} onChange={(event) => updateDraftField('city', event.target.value)} placeholder="City" /></label>
            <label className="ss-form-field"><span>STATE / REGION</span><input required minLength="2" maxLength="80" value={siteDraft.state} onChange={(event) => updateDraftField('state', event.target.value)} placeholder="State or region" /></label>
            <div className="ss-location-picker ss-field-wide">
              <div className="ss-map-method-tabs" role="tablist" aria-label="Choose location pin method">
                <button type="button" role="tab" aria-selected={locationMethod === 'map'} className={locationMethod === 'map' ? 'is-active' : ''} onClick={() => { setLocationMethod('map'); setSiteError(''); }}>Mark on map</button>
                <button type="button" role="tab" aria-selected={locationMethod === 'link'} className={locationMethod === 'link' ? 'is-active' : ''} onClick={() => { setLocationMethod('link'); setSiteError(''); }}>Google Maps link</button>
              </div>
              {locationMethod === 'map' ? <>
                <Suspense fallback={<div className="ss-map-picker ss-map-picker-loading">Loading map…</div>}>
                  <LocationPinPicker latitude={siteDraft.latitude} longitude={siteDraft.longitude} onPick={([latitude, longitude]) => applyCoordinatesAndAutofill(latitude, longitude)} />
                </Suspense>
              </> : <div className="ss-map-link-entry">
                <label className="ss-form-field"><span>GOOGLE MAPS URL <small>WITH PIN</small></span><input type="url" value={googleMapsLink} onChange={(event) => setGoogleMapsLink(event.target.value)} placeholder="https://www.google.com/maps/..." /></label>
                <button className="ss-button ss-button-primary ss-map-link-button" type="button" onClick={importGoogleMapsLink}>Use this map link <ChevronRight size={14} /></button>
                <p>Use a full link with a dropped pin. If you copied a short share link, open it in Google Maps and copy the full address-bar URL.</p>
              </div>}
              <div className="ss-map-pin-status"><span><MapPin size={13} />{siteDraft.latitude !== '' && siteDraft.longitude !== '' ? `${Number(siteDraft.latitude).toFixed(5)}, ${Number(siteDraft.longitude).toFixed(5)}` : 'No pin selected'}{lookupStatus ? <em className={lookupBusy ? 'ss-map-lookup-busy' : 'ss-map-lookup-done'}> · {lookupStatus}</em> : null}</span>{siteDraft.latitude !== '' && <button type="button" onClick={() => { if (geocodeAbortRef.current) geocodeAbortRef.current.abort(); setLookupBusy(false); setLookupStatus(''); setSiteDraft((current) => ({ ...current, latitude: '', longitude: '' })); }}>Clear pin <X size={12} /></button>}</div>
            </div>
            {siteError && <div className="ss-auth-error ss-field-wide" role="alert">{siteError}</div>}
            <div className="ss-form-actions ss-field-wide"><span><MapPin size={13} /> Map pin is optional.</span><button className="ss-button ss-button-primary" type="submit" disabled={siteBusy}>{siteBusy ? 'Saving…' : editingSite ? 'Save location' : 'Add location'} <ChevronRight size={14} /></button></div>
          </form>
        </section>
      </div>}
    </>
  );
}

function numberForLoad(value) {
  return Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 1 });
}
