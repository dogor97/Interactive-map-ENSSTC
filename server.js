const express = require('express');
const axios = require('axios');
const csv = require('csv-parser');
const { createClient } = require('@libsql/client');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  next();
});
app.use(express.static(__dirname));
app.use(express.json());

// Google Sheet CSV URL
const GOOGLE_SHEET_CSV_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vRwngq0R0jUfl3kmNyr-n0XSdf-vfr8qbgNaPUwCzr8bkH_LwAXLgG0Bl4erIBNXy6dnGdXOpksF1eO/pub?gid=572429484&single=true&output=csv';

// Cache object to avoid re-geocoding the same address repeatedly
const geocodeCache = new Map();
const geocodeInFlight = new Map();
const DATA_DIR = path.join(__dirname, 'data');
const VERIFIED_LOCATIONS_PATH = path.join(DATA_DIR, 'verified-locations.json');
const VERIFIED_ENTRIES_PATH = path.join(DATA_DIR, 'verified-entries.json');
const PENDING_ENTRIES_PATH = path.join(DATA_DIR, 'pending-entries.json');
const GEOCODE_CACHE_PATH = path.join(DATA_DIR, 'geocode-cache.json');
const adminSessions = new Set();
const TURSO_DATABASE_URL = process.env.TURSO_DATABASE_URL;
const TURSO_AUTH_TOKEN = process.env.TURSO_AUTH_TOKEN;

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const PHOTON_URL = 'https://photon.komoot.io/api/';
const NOMINATIM_HEADERS = {
  'User-Agent': 'InteractiveMapENSSTC/1.0 (https://github.com/dogor97/Interactive-map-ENSSTC)'
};
const GEOCODER_REQUEST_TIMEOUT_MS = 8000;
const PHOTON_MIN_INTERVAL_MS = 1000;
const NOMINATIM_MIN_INTERVAL_MS = 1100;
const INVALID_LOCATION_VALUES = new Set(['no aplica', 'ninguno', 'sin empleo', 'rural']);
let geocodeQueue = Promise.resolve();
let lastGeocodeAt = 0;
let photonQueue = Promise.resolve();
let lastPhotonAt = 0;

function wait(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

async function requestNominatim(query) {
  return geocodeQueue = geocodeQueue.then(async () => {
    const elapsed = Date.now() - lastGeocodeAt;
    if (elapsed < NOMINATIM_MIN_INTERVAL_MS) {
      await wait(NOMINATIM_MIN_INTERVAL_MS - elapsed);
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await axios.get(NOMINATIM_URL, {
          params: { q: query, format: 'jsonv2', limit: 5, countrycodes: 'co' },
          headers: NOMINATIM_HEADERS,
          timeout: GEOCODER_REQUEST_TIMEOUT_MS
        });
        lastGeocodeAt = Date.now();
        return response.data;
      } catch (error) {
        lastGeocodeAt = Date.now();
        if (error.response?.status !== 429 || attempt === 2) {
          throw error;
        }
        await wait(2000 * (attempt + 1));
      }
    }
  }).catch(error => {
    geocodeQueue = Promise.resolve();
    throw error;
  });
}

async function requestPhoton(query) {
  return photonQueue = photonQueue.then(async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const elapsed = Date.now() - lastPhotonAt;
      if (elapsed < PHOTON_MIN_INTERVAL_MS) {
        await wait(PHOTON_MIN_INTERVAL_MS - elapsed);
      }

      try {
        const response = await axios.get(PHOTON_URL, {
          params: { q: query, limit: 5 },
          headers: NOMINATIM_HEADERS,
          timeout: GEOCODER_REQUEST_TIMEOUT_MS
        });
        lastPhotonAt = Date.now();
        return response.data.features || [];
      } catch (error) {
        lastPhotonAt = Date.now();
        if (error.response?.status !== 429 || attempt === 2) {
          throw error;
        }
        const retryAfter = Number(error.response.headers?.['retry-after']);
        await wait(Number.isFinite(retryAfter) ? retryAfter * 1000 : 3000 * (attempt + 1));
      }
    }
  }).catch(error => {
    photonQueue = Promise.resolve();
    throw error;
  });
}

function normalizeText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['"`]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function loadVerifiedLocations() {
  try {
    const fileContents = fs.readFileSync(VERIFIED_LOCATIONS_PATH, 'utf8');
    const locations = JSON.parse(fileContents);
    return locations && typeof locations === 'object' ? locations : {};
  } catch (error) {
    console.error(`Could not load ${path.basename(VERIFIED_LOCATIONS_PATH)}:`, error.message);
    return {};
  }
}

