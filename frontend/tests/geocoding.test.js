import test from 'node:test';
import assert from 'node:assert/strict';

import {
  extractLocationDetailsFromBigDataCloud,
  extractLocationDetailsFromNominatim,
  mergeAutoFilledSiteDraft,
} from '../src/utils/geocoding.js';

test('extractLocationDetailsFromNominatim extracts name, street address, city, and state', () => {
  const result = extractLocationDetailsFromNominatim({
    name: 'Presidency University',
    display_name: 'Presidency University, 86/1, College Street, Bowbazar, Kolkata, West Bengal, 700073, India',
    address: {
      house_number: '86/1',
      road: 'College Street',
      suburb: 'Bowbazar',
      city: 'Kolkata',
      state: 'West Bengal',
      postcode: '700073',
    },
  });

  assert.equal(result.name, 'Presidency University');
  assert.equal(result.address, '86/1 College Street, Bowbazar, 700073');
  assert.equal(result.city, 'Kolkata');
  assert.equal(result.state, 'West Bengal');
});

test('extractLocationDetailsFromNominatim falls back to suburb + city when POI name is absent', () => {
  const result = extractLocationDetailsFromNominatim({
    name: '',
    display_name: 'Sector V, Bidhannagar, North 24 Parganas, West Bengal, India',
    address: {
      suburb: 'Sector V',
      city: 'Bidhannagar',
      state: 'West Bengal',
    },
  });

  assert.equal(result.name, 'Sector V, Bidhannagar');
  assert.equal(result.address, 'Sector V');
  assert.equal(result.city, 'Bidhannagar');
  assert.equal(result.state, 'West Bengal');
});

test('extractLocationDetailsFromBigDataCloud maps locality and subdivision cleanly', () => {
  const result = extractLocationDetailsFromBigDataCloud({
    locality: 'Powai',
    city: 'Mumbai',
    principalSubdivision: 'Maharashtra',
    countryName: 'India',
  });

  assert.equal(result.name, 'Powai, Mumbai');
  assert.equal(result.city, 'Mumbai');
  assert.equal(result.state, 'Maharashtra');
  assert.match(result.address, /Powai, Mumbai, India/);
});

test('mergeAutoFilledSiteDraft fills empty and non-manual fields while preserving user-typed values', () => {
  const draft = {
    name: 'Custom Science Wing',
    address: '',
    city: 'Old City',
    state: 'West Bengal',
    latitude: '19.076000',
    longitude: '72.877700',
  };
  const manual = new Set(['name']);
  const details = {
    name: 'Bandra Kurla Complex',
    address: 'G Block, Bandra East',
    city: 'Mumbai',
    state: 'Maharashtra',
  };

  const merged = mergeAutoFilledSiteDraft(draft, details, manual);
  assert.equal(merged.name, 'Custom Science Wing');
  assert.equal(merged.address, 'G Block, Bandra East');
  assert.equal(merged.city, 'Mumbai');
  assert.equal(merged.state, 'Maharashtra');
});
