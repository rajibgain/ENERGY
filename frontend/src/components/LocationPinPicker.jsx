import { useEffect } from 'react';
import { CircleMarker, MapContainer, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';

const TILE_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';

function MapViewportSync({ latitude, longitude }) {
  const map = useMap();

  useEffect(() => {
    const timer = setTimeout(() => {
      map.invalidateSize();
    }, 120);
    return () => clearTimeout(timer);
  }, [map]);

  useEffect(() => {
    if (latitude == null || longitude == null) return;
    const targetZoom = Math.max(map.getZoom(), 14);
    map.setView([latitude, longitude], targetZoom, { animate: true });
  }, [map, latitude, longitude]);

  return null;
}

function MapPinPicker({ position, onPick }) {
  useMapEvents({
    click(event) {
      onPick([event.latlng.lat, event.latlng.lng]);
    },
  });
  return position ? (
    <CircleMarker
      center={position}
      radius={9}
      pathOptions={{ color: '#405b38', fillColor: '#a9cf77', fillOpacity: 0.95, weight: 3 }}
    />
  ) : null;
}

export default function LocationPinPicker({ latitude, longitude, onPick }) {
  const hasPosition = latitude !== '' && longitude !== '' && Number.isFinite(Number(latitude)) && Number.isFinite(Number(longitude));
  const position = hasPosition ? [Number(latitude), Number(longitude)] : null;

  return (
    <>
      <p className="ss-map-picker-help">Click anywhere on the map to drop a pin — address, city, and state will fill in automatically.</p>
      <MapContainer className="ss-map-picker" center={position || [22.9734, 78.6569]} zoom={position ? 14 : 4} scrollWheelZoom attributionControl={false}>
        <TileLayer url={TILE_URL} />
        <MapViewportSync latitude={position?.[0] ?? null} longitude={position?.[1] ?? null} />
        <MapPinPicker position={position} onPick={onPick} />
      </MapContainer>
    </>
  );
}