function loadVerifiedEntries() {
  try {
    const fileContents = fs.readFileSync(VERIFIED_ENTRIES_PATH, 'utf8');
    const entries = JSON.parse(fileContents);
    return entries && typeof entries === 'object' ? entries : {};
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error(`Could not load ${path.basename(VERIFIED_ENTRIES_PATH)}:`, error.message);
    }
    return {};
  }
}

function loadPendingEntries() {
  try {
    const fileContents = fs.readFileSync(PENDING_ENTRIES_PATH, 'utf8');
    const entries = JSON.parse(fileContents);
    return entries && typeof entries === 'object' ? entries : {};
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error(`Could not load ${path.basename(PENDING_ENTRIES_PATH)}:`, error.message);
    }
    return {};
  }
}

function saveVerifiedEntries() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(VERIFIED_ENTRIES_PATH, JSON.stringify(verifiedEntries, null, 2));
}

function savePendingEntries() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(PENDING_ENTRIES_PATH, JSON.stringify(pendingEntries, null, 2));
}

function getPersonKey(person) {
  return crypto.createHash('sha256').update([
    person.id_number,
    person.email,
    person.name,
    person.workplace,
    person.town
  ].map(normalizeText).join('|')).digest('hex');
}

function hasTursoDatabase() {
  return Boolean(TURSO_DATABASE_URL && TURSO_AUTH_TOKEN);
}

const turso = hasTursoDatabase()
  ? createClient({ url: TURSO_DATABASE_URL, authToken: TURSO_AUTH_TOKEN })
  : null;

function tursoEntryFromRow(row) {
  return {
    submission_id: String(row.submission_id),
    name: String(row.name || ''),
    id_number: String(row.id_number || ''),
    phone: String(row.phone || ''),
    email: String(row.email || ''),
    last_degree: String(row.last_degree || ''),
    town: String(row.town || ''),
    workplace: String(row.workplace || ''),
    role: String(row.role || ''),
    education_level: String(row.education_level || ''),
    entity_type: String(row.entity_type || ''),
    context: String(row.context || ''),
    boss_name: String(row.boss_name || ''),
    boss_phone: String(row.boss_phone || ''),
    location: {
      latitude: Number(row.latitude),
      longitude: Number(row.longitude),
      matched_address: row.matched_address || null
    },
    status: String(row.status || ''),
    submitted_at: row.submitted_at || null,
    verified_at: row.verified_at || null
  };
}

async function getTursoEntries(status) {
  if (!turso) return [];
  const result = await turso.execute({
    sql: 'SELECT * FROM submissions WHERE status = ? ORDER BY submitted_at ASC',
    args: [status]
  });
  return result.rows.map(tursoEntryFromRow);
}

async function findTursoPerson(person) {
  if (!turso) return null;
  const result = await turso.execute({
    sql: 'SELECT submission_id FROM submissions WHERE id_number = ? OR email = ? LIMIT 1',
    args: [person.id_number, person.email]
  });
  return result.rows[0] || null;
}

async function insertTursoSubmission(person, location, submittedAt) {
  const submissionId = crypto.randomUUID();
  await turso.execute({
    sql: `INSERT INTO submissions (
      submission_id, name, id_number, phone, email, last_degree, town, workplace,
      role, education_level, entity_type, context, boss_name, boss_phone,
      latitude, longitude, matched_address, status, submitted_at, verified_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, NULL)`,
    args: [
      submissionId, person.name, person.id_number, person.phone, person.email,
      person.last_degree, person.town, person.workplace, person.role,
      person.education_level, person.entity_type, person.context, person.boss_name,
      person.boss_phone, location.latitude, location.longitude,
      location.matched_address, submittedAt
    ]
  });
  return submissionId;
}

async function verifyTursoSubmission(submissionId, person, location) {
  const verifiedAt = new Date().toISOString();
  const result = await turso.execute({
    sql: `UPDATE submissions SET
      name = ?, id_number = ?, phone = ?, email = ?, last_degree = ?, town = ?,
      workplace = ?, role = ?, education_level = ?, entity_type = ?, context = ?,
      boss_name = ?, boss_phone = ?, latitude = ?, longitude = ?,
      matched_address = ?, status = 'verified', verified_at = ?
      WHERE submission_id = ?`,
    args: [
      person.name, person.id_number, person.phone, person.email, person.last_degree,
      person.town, person.workplace, person.role, person.education_level,
      person.entity_type, person.context, person.boss_name, person.boss_phone,
      location.latitude, location.longitude, location.matched_address, verifiedAt,
      submissionId
    ]
  });
  if (!result.rowsAffected) throw new Error('Turso submission was not found.');
}

