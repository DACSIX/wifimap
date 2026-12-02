const jwt = require('jsonwebtoken');
const env = require('../config/env');
const usuarios = require('../services/usuarios.service');
const reportes = require('../services/reportes.service');
const { crearLimitador } = require('../utils/limitador');

// Contra fuerza bruta: 10 intentos fallidos de inicio de sesión por IP cada 15 min; 20 registros por IP por hora
// (en un aula, muchos estudiantes comparten la misma IP pública)
const limiteLogin = crearLimitador({ ventanaMs: 15 * 60000, max: 10, mensaje: 'Demasiados intentos fallidos. Espere unos minutos e intente de nuevo' });
const limiteRegistro = crearLimitador({ ventanaMs: 60 * 60000, max: 20, mensaje: 'Demasiados registros desde esta conexión. Intente más tarde' });

const CORREO_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function firmar(u) {
  return jwt.sign({ id: u.id, nombre: u.nombre, correo: u.correo, rol: u.rol }, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn,
  });
}

async function registro(req, res, next) {
  try {
    const { nombre, correo, password } = req.body || {};
    if (!nombre || !correo || !password) return res.status(400).json({ error: 'Nombre, correo y contraseña son obligatorios' });
    if (String(nombre).trim().length > 120) return res.status(400).json({ error: 'El nombre es demasiado largo' });
    if (!CORREO_RE.test(correo) || String(correo).length > 160) return res.status(400).json({ error: 'Correo no válido' });
    if (String(password).length < 6) return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });
    if (String(password).length > 72) return res.status(400).json({ error: 'La contraseña admite máximo 72 caracteres' });
    if (await usuarios.buscarPorCorreo(correo)) return res.status(409).json({ error: 'Ya existe una cuenta con ese correo' });

    const usuario = await usuarios.crear({ nombre: String(nombre).trim(), correo, password: String(password) });
    reportes.evento({ usuario }, { tipo: 'registro', detalle: { almacen: usuarios.modo } });
    res.status(201).json({ usuario, token: firmar(usuario) });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Ya existe una cuenta con ese correo' });
    next(err);
  }
}

async function login(req, res, next) {
  try {
    const { correo, password } = req.body || {};
    if (!correo || !password) return res.status(400).json({ error: 'Correo y contraseña son obligatorios' });
    const u = await usuarios.buscarPorCorreo(correo);
    if (!u || !(await usuarios.verificarPassword(u, String(password)))) {
      limiteLogin.sumar(req);
      return res.status(401).json({ error: 'Credenciales incorrectas' });
    }
    if (u.activo === false) return res.status(403).json({ error: 'La cuenta está desactivada. Contacte al administrador' });
    limiteLogin.reiniciar(req);
    const usuario = usuarios.publico(u);
    await usuarios.registrarAcceso(usuario.id);
    reportes.evento({ usuario }, { tipo: 'inicio_sesion' });
    res.json({ usuario, token: firmar(usuario) });
  } catch (err) {
    next(err);
  }
}

async function perfil(req, res) {
  const usuario = await usuarios.buscarPorId(req.usuario.id);
  if (!usuario) return res.status(401).json({ error: 'Sesión no válida (la cuenta ya no existe)' });
  if (usuario.activo === false) return res.status(403).json({ error: 'La cuenta está desactivada' });
  res.json({ usuario });
}

module.exports = { registro, login, perfil, limiteLogin, limiteRegistro };
