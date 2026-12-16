import { useEffect, useMemo, useState } from 'react';
import { CircleMarker, MapContainer, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';

const TILE_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';

function PortfolioMapSync({ selectedSite }) {
  const map = useMap();
  const siteId = selectedSite?.id ?? null;
  const siteLat = selectedSite?.latitude ?? null;
  const siteLon = selectedSite?.longitude ?? null;

  useEffect(() => {
    const timer = setTimeout(() => {
      map.invalidateSize();
    }, 120);
    return () => clearTimeout(timer);
  }, [map]);

  useEffect(() => {
    if (siteId == null || siteLat == null || siteLon == null) return;
    const lat = Number(siteLat);
    const lon = Number(siteLon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    map.flyTo([lat, lon], 14, { duration: 0.65 });
  }, [map, siteId, siteLat, siteLon]);

  return null;
}

function PortfolioMapClickHandler({ canManage, onPickPoint }) {
  useMapEvents({
    click(event) {
      if (!canManage) return;
      onPickPoint([event.latlng.lat, event.latlng.lng]);
    },
  });
  return null;
}

export default function PortfolioMapView({
  sites,
  selectedSite,
  canManage,
  onSelectSite,
  onAddAtPoint,
  onPinSelectedAtPoint,
}) {
  const [draftPin, setDraftPin] = useState(null);

  const mappedSites = useMemo(
    () => sites.filter((site) => site.latitude != null && site.longitude != null && Number.isFinite(Number(site.latitude)) && Number.isFinite(Number(site.longitude))),
    [sites],
  );

  const initialCenter = useMemo(() => {
    if (selectedSite && selectedSite.latitude != null && selectedSite.longitude != null) {
      return [Number(selectedSite.latitude), Number(selectedSite.longitude)];
    }
    if (mappedSites.length) {
      return [Number(mappedSites[0].latitude), Number(mappedSites[0].longitude)];
    }
    return [22.9734, 78.6569];
  }, [mappedSites, selectedSite]);

  const initialZoom = selectedSite?.latitude != null ? 14 : (mappedSites.length ? 11 : 4);
  const selectedMissingPin = Boolean(selectedSite && (selectedSite.latitude == null || selectedSite.longitude == null));

  return (
    <div className="ss-map-canvas-wrap">
      <MapContainer className="ss-location-map" center={initialCenter} zoom={initialZoom} scrollWheelZoom attributionControl={false}>
        <TileLayer url={TILE_URL} />
        <PortfolioMapSync selectedSite={selectedSite} />
        <PortfolioMapClickHandler canManage={canManage} onPickPoint={(coords) => setDraftPin(coords)} />

        {mappedSites.map((site) => {
          const isSelected = selectedSite?.id === site.id;
          return (
            <CircleMarker
              key={site.id}
              center={[Number(site.latitude), Number(site.longitude)]}
              radius={isSelected ? 10 : 7}
              pathOptions={isSelected
                ? { color: '#294025', fillColor: '#a9cf77', fillOpacity: 0.96, weight: 3 }
                : { color: '#4d6146', fillColor: '#d7e6c0', fillOpacity: 0.9, weight: 2 }}
              eventHandlers={{
                click: (event) => {
                  if (event?.originalEvent) event.originalEvent.stopPropagation();
                  setDraftPin(null);
                  onSelectSite(site.id);
                },
              }}
            >
              <Tooltip direction="top" offset={[0, -8]}>
                {site.name}
                {site.city ? ` · ${site.city}` : ''}
              </Tooltip>
            </CircleMarker>
          );
        })}

        {draftPin && (
          <CircleMarker
            center={draftPin}
            radius={8}
            pathOptions={{ color: '#8a5d2e', fillColor: '#f2c16b', fillOpacity: 0.95, weight: 2.5 }}
          />
        )}
      </MapContainer>

      {draftPin && (
        <div className="ss-map-point-bar" role="status">
          <div className="ss-map-point-meta">
            <strong>{draftPin[0].toFixed(5)}, {draftPin[1].toFixed(5)}</strong>
            <span>Pointed on map</span>
          </div>
          <div className="ss-map-popup-actions">
            <button
              type="button"
              className="ss-map-popup-btn"
              onClick={() => {
                const picked = draftPin;
                setDraftPin(null);
                onAddAtPoint(picked);
              }}
            >
              Add building here
            </button>
            {selectedMissingPin && (
              <button
                type="button"
                className="ss-map-popup-btn ss-map-popup-btn-secondary"
                onClick={() => {
                  const picked = draftPin;
                  setDraftPin(null);
                  onPinSelectedAtPoint(picked);
                }}
              >
                Pin {selectedSite.name} here
              </button>
            )}
            <button
              type="button"
              className="ss-map-popup-btn ss-map-popup-btn-secondary"
              aria-label="Clear pointed location"
              onClick={() => setDraftPin(null)}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
