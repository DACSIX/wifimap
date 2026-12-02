#!/usr/bin/env node
// Crea un administrador en la tabla public.usuario o promueve a admin una cuenta existente.
// La contraseña se escribe por teclado (no se muestra) y se guarda solo como hash bcrypt.
//
//   node scripts/crear_admin.js                    -> pide nombre, correo y contraseña
//   node scripts/crear_admin.js --promover correo  -> convierte en admin una cuenta ya registrada
const readline = require('readline');
const path = require('path');
process.chdir(path.join(__dirname, '..'));
const db = require('../src/config/db');
const usuarios = require('../src/services/usuarios.service');

function preguntar(texto, oculto = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (oculto) {
      rl._writeToOutput = (s) => { if (s.includes(texto)) rl.output.write(s); else rl.output.write('*'); };
    }
    rl.question(texto, (r) => { rl.close(); if (oculto) process.stdout.write('\n'); resolve(r.trim()); });
  });
}

(async () => {
  if (!db.pool) throw new Error('Configure la base de datos en backend/.env');
  if ((await usuarios.iniciar()) !== 'postgis') throw new Error('No existe la tabla usuario: ejecute database/scripts/crear_esquema.sh');

  const i = process.argv.indexOf('--promover');
  if (i > -1) {
    const u = await usuarios.buscarPorCorreo(process.argv[i + 1] || '');
    if (!u) throw new Error('No existe una cuenta con ese correo');
    await usuarios.actualizar(u.id, { rol: 'admin', activo: true });
    console.log(`OK: ${u.correo} ahora es administrador.`);
    return;
  }

  const nombre = await preguntar('Nombre: ');
  const correo = await preguntar('Correo: ');
  if (!nombre || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) throw new Error('Nombre o correo no válidos');
  if (await usuarios.buscarPorCorreo(correo)) throw new Error('Ya existe esa cuenta: use --promover');
  const p1 = await preguntar('Contraseña (mín. 8 caracteres): ', true);
  const p2 = await preguntar('Repita la contraseña: ', true);
  if (p1.length < 8 || p1.length > 72) throw new Error('La contraseña debe tener entre 8 y 72 caracteres');
  if (p1 !== p2) throw new Error('Las contraseñas no coinciden');
  const u = await usuarios.crear({ nombre, correo, password: p1, rol: 'admin' });
  console.log(`OK: administrador ${u.correo} creado (id ${u.id}).`);
})()
  .catch((err) => { console.error(`ERROR: ${err.message}`); process.exitCode = 1; })
  .finally(() => db.pool && db.pool.end());
