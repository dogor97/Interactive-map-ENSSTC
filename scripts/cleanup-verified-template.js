const fs = require('fs');
const path = require('path');

const INPUT_PATH = path.join(__dirname, 'verified-locations-template.json');
const OUTPUT_PATH = path.join(__dirname, 'verified-locations-template.cleaned.json');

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

function isLikelyIrrelevantKey(key) {
  const normalized = normalizeText(key);

  return (
    normalized === 'no aplica' ||
    normalized === 'santander' ||
    normalized.startsWith('no aplica|') ||
    normalized.startsWith('santander|') ||
    normalized.endsWith('|santander')
  );
}

function main() {
  try {
    const raw = fs.readFileSync(INPUT_PATH, 'utf8');
    const data = JSON.parse(raw);

    const cleaned = {};
    const seen = new Set();

    Object.keys(data)
      .sort((a, b) => a.localeCompare(b))
      .forEach((key) => {
        if (isLikelyIrrelevantKey(key)) {
          return;
        }

        const normalizedKey = normalizeText(key);
        if (seen.has(normalizedKey)) {
          return;
        }

        seen.add(normalizedKey);
        cleaned[key] = data[key];
      });

    const ordered = Object.keys(cleaned)
      .sort((a, b) => a.localeCompare(b))
      .reduce((acc, key) => {
        acc[key] = cleaned[key];
        return acc;
      }, {});

    fs.writeFileSync(OUTPUT_PATH, JSON.stringify(ordered, null, 2) + '\n');
    console.log(`Cleaned template saved to ${OUTPUT_PATH}`);
    console.log(`Original entries: ${Object.keys(data).length}`);
    console.log(`Cleaned entries: ${Object.keys(ordered).length}`);
  } catch (error) {
    console.error('Cleanup failed:', error.message);
    process.exitCode = 1;
  }
}

main();
