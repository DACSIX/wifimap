// Middleware de autenticación JWT y control de roles
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const usuarios = require('../services/usuarios.service');

function leerToken(req) {
  const [tipo, token] = (req.headers.authorization || '').split(' ');
  return tipo === 'Bearer' && token ? token : null;
}

function autenticar(req, res, next) {
  const token = leerToken(req);
  if (!token) return res.status(401).json({ error: 'Se requiere iniciar sesión' });
  try {
    req.usuario = jwt.verify(token, env.jwtSecret);
    next();
  } catch {
    return res.status(401).json({ error: 'Sesión inválida o expirada' });
  }
}

// Para endpoints públicos que registran eventos: identifica al usuario si envía un token válido
function autenticarOpcional(req, res, next) {
  const token = leerToken(req);
  if (token) {
    try { req.usuario = jwt.verify(token, env.jwtSecret); } catch { /* se trata como invitado */ }
  }
  next();
}

const requiereRol = (...roles) => (req, res, next) =>
  roles.includes(req.usuario?.rol) ? next() : res.status(403).json({ error: 'Permiso insuficiente' });

// Administración: el rol se comprueba contra la base de datos (no basta el token, que pudo emitirse antes de un cambio de rol)
async function requiereAdmin(req, res, next) {
  try {
    const u = await usuarios.buscarPorId(req.usuario?.id);
    if (!u || !u.activo || u.rol !== 'admin') return res.status(403).json({ error: 'Se requiere rol de administrador' });
    req.usuario = { ...req.usuario, rol: u.rol, nombre: u.nombre, correo: u.correo };
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = { autenticar, autenticarOpcional, requiereRol, requiereAdmin };