function isAdmin(req) {
  return Boolean(process.env.ADMIN_PASSWORD)
    && adminSessions.has(req.get('x-admin-session'));
}

function loadGeocodeCache() {
  try {
    const fileContents = fs.readFileSync(GEOCODE_CACHE_PATH, 'utf8');
    const cache = JSON.parse(fileContents);
    return cache && typeof cache === 'object' ? cache : {};
  } catch (error) {
    // It's okay if the file doesn't exist on first run
    if (error.code !== 'ENOENT') {
      console.warn(`Could not load ${path.basename(GEOCODE_CACHE_PATH)}:`, error.message);
    }
    return {};
  }
}

function saveGeocodeCache() {
  try {
    const cacheData = Object.fromEntries(geocodeCache);
    fs.writeFileSync(GEOCODE_CACHE_PATH, JSON.stringify(cacheData, null, 2));
  } catch (error) {
    console.error(`Could not save ${path.basename(GEOCODE_CACHE_PATH)}:`, error.message);
  }
}

const verifiedLocations = loadVerifiedLocations();
const verifiedEntries = loadVerifiedEntries();
const pendingEntries = loadPendingEntries();
const cachedGeodata = loadGeocodeCache();
for (const [key, value] of Object.entries(cachedGeodata)) {
  geocodeCache.set(key, value);
}
console.log(`Loaded ${geocodeCache.size} cached geocode entries from disk`);

