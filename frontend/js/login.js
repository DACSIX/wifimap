// Lógica de la pantalla de inicio de sesión / registro
(() => {
  let modo = 'login';
  const $ = (id) => document.getElementById(id);
  const msg = $('msg');

  function setModo(m) {
    modo = m;
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === m));
    $('fieldNombre').hidden = m !== 'registro';
    $('submitBtn').textContent = m === 'login' ? 'Entrar' : 'Crear cuenta';
    $('title').textContent = m === 'login' ? 'Bienvenido' : 'Crea tu cuenta';
    $('subtitle').textContent = m === 'login'
      ? 'Inicia sesión para usar análisis, rutas y reportes.'
      : 'Regístrate para guardar tus consultas en el sistema.';
    $('password').autocomplete = m === 'login' ? 'current-password' : 'new-password';
    msg.textContent = '';
  }

  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => setModo(t.dataset.tab)));

  $('authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    msg.className = 'form-msg';
    msg.textContent = '';
    const correo = $('correo').value.trim();
    const password = $('password').value;
    const nombre = $('nombre').value.trim();
    $('submitBtn').disabled = true;
    try {
      const r = modo === 'login' ? await Api.login(correo, password) : await Api.registro(nombre, correo, password);
      Api.setSession({ token: r.token, usuario: r.usuario });
      msg.className = 'form-msg ok';
      msg.textContent = modo === 'login' ? 'Ingreso correcto. Abriendo el visor…' : 'Cuenta creada. Abriendo el visor…';
      setTimeout(() => { location.href = 'index.html'; }, 500);
    } catch (err) {
      msg.className = 'form-msg error';
      msg.textContent = err.message;
    } finally {
      $('submitBtn').disabled = false;
    }
  });

  $('guestBtn').addEventListener('click', () => {
    Api.setSession({ invitado: true, usuario: { nombre: 'Invitado', rol: 'invitado' } });
    location.href = 'index.html';
  });

  Api.health()
    .then((h) => {
      $('apiDot').className = 'dot on';
      $('apiText').textContent = `API en línea · modo ${h.modo}`;
    })
    .catch(() => {
      $('apiDot').className = 'dot off';
      $('apiText').textContent = 'API no disponible';
    });
})();
