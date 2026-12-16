const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/reverse';
const BIGDATACLOUD_URL = 'https://api.bigdatacloud.net/data/reverse-geocode-client';

function clampText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, maxLength).trim();
}

function firstValid(candidates, minLength = 1) {
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const cleaned = candidate.trim().replace(/\s+/g, ' ');
    if (cleaned.length >= minLength) return cleaned;
  }
  return '';
}

export function extractLocationDetailsFromNominatim(data) {
  if (!data || typeof data !== 'object') {
    return { name: '', address: '', city: '', state: '', displayName: '' };
  }

  const addr = data.address && typeof data.address === 'object' ? data.address : {};
  const city = clampText(
    firstValid([
      addr.city,
      addr.town,
      addr.village,
      addr.municipality,
      addr.city_district,
      addr.county,
      addr.state_district,
    ]),
    100,
  );

  const state = clampText(
    firstValid([
      addr.state,
      addr.region,
      addr.province,
      addr.state_district,
      addr.country,
    ], 2),
    80,
  );

  const streetPart = [addr.house_number, addr.road].filter(Boolean).join(' ').trim();
  const areaPart = firstValid([
    addr.neighbourhood,
    addr.suburb,
    addr.quarter,
    addr.residential,
    addr.locality,
    addr.hamlet,
    addr.industrial,
  ]);
  const addressParts = [streetPart, areaPart, addr.postcode].filter(Boolean);
  let address = clampText(addressParts.join(', '), 240);
  if (!address && typeof data.display_name === 'string') {
    const parts = data.display_name
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part && part !== city && part !== state);
    address = clampText(parts.slice(0, 3).join(', '), 240);
  }

  const poiName = firstValid([
    data.name,
    addr.amenity,
    addr.building,
    addr.university,
    addr.college,
    addr.school,
    addr.hospital,
    addr.office,
    addr.industrial,
    addr.commercial,
  ], 2);

  const fallbackName = firstValid([
    poiName,
    areaPart && city && areaPart !== city ? `${areaPart}, ${city}` : areaPart,
    streetPart && city ? `${streetPart}, ${city}` : streetPart,
    city,
  ], 2);

  return {
    name: clampText(fallbackName, 120),
    address,
    city,
    state,
    displayName: clampText(data.display_name || '', 240),
  };
}

export function extractLocationDetailsFromBigDataCloud(data) {
  if (!data || typeof data !== 'object') {
    return { name: '', address: '', city: '', state: '', displayName: '' };
  }

  const city = clampText(
    firstValid([data.city, data.locality, data.principalSubdivision]),
    100,
  );
  const state = clampText(
    firstValid([data.principalSubdivision, data.countryName], 2),
    80,
  );
  const locality = clampText(data.locality || '', 120);
  const address = clampText(
    [locality, city !== locality ? city : '', data.countryName].filter(Boolean).join(', '),
    240,
  );
  const name = clampText(
    firstValid([
      locality && city && locality !== city ? `${locality}, ${city}` : locality,
      city,
      state,
    ], 2),
    120,
  );

  return {
    name,
    address,
    city,
    state,
    displayName: address,
  };
}

export function mergeAutoFilledSiteDraft(currentDraft, details, manuallyEditedFields = new Set()) {
  if (!details || typeof details !== 'object') return currentDraft;

  const next = { ...currentDraft };
  const applyField = (field, minLength = 1) => {
    const incoming = typeof details[field] === 'string' ? details[field].trim() : '';
    if (incoming.length < minLength) return;
    const isEmpty = String(currentDraft[field] || '').trim() === '';
    if (isEmpty || !manuallyEditedFields.has(field)) {
      next[field] = incoming;
    }
  };

  applyField('name', 2);
  applyField('address', 1);
  applyField('city', 1);
  applyField('state', 2);
  return next;
}

export async function reverseGeocodeLocation(latitude, longitude, { signal } = {}) {
  const lat = Number(latitude);
  const lon = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    throw new Error('Invalid coordinates');
  }

  try {
    const url = `${NOMINATIM_URL}?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&zoom=18&addressdetails=1`;
    const response = await fetch(url, {
      signal,
      headers: {
        Accept: 'application/json',
        'Accept-Language': 'en',
      },
    });
    if (response.ok) {
      const data = await response.json();
      const parsed = extractLocationDetailsFromNominatim(data);
      if (parsed.city || parsed.state || parsed.address || parsed.name) {
        return parsed;
      }
    }
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
  }

  const fallbackUrl = `${BIGDATACLOUD_URL}?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lon)}&localityLanguage=en`;
  const fallbackResponse = await fetch(fallbackUrl, {
    signal,
    headers: { Accept: 'application/json' },
  });
  if (!fallbackResponse.ok) {
    throw new Error('Could not look up address details for this location.');
  }
  const fallbackData = await fallbackResponse.json();
  return extractLocationDetailsFromBigDataCloud(fallbackData);
}