function getVerifiedLocation(workplace, town) {
  const candidates = [];

  const cleanWorkplace = normalizeText(workplace);
  const cleanTown = normalizeText(town);

  if (cleanWorkplace && cleanTown) {
    candidates.push(`${cleanWorkplace}|${cleanTown}`);
  }
  if (cleanTown) {
    candidates.push(cleanTown);
  }
  if (cleanWorkplace && cleanTown) {
    candidates.push(`${cleanWorkplace} ${cleanTown}`);
  }

  for (const candidate of candidates) {
    const location = verifiedLocations[candidate];
    if (!location?.verified) continue;

    const latitude = Number(location.latitude);
    const longitude = Number(location.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;

    return {
      latitude,
      longitude,
      matched_address: location.matched_address || null
    };
  }

  return null;
}

function getVerifiedEntry(person) {
  return verifiedEntries[getPersonKey(person)] || null;
}

function getPendingEntry(person) {
  return pendingEntries[getPersonKey(person)] || null;
}

function normalizedIncludes(haystack, needle) {
  const normalizedHaystack = normalizeText(haystack);
  const normalizedNeedle = normalizeText(needle);
  return !normalizedNeedle || normalizedHaystack.includes(normalizedNeedle);
}

function choosePhotonResult(results, workplace, town) {
  const normalizedWorkplace = normalizeText(workplace);
  const normalizedTown = normalizeText(town);

  return results
    .filter(result => result?.geometry?.coordinates?.length === 2)
    .sort((first, second) => scorePhotonResult(second, normalizedWorkplace, normalizedTown)
      - scorePhotonResult(first, normalizedWorkplace, normalizedTown))[0] || null;
}

function scorePhotonResult(result, workplace, town) {
  const properties = result.properties || {};
  const searchableText = normalizeText([
    properties.name,
    properties.city,
    properties.district,
    properties.state,
    properties.country
  ].join(' '));
  let score = properties.countrycode === 'CO' ? 100 : 0;
  if (town && searchableText.includes(normalizeText(town))) score += 50;
  if (workplace && searchableText.includes(normalizeText(workplace))) score += 75;
  return score;
}

function chooseNominatimResult(results, workplace, town) {
  const normalizedWorkplace = normalizeText(workplace);
  const normalizedTown = normalizeText(town);

  return results
    .filter(result => result?.lat && result?.lon)
    .sort((first, second) => scoreNominatimResult(second, normalizedWorkplace, normalizedTown)
      - scoreNominatimResult(first, normalizedWorkplace, normalizedTown))[0] || null;
}

function scoreNominatimResult(result, workplace, town) {
  const searchableText = normalizeText(result.display_name);
  let score = result.address?.country_code === 'co' ? 100 : 0;
  if (town && searchableText.includes(normalizeText(town))) score += 50;
  if (workplace && searchableText.includes(normalizeText(workplace))) score += 75;
  return score;
}

function photonResultMatches(result, workplace, town) {
  const properties = result.properties || {};
  const searchableText = normalizeText([
    properties.name,
    properties.city,
    properties.district,
    properties.state,
    properties.country
  ].join(' '));
  return normalizedIncludes(searchableText, town)
    && (!workplace || normalizedIncludes(searchableText, workplace));
}

function nominatimResultMatches(result, workplace, town) {
  const searchableText = normalizeText(result.display_name);
  return normalizedIncludes(searchableText, town)
    && (!workplace || normalizedIncludes(searchableText, workplace));
}

// Helper function to fetch coordinates
async function resolveCoordinates(workplace, town, useTownOnly = false) {
  const cleanWorkplace = String(workplace || '').trim();
  const cleanTown = String(town || '').trim();

  if (!cleanTown || INVALID_LOCATION_VALUES.has(cleanTown.toLowerCase())) {
    return { latitude: null, longitude: null, matched_address: null };
  }

  const verifiedLocation = getVerifiedLocation(cleanWorkplace, cleanTown);
  if (verifiedLocation) return verifiedLocation;

  // Combine workplace and town for better accuracy, with the town as fallback.
  const searchQuery = `${useTownOnly || !cleanWorkplace ? '' : `${cleanWorkplace}, `}${cleanTown}, Colombia`;

  // Return cached coordinates if available
  if (geocodeCache.has(searchQuery)) {
    return geocodeCache.get(searchQuery);
  }

  try {
    let photonResults = [];
    try {
      photonResults = await requestPhoton(searchQuery);
    } catch (error) {
      console.error(`Photon geocoding error for ${searchQuery}:`, error.message);
    }
    const photonResult = choosePhotonResult(photonResults, cleanWorkplace, cleanTown);
    const hasExpectedLocation = photonResult
      && photonResultMatches(photonResult, useTownOnly ? '' : cleanWorkplace, cleanTown);
    if (!hasExpectedLocation && !useTownOnly) {
      return getCoordinates(cleanWorkplace, cleanTown, true);
    }
    if (photonResult && hasExpectedLocation) {
      const location = {
        latitude: Number(photonResult.geometry.coordinates[1]),
        longitude: Number(photonResult.geometry.coordinates[0]),
        matched_address: [
          photonResult.properties.name,
          photonResult.properties.city || photonResult.properties.state,
          photonResult.properties.country
        ].filter(Boolean).join(', ')
      };
      geocodeCache.set(searchQuery, location);
      saveGeocodeCache();
      return location;
    }

    let results = await requestNominatim(searchQuery);

    if (!results || results.length === 0) {
      const fallbackQuery = `${cleanTown}, Colombia`;
      if (geocodeCache.has(fallbackQuery)) {
        return geocodeCache.get(fallbackQuery);
      }
      results = await requestNominatim(fallbackQuery);
    }

    const selectedResult = chooseNominatimResult(results || [], cleanWorkplace, cleanTown);
    const hasExpectedNominatimLocation = selectedResult
      && nominatimResultMatches(selectedResult, useTownOnly ? '' : cleanWorkplace, cleanTown);
    if (!hasExpectedNominatimLocation && !useTownOnly) {
      return getCoordinates(cleanWorkplace, cleanTown, true);
    }
    if (selectedResult && hasExpectedNominatimLocation) {
      const location = {
        latitude: Number(selectedResult.lat),
        longitude: Number(selectedResult.lon),
        matched_address: selectedResult.display_name || null
      };

      if (Number.isFinite(location.latitude) && Number.isFinite(location.longitude)) {
        geocodeCache.set(searchQuery, location);
        saveGeocodeCache();
        return location;
      }
    }
  } catch (error) {
    console.error(`Geocoding error for ${searchQuery}:`, error.message);
  }

  return { latitude: null, longitude: null, matched_address: null };
}

function getCoordinates(workplace, town, useTownOnly = false) {
  const cleanWorkplace = String(workplace || '').trim();
  const cleanTown = String(town || '').trim();
  const cacheKey = `${useTownOnly ? 'town' : 'workplace'}:${cleanWorkplace}:${cleanTown}`;

  if (geocodeInFlight.has(cacheKey)) {
    return geocodeInFlight.get(cacheKey);
  }

  const coordinatePromise = resolveCoordinates(cleanWorkplace, cleanTown, useTownOnly)
    .finally(() => geocodeInFlight.delete(cacheKey));
  geocodeInFlight.set(cacheKey, coordinatePromise);
  return coordinatePromise;
}

// Map raw headers to clean keys
const mapRowToCleanObject = (row) => {
  const keys = Object.keys(row);
  return {
    timestamp: row[keys[0]] || null,
    name: (row[keys[1]] || '').trim(),
    id_number: row[keys[2]] || null,
    phone: row[keys[3]] || null,
    email: row[keys[4]] || null,
    last_degree: row[keys[5]] || null,
    town: (row[keys[6]] || '').trim(),
    workplace: (row[keys[7]] || '').trim(),
    role: row[keys[8]] || null,
    education_level: row[keys[9]] || null,
    entity_type: row[keys[10]] || null,
    context: row[keys[11]] || null,
    boss_name: row[keys[12]] || null,
    boss_phone: row[keys[13]] || null,
    benefits_yes_no: row[keys[14]] || null,
    benefits_description: row[keys[15]] || null,
    preferred_meeting_month: row[keys[16]] || null,
    willing_to_join_committee: row[keys[17]] || null
  };
};

app.get('/api/teachers', async (req, res) => {
  const rawResults = [];

  try {
    const tursoEntries = hasTursoDatabase()
      ? {
        pending: await getTursoEntries('pending'),
        verified: await getTursoEntries('verified')
      }
      : { pending: [], verified: [] };
    const response = await axios({
      method: 'get',
      url: GOOGLE_SHEET_CSV_URL,
      responseType: 'stream'
    });

    response.data
      .pipe(csv())
      .on('data', (rawRow) => {
        rawResults.push(mapRowToCleanObject(rawRow));
      })
      .on('end', async () => {
        const verifiedData = tursoEntries.verified.map(entry => ({
          ...entry,
          verified: true
        }));
        const submittedData = hasTursoDatabase()
          ? tursoEntries.pending.map(entry => ({
            ...entry,
            pending: true
          }))
          : Object.values(pendingEntries).map(entry => ({
            ...entry.person,
            location: entry.location,
            pending: true
          }));
        const currentSheetData = rawResults.filter(item => (
          !verifiedData.some(entry => getPersonKey(entry) === getPersonKey(item))
        ));
        let filteredData = currentSheetData.concat(verifiedData, submittedData);

        // Apply filters first to reduce unnecessary geocoding requests
        const { context, entity_type, town, workplace, month, committee, search } = req.query;

        if (context) {
          filteredData = filteredData.filter(item => item.context && item.context.toLowerCase() === context.toLowerCase());
        }
        if (entity_type) {
          filteredData = filteredData.filter(item => item.entity_type && item.entity_type.toLowerCase() === entity_type.toLowerCase());
        }
        if (town) {
          filteredData = filteredData.filter(item => item.town && normalizedIncludes(item.town, town));
        }
        if (workplace) {
          filteredData = filteredData.filter(item => item.workplace && normalizedIncludes(item.workplace, workplace));
        }
        if (month) {
          filteredData = filteredData.filter(item => item.preferred_meeting_month && item.preferred_meeting_month.toLowerCase() === month.toLowerCase());
        }
        if (committee) {
          filteredData = filteredData.filter(item => item.willing_to_join_committee && item.willing_to_join_committee.toLowerCase() === committee.toLowerCase());
        }
        if (search) {
          const q = normalizeText(search);
          filteredData = filteredData.filter(item => (
            (item.name && normalizeText(item.name).includes(q)) ||
            (item.email && normalizeText(item.email).includes(q))
          ));
        }

        filteredData = filteredData.filter(item => item.workplace && item.workplace.trim() && item.town && item.town.trim());

        if (!town && !workplace && req.query.all !== 'true') {
          return res.status(400).json({
            success: false,
            error: 'Use the town or workplace query parameter before requesting coordinates.'
          });
        }

        // Start lookups together; the geocoder queues still enforce provider rate limits.
        const enrichedData = await Promise.all(filteredData.map(async (item) => {
          const verifiedEntry = getVerifiedEntry(item);
          const pendingEntry = getPendingEntry(item);
          const coords = verifiedEntry?.location || pendingEntry?.location
            || item.location || await getCoordinates(item.workplace, item.town);
          return {
            ...item,
            location: coords,
            verified: Boolean(item.verified || verifiedEntry),
            pending: Boolean(item.pending || pendingEntry)
          };
        }));

        res.json({
          success: true,
          total_records: rawResults.length,
          filtered_records: enrichedData.length,
          data: enrichedData
        });
      })
      .on('error', (err) => {
        res.status(500).json({ success: false, error: err.message });
      });

  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to stream Google Sheet data' });
  }
});

app.post('/api/submissions', async (req, res) => {
  const person = req.body?.person || {};
  const location = req.body?.location || {};
  const requiredFields = [
    'name', 'id_number', 'phone', 'email', 'last_degree', 'town', 'workplace',
    'role', 'education_level', 'entity_type', 'context', 'boss_name', 'boss_phone'
  ];
  const missingField = requiredFields.find(field => !String(person[field] || '').trim());
  const latitude = Number(location.latitude);
  const longitude = Number(location.longitude);
  const validEnums = ['Entidad publica', 'Entidad privada'];
  const validContexts = ['Rural', 'Urbano'];

  if (missingField || !Number.isFinite(latitude) || latitude < -90 || latitude > 90
    || !Number.isFinite(longitude) || longitude < -180 || longitude > 180
    || !validEnums.includes(person.entity_type) || !validContexts.includes(person.context)) {
    return res.status(400).json({
      success: false,
      error: 'Complete all fields, choose valid options, and provide valid coordinates.'
    });
  }

  const cleanPerson = Object.fromEntries(requiredFields.map(field => [field, String(person[field]).trim()]));
  const key = getPersonKey(cleanPerson);
  if (verifiedEntries[key] || pendingEntries[key] || (hasTursoDatabase() && await findTursoPerson(cleanPerson))) {
    return res.status(409).json({ success: false, error: 'This person already has a submitted point.' });
  }

  const locationData = {
    latitude,
    longitude,
    matched_address: 'Submitted for admin verification'
  };
  const submittedAt = new Date().toISOString();
  try {
    if (hasTursoDatabase()) {
      const submissionId = await insertTursoSubmission(cleanPerson, locationData, submittedAt);
      return res.status(201).json({ success: true, pending: true, submission_id: submissionId });
    }
  } catch (error) {
    console.error('Could not save Turso submission:', error.message);
    return res.status(500).json({ success: false, error: 'Could not save the submission.' });
  }

  pendingEntries[key] = {
    person: cleanPerson,
    location: locationData,
    submitted_at: submittedAt
  };
  try {
    savePendingEntries();
    res.status(201).json({ success: true, pending: true });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Could not save the submission.' });
  }
});

app.post('/api/admin/login', (req, res) => {
  if (!process.env.ADMIN_PASSWORD) {
    return res.status(503).json({ success: false, error: 'ADMIN_PASSWORD is not configured.' });
  }
  if (req.body?.password !== process.env.ADMIN_PASSWORD) {
    return res.status(401).json({ success: false, error: 'Invalid admin password.' });
  }
  const session = crypto.randomBytes(32).toString('hex');
  adminSessions.add(session);
  res.json({ success: true, session });
});

app.post('/api/admin/verify', (req, res) => {
  if (!isAdmin(req)) {
    return res.status(401).json({ success: false, error: 'Admin authentication required.' });
  }

  const { person, location } = req.body || {};
  const latitude = Number(location?.latitude);
  const longitude = Number(location?.longitude);
  if (!person || !Number.isFinite(latitude) || latitude < -90 || latitude > 90
    || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return res.status(400).json({ success: false, error: 'A person and valid coordinates are required.' });
  }

  const key = getPersonKey(person);
  if (hasTursoDatabase()) {
    return verifyTursoSubmission(person.submission_id, person, {
      latitude,
      longitude,
      matched_address: String(location.matched_address || '')
    })
      .then(() => res.json({ success: true, verified: true }))
      .catch(error => {
        console.error('Could not verify Turso submission:', error.message);
        res.status(500).json({ success: false, error: error.message });
      });
  }
  delete pendingEntries[key];
  verifiedEntries[key] = {
    person,
    location: {
      latitude,
      longitude,
      matched_address: String(location.matched_address || '')
    },
    verified_at: new Date().toISOString()
  };
  try {
    savePendingEntries();
    saveVerifiedEntries();
    res.json({ success: true, verified: true });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Could not save the verified entry.' });
  }
});

const server = app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}/api/teachers`);
});

// Save geocode cache on shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM received, saving geocode cache...');
  saveGeocodeCache();
  server.close(() => process.exit(0));
});

process.on('SIGINT', () => {
  console.log('SIGINT received, saving geocode cache...');
  saveGeocodeCache();
  server.close(() => process.exit(0));
});