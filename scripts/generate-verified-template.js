const axios = require('axios');
const csv = require('csv-parser');
const fs = require('fs');
const path = require('path');

const GOOGLE_SHEET_CSV_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vRwngq0R0jUfl3kmNyr-n0XSdf-vfr8qbgNaPUwCzr8bkH_LwAXLgG0Bl4erIBNXy6dnGdXOpksF1eO/pub?gid=572429484&single=true&output=csv';
const OUTPUT_PATH = path.join(__dirname, '..', 'verified-locations-template.json');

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

async function fetchRows() {
  const rows = [];

  const response = await axios({
    method: 'get',
    url: GOOGLE_SHEET_CSV_URL,
    responseType: 'stream'
  });

  await new Promise((resolve, reject) => {
    response.data
      .pipe(csv())
      .on('data', (rawRow) => {
        rows.push(mapRowToCleanObject(rawRow));
      })
      .on('end', resolve)
      .on('error', reject);
  });

  return rows;
}

function createVerificationTemplate(rows) {
  const template = {};

  rows.forEach((row) => {
    const workplace = String(row.workplace || '').trim();
    const town = String(row.town || '').trim();

    if (!workplace || !town) {
      return;
    }

    const key = `${normalizeText(workplace)}|${normalizeText(town)}`;
    if (!template[key]) {
      template[key] = {
        verified: false,
        latitude: null,
        longitude: null,
        matched_address: ''
      };
    }
  });

  return template;
}

async function main() {
  try {
    const rows = await fetchRows();
    const template = createVerificationTemplate(rows);

    const ordered = Object.keys(template)
      .sort((a, b) => a.localeCompare(b))
      .reduce((acc, key) => {
        acc[key] = template[key];
        return acc;
      }, {});

    fs.writeFileSync(OUTPUT_PATH, JSON.stringify(ordered, null, 2) + '\n');
    console.log(`Generated ${Object.keys(ordered).length} verification entries at ${OUTPUT_PATH}`);
  } catch (error) {
    console.error('Failed to generate verified location template:', error.message);
    process.exitCode = 1;
  }
}

main();
