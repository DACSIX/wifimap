// Utilidades de texto compartidas por los servicios

// Minúsculas y sin tildes (mismo criterio en JS y en SQL)
const normalizar = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// Expresión SQL equivalente a normalizar() para una columna
const sqlNorm = (col) => `translate(lower(coalesce(${col}, '')), 'áéíóúüñ', 'aeiouun')`;

// Texto de entrada recortado o null
const texto = (v, max = 80) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

module.exports = { normalizar, sqlNorm, texto };
