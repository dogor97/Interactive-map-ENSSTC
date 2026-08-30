const fs = require('fs');
const path = require('path');

const INPUT_PATH = path.join(__dirname, 'verified-locations-template.cleaned.json');
const OUTPUT_PATH = path.join(__dirname, 'verified-locations-review.json');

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

function isGenericWorkplace(key) {
  const text = normalizeText(key);
  const genericPatterns = [
    'no aplica',
    'santander',
    'secretaria de educacion',
    'ser salud',
    'ses',
    'en el momento no me desempeno como docente',
    'sede',
    'sed ',
    'unidad para la atencion',
    'icbf',
    'fumunfu'
  ];

  return genericPatterns.some((pattern) => text.includes(pattern));
}

function isLikelyRealInstitution(key) {
  const text = normalizeText(key);
  const realPatterns = [
    'colegio',
    'escuela',
    'institucion',
    'instituto',
    'liceo',
    'universidad',
    'gobernacion',
    'alcaldia',
    'centro',
    'fundacion',
    'supermercado',
    'pensionada',
    'aphb',
    'carvalac',
    'normal superior'
  ];

  return realPatterns.some((pattern) => text.includes(pattern));
}

function main() {
  try {
    const raw = fs.readFileSync(INPUT_PATH, 'utf8');
    const data = JSON.parse(raw);

    const keep = [];
    const review = [];
    const remove = [];

    Object.keys(data)
      .sort((a, b) => a.localeCompare(b))
      .forEach((key) => {
        const normalized = normalizeText(key);

        if (isGenericWorkplace(key)) {
          remove.push(key);
          return;
        }

        if (isLikelyRealInstitution(key)) {
          keep.push(key);
          return;
        }

        review.push(key);
      });

    const output = {
      keep,
      review,
      remove,
      total: Object.keys(data).length,
      keepCount: keep.length,
      reviewCount: review.length,
      removeCount: remove.length
    };

    fs.writeFileSync(OUTPUT_PATH, JSON.stringify(output, null, 2) + '\n');
    console.log(`Review file saved to ${OUTPUT_PATH}`);
    console.log(`Keep: ${keep.length} | Review: ${review.length} | Remove: ${remove.length}`);
  } catch (error) {
    console.error('Review failed:', error.message);
    process.exitCode = 1;
  }
}

main();
