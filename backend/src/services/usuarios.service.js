// Almacén de usuarios.
//   PostGIS : tabla public.usuario (contraseñas con hash bcrypt) cuando la BD está disponible.
//   Memoria : modo demostración sin base de datos (los usuarios se pierden al reiniciar).
// La interfaz es la misma en ambos modos, así los controladores no cambian.
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const env = require('../config/env');
const db = require('../config/db');

let modo = 'memoria';
const memoria = [];
let siguienteId = 1;

const COLUMNAS = 'id, nombre, correo, rol, activo, creado_en, ultimo_acceso';
const publico = ({ password_hash: _h, ...u }) => u;

// Decide el almacén al iniciar la API: PostGIS si la tabla usuario existe
async function iniciar() {
  if (db.pool) {
    try {
      const { rows } = await db.query("SELECT to_regclass($1) IS NOT NULL AS existe", [`${env.schema}.usuario`]);
      if (rows[0].existe) modo = 'postgis';
    } catch { /* sin conexión: memoria */ }
  }
  return modo;
}

async function crear({ nombre, correo, password, rol = 'usuario' }) {
  const hash = await bcrypt.hash(password, env.bcryptRounds);
  if (modo === 'postgis') {
    const { rows } = await db.query(
      `INSERT INTO "${env.schema}".usuario (nombre, correo, password_hash, rol) VALUES ($1, lower($2), $3, $4) RETURNING ${COLUMNAS}`,
      [nombre, correo, hash, rol]
    );
    return rows[0];
  }
  const u = { id: siguienteId++, nombre, correo: correo.toLowerCase(), rol, activo: true, password_hash: hash,
    creado_en: new Date().toISOString(), ultimo_acceso: null };
  memoria.push(u);
  return publico(u);
}

// Devuelve el usuario CON password_hash (solo para verificar la contraseña)
async function buscarPorCorreo(correo) {
  if (modo === 'postgis') {
    const { rows } = await db.query(
      `SELECT ${COLUMNAS}, password_hash FROM "${env.schema}".usuario WHERE lower(correo) = lower($1)`, [String(correo)]);
    return rows[0] || null;
  }
  return memoria.find((u) => u.correo === String(correo).toLowerCase()) || null;
}

async function buscarPorId(id) {
  const n = Number.parseInt(id, 10);
  if (!Number.isInteger(n)) return null;
  if (modo === 'postgis') {
    const { rows } = await db.query(`SELECT ${COLUMNAS} FROM "${env.schema}".usuario WHERE id = $1`, [n]);
    return rows[0] || null;
  }
  const u = memoria.find((x) => x.id === n);
  return u ? publico(u) : null;
}

async function verificarPassword(usuario, password) {
  return bcrypt.compare(password, usuario.password_hash);
}

async function registrarAcceso(id) {
  if (modo === 'postgis') await db.query(`UPDATE "${env.schema}".usuario SET ultimo_acceso = now() WHERE id = $1`, [id]);
  else { const u = memoria.find((x) => x.id === id); if (u) u.ultimo_acceso = new Date().toISOString(); }
}

// ---------- Administración ----------
async function listar() {
  if (modo === 'postgis') {
    const { rows } = await db.query(
      `SELECT u.id, u.nombre, u.correo, u.rol, u.activo, u.creado_en, u.ultimo_acceso,
              (SELECT count(*) FROM "${env.schema}".reporte r WHERE r.usuario_id = u.id)::int AS eventos
         FROM "${env.schema}".usuario u ORDER BY u.creado_en DESC`);
    return rows;
  }
  return memoria.map((u) => ({ ...publico(u), eventos: null }));
}

async function actualizar(id, { rol, activo }) {
  const cambios = {};
  if (rol !== undefined) {
    if (!['usuario', 'admin'].includes(rol)) { const e = new Error('Rol inválido'); e.status = 400; throw e; }
    cambios.rol = rol;
  }
  if (activo !== undefined) cambios.activo = Boolean(activo);
  if (!Object.keys(cambios).length) { const e = new Error('No hay cambios'); e.status = 400; throw e; }
  if (modo === 'postgis') {
    const sets = Object.keys(cambios).map((k, i) => `${k} = $${i + 2}`).join(', ');
    const { rows } = await db.query(
      `UPDATE "${env.schema}".usuario SET ${sets} WHERE id = $1 RETURNING ${COLUMNAS}`, [id, ...Object.values(cambios)]);
    return rows[0] || null;
  }
  const u = memoria.find((x) => x.id === Number(id));
  if (!u) return null;
  Object.assign(u, cambios);
  return publico(u);
}

async function contarAdmins() {
  if (modo === 'postgis') {
    const { rows } = await db.query(`SELECT count(*)::int AS n FROM "${env.schema}".usuario WHERE rol = 'admin' AND activo`);
    return rows[0].n;
  }
  return memoria.filter((u) => u.rol === 'admin' && u.activo).length;
}

// Usuarios de prueba (data/usuarios_demo.json):
//   - en memoria se cargan siempre (modo demostración);
//   - en PostGIS solo si USUARIOS_DEMO=true y NODE_ENV no es production (nunca en el despliegue).
async function cargarDemo() {
  if (modo === 'postgis' && !(env.usuariosDemo && env.nodeEnv !== 'production')) return 0;
  const archivo = path.join(__dirname, '..', 'data', 'usuarios_demo.json');
  const { usuarios: demo } = JSON.parse(fs.readFileSync(archivo, 'utf8'));
  let n = 0;
  for (const u of demo) {
    if (!(await buscarPorCorreo(u.correo))) { await crear(u); n += 1; }
  }
  return n;
}

module.exports = {
  iniciar, cargarDemo, crear, buscarPorCorreo, buscarPorId, verificarPassword, registrarAcceso,
  listar, actualizar, contarAdmins, publico,
  get modo() { return modo; },
};
