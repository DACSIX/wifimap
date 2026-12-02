// Límite de peticiones por IP en memoria (ventana fija). Suficiente para una sola instancia de la API;
// con varias instancias detrás de un balanceador conviene un almacén compartido (p. ej. Redis).
//
//   const lim = crearLimitador({ ventanaMs: 60000, max: 120, mensaje: '...' });
//   router.post('/x', lim.middleware, ...)        cuenta cada petición
//   router.post('/login', lim.bloqueo, ...)       solo bloquea; el controlador llama lim.sumar(req) en cada fallo
function crearLimitador({ ventanaMs, max, mensaje = 'Demasiadas solicitudes, intente más tarde' }) {
  const ventanas = new Map();

  function estado(req) {
    const ahora = Date.now();
    let v = ventanas.get(req.ip);
    if (!v || ahora - v.inicio > ventanaMs) { v = { inicio: ahora, n: 0 }; ventanas.set(req.ip, v); }
    if (ventanas.size > 10000) { ventanas.clear(); ventanas.set(req.ip, v); }
    return v;
  }
  const responder = (req, res) => {
    const v = estado(req);
    res.set('Retry-After', String(Math.max(1, Math.ceil((v.inicio + ventanaMs - Date.now()) / 1000))));
    return res.status(429).json({ error: mensaje });
  };

  return {
    // Cuenta la petición y la rechaza si supera el máximo
    middleware(req, res, next) {
      const v = estado(req);
      v.n += 1;
      return v.n > max ? responder(req, res) : next();
    },
    // Rechaza si ya se alcanzó el máximo (sin contar esta petición)
    bloqueo(req, res, next) {
      return estado(req).n >= max ? responder(req, res) : next();
    },
    sumar(req) { estado(req).n += 1; },
    reiniciar(req) { ventanas.delete(req.ip); },
  };
}

module.exports = { crearLimitador };
