/* Escape de texto para insertar en HTML (anti-XSS) */
function _h(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
/* =============================================================================
   EDAR Torre Pacheco — app.js
   Secciones:
     1. ESTADO          — datos de la aplicación
     2. CONFIGURACIÓN   — Firebase, GitHub
     3. UTILIDADES      — funciones puras sin DOM
     4. PERSISTENCIA    — localStorage + Firebase read/write
     5. EXCEL / GITHUB  — exportación de informes
     6. UI — POPUPS     — creación y destrucción de popups
     7. UI — ICONOS     — actualización de iconos de notificación
     8. UI — PANTALLAS  — navegación entre pantallas
     9. UI — LISTAS     — renderizado de listas dinámicas
    10. UI — FORMULARIOS — lectura y reset de formularios
    11. LÓGICA — PARTES DE TRABAJO
    12. LÓGICA — MANTENIMIENTOS
    13. LÓGICA — EQUIPOS
    14. AUTOCOMPLETE    — sugerencias en campos de equipo
    15. FOTO            — captura y previsualización
    16. INICIALIZACIÓN  — listeners Firebase en tiempo real
    17. ARRANQUE        — DOMContentLoaded
============================================================================= */


/* =============================================================================
   1. ESTADO
============================================================================= */

const db = {
  operarios: [],
  familias: [],
  zonas: [],
  equipos: [],
  items: [],
  incidencias: [],
  rutinas: [],
  preventivos: [],
  correctivos: [],
  modificativos: [],
  pendingRecords: {
    incidencias: [],
    rutinas: [],
    preventivos: [],
    correctivos: [],
    modificativos: [],
    workorders: []
  },
  workOrders: [],
  workOrdersAverias: [],
  workOrdersTareas: [],
  mantenimientosPeriodicos: [],
  preventivosEquipos: [],
  tareasProgramadas: [],
  trabajosPeriodicos: [],
  recambios: [],
  historialEquipos: {},
  isOffline: false
};

window.db = db;

window.equiposDb = {
  familias: [],
  zonas: [],
  equipos: [],
  modelos: [],
  recambios: [],
  equiposGuardados: []
};


/* =============================================================================
   2. CONFIGURACIÓN
============================================================================= */

// ── Configuración de Firebase ─────────────────────────────────────────────
// Un único proyecto para todos los entornos: gestion-mantenimiento-2775 (Realtime Database, europe-west1).
const firebaseConfig = {
  apiKey: "AIzaSyCZCnrS2x6NN-90xWiHxp-GEptykBDlEx4",
  authDomain: "gestion-mantenimiento-2775.firebaseapp.com",
  databaseURL: "https://gestion-mantenimiento-2775-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "gestion-mantenimiento-2775",
  storageBucket: "gestion-mantenimiento-2775.firebasestorage.app",
  messagingSenderId: "617941743072",
  appId: "1:617941743072:web:34dbddade02d7d7321a785"
};

// Claves de localStorage aisladas por entorno
const LS_KEY_APP     = 'edarData';
const LS_KEY_EQUIPOS = 'equiposDb';

if (!firebase.apps.length) {
  firebase.initializeApp(firebaseConfig);
}

const functionsClient = firebase.app().functions('europe-west1');
async function _llamarGithubExport(payload) {
  const callable = functionsClient.httpsCallable('githubExport');
  const result = await callable(payload);
  return result.data;
}

const auth = firebase.auth();
const realDb = firebase.database();

auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL)
  .then(() => console.log('Auth persistence enabled'))
  .catch((error) => console.error('Error enabling auth persistence:', error));

auth.onAuthStateChanged((user) => {
  if (user && !user.isAnonymous) {
    updateStockIcon();
  }
});

// ── Fase 1: login email/password paralelo al sistema PIN ─────────────────────
// No reemplaza nada. El sistema PIN sigue funcionando exactamente igual.

async function loginHibrido(email, password) {
  try {
    const cred = await auth.signInWithEmailAndPassword(email, password);
    const uid  = cred.user.uid;
    // Leer perfil del usuario en /usuarios/{uid}
    const snap = await realDb.ref('usuarios/' + uid).once('value');
    const perfil = snap.val();
    if (!perfil) {
      await auth.signOut();
      return { ok: false, error: 'Usuario no registrado en el sistema. Contacta con el administrador.' };
    }
    if (perfil.estado !== 'activo') {
      await auth.signOut();
      return { ok: false, error: perfil.estado === 'pendiente' ? 'Acceso pendiente de aprobación.' : 'Acceso bloqueado. Contacta con el administrador.' };
    }
    // Guardar uid en sessionStorage para uso interno
    localStorage.setItem('usuarioUid', uid);
    localStorage.setItem('usuarioRol', perfil.rol || 'operario');
    localStorage.setItem('usuarioPermisos', JSON.stringify(perfil.permisos || {}));
    localStorage.setItem('usuarioNombre', perfil.nombre || email);
    localStorage.setItem('usuarioEmail', email);
    _guardarEmailReciente(email);
    // Actualizar último acceso (no bloqueante)
    realDb.ref('usuarios/' + uid + '/ultimoAcceso').set(new Date().toISOString()).catch(() => {});
    return { ok: true, perfil };
  } catch (e) {
    console.error('[Auth] loginHibrido error:', e);
    return { ok: false, error: e.message };
  }
}

function _guardarEmailReciente(email) {
  if (!email) return;
  const KEY = 'usuariosRecientes';
  let lista = JSON.parse(localStorage.getItem(KEY) || '[]');
  lista = [email, ...lista.filter(e => e !== email)].slice(0, 10);
  localStorage.setItem(KEY, JSON.stringify(lista));
}

function _renderLoginRecientes() {
  const KEY = 'usuariosRecientes';
  const panel = document.getElementById('loginRecientes');
  if (!panel) return;
  const lista = JSON.parse(localStorage.getItem(KEY) || '[]');
  if (!lista.length) { panel.style.display = 'none'; return; }
  panel.style.display = 'flex';
  panel.innerHTML = `<p style="font-size:0.78rem;color:var(--text-muted);margin:4px 0 2px">Usuarios recientes</p>` +
    lista.map(e =>
      `<button onclick="document.getElementById('loginEmail').value='${e}';document.getElementById('loginPassword').focus()"
        style="background:none;border:1px solid var(--border);border-radius:6px;padding:6px 10px;color:var(--text);font-size:0.82rem;cursor:pointer;text-align:left">${e}</button>`
    ).join('');
}

async function _registrarUsuarioFirebase(email, password, nombre) {
  try {
    const cred = await auth.createUserWithEmailAndPassword(email, password);
    const uid  = cred.user.uid;
    await realDb.ref('usuarios/' + uid).set({
      email,
      nombre:        nombre || email,
      rol:           'operario',
      estado:        'pendiente',
      instalaciones: [],
      creadoEn:      new Date().toISOString(),
      ultimoAcceso:  ''
    });
    await auth.signOut(); // esperar aprobación, no entrar aún
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

window.loginHibrido          = loginHibrido;
window._registrarUsuarioFirebase = _registrarUsuarioFirebase;

// ── Fase 2: UI de login email/password en pantalla principal ─────────────────

async function uiLoginHibrido() {
  const email    = (document.getElementById('loginEmail')    || {}).value || '';
  const password = (document.getElementById('loginPassword') || {}).value || '';
  const msg      = document.getElementById('loginMsg');
  if (!email || !password) { if (msg) msg.textContent = 'Introduce email y contraseña'; return; }
  if (msg) msg.textContent = 'Verificando...';
  const res = await loginHibrido(email, password);
  if (res.ok) {
    if (msg) msg.textContent = '';
    // Usar _decidirPantallaInicial para ir al sitio correcto según estado
    await _decidirPantallaInicial();
  } else {
    if (msg) msg.textContent = res.error || 'Error de acceso';
  }
}

function _mostrarPanelLogin() {
  const user  = auth.currentUser;
  const panel = document.getElementById('loginEmailPanel');
  if (!panel) return;
  if (user && !user.isAnonymous) {
    // Ya hay sesión email activa — mostrar panel con usuario logueado
    realDb.ref('usuarios/' + user.uid).once('value').then(snap => {
      const p = snap.val();
      if (!p) return;
      panel.style.display = '';
      const activo = document.getElementById('loginUsuarioActivo');
      const inputs = panel.querySelectorAll('input, button');
      if (activo) { activo.textContent = '✓ ' + (p.nombre || user.email); activo.style.display = ''; }
      // Ocultar inputs si ya está logueado
      inputs.forEach(el => el.style.display = 'none');
    }).catch(() => { panel.style.display = ''; });
  } else {
    panel.style.display = '';
  }
}

function mostrarPanelLogin() {
  document.getElementById('panelBotonesAcceso').style.display = 'none';
  const panel = document.getElementById('loginEmailPanel');
  panel.style.display = 'flex';
  setTimeout(() => document.getElementById('loginEmail').focus(), 100);
  _renderLoginRecientes();
}

function ocultarPanelLogin() {
  document.getElementById('loginEmailPanel').style.display = 'none';
  document.getElementById('panelBotonesAcceso').style.display = 'flex';
}

function volverAInstalaciones() {
  const panelBot   = document.getElementById('panelBotonesAcceso');
  const panelLogin = document.getElementById('loginEmailPanel');
  const panelInst  = document.getElementById('panelInstalaciones');
  if (panelBot)   panelBot.style.display   = 'none';
  if (panelLogin) panelLogin.style.display = 'none';
  if (panelInst)  panelInst.style.display  = 'flex';
  cargarInstalaciones();
  showScreen('mainScreen');
}
window.volverAInstalaciones = volverAInstalaciones;
window.mostrarPanelLogin  = mostrarPanelLogin;
window.ocultarPanelLogin  = ocultarPanelLogin;
window.uiLoginHibrido    = uiLoginHibrido;
window._mostrarPanelLogin = _mostrarPanelLogin;

async function uiRegistrarUsuario() {
  const nombre   = (document.getElementById('regNombre')    || {}).value || '';
  const email    = (document.getElementById('regEmail')     || {}).value || '';
  const pass     = (document.getElementById('regPassword')  || {}).value || '';
  const pass2    = (document.getElementById('regPassword2') || {}).value || '';
  const msg      = document.getElementById('regMsg');

  if (!nombre || !email || !pass) { if (msg) msg.textContent = 'Completa todos los campos'; return; }
  if (pass !== pass2)             { if (msg) msg.textContent = 'Las contraseñas no coinciden'; return; }
  if (pass.length < 6)            { if (msg) msg.textContent = 'La contraseña debe tener al menos 6 caracteres'; return; }

  if (msg) msg.textContent = 'Enviando solicitud...';
  const res = await _registrarUsuarioFirebase(email, pass, nombre);
  if (res.ok) {
    if (msg) { msg.style.color = 'var(--green)'; msg.textContent = '✓ Solicitud enviada. El administrador revisará tu acceso.'; }
    ['regNombre','regEmail','regPassword','regPassword2'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  } else {
    if (msg) { msg.style.color = 'var(--red)'; msg.textContent = res.error || 'Error al registrar'; }
  }
}

window.uiRegistrarUsuario = uiRegistrarUsuario;

// ── Logout explícito + info usuario en menú ──────────────────────────────────

async function uiCerrarSesionCompleta() {
  const user = auth.currentUser;
  if (user && !user.isAnonymous) {
    await auth.signOut().catch(() => {});
    localStorage.removeItem('usuarioUid');
    localStorage.removeItem('usuarioRol');
    localStorage.removeItem('usuarioNombre');
    localStorage.removeItem('usuarioEmail');

  }
  cerrarSesion(); // limpia localStorage e instalacionActiva, recarga
}

function _mostrarUsuarioEnMenu() {
  const el = document.getElementById('menuUsuarioActivo');
  if (!el) return;
  const user = auth.currentUser;
  if (!user || user.isAnonymous) { el.textContent = ''; return; }
  realDb.ref('usuarios/' + user.uid + '/nombre').once('value')
    .then(snap => { el.textContent = '👤 ' + (snap.val() || user.email); })
    .catch(() => { el.textContent = '👤 ' + user.email; });
  const esAdmin = localStorage.getItem('usuarioRol') === 'admin';
  const wb  = document.getElementById('workOrderBtn');
  const eb  = document.getElementById('equiposBtn');
  const mab = document.getElementById('menuAdminBtn');
  if (wb)  wb.style.display  = esAdmin ? '' : 'none';
  if (eb)  eb.style.display  = (esAdmin || puede('equipos')) ? '' : 'none';
  document.body.classList.toggle('sin-gestion-almacen', !puede('almacen'));
  if (mab) mab.style.display = esAdmin ? '' : 'none';
}

window.uiCerrarSesionCompleta = uiCerrarSesionCompleta;

// Mock de upload (comportamiento original preservado)
// Multi-instalación: cambia 'instalacionActiva' en localStorage para separar datos
function INST() { return localStorage.getItem('instalacionActiva') || 'default'; }
window.INST = INST;
console.log('[INST()] Instalación activa:', INST());

const websim = {
  upload: (blob) => Promise.resolve('https://example.com/uploaded-file.xlsx')
};


/* =============================================================================
   3. UTILIDADES — funciones puras, sin DOM, sin efectos secundarios
============================================================================= */

// Filtra array segun rol: admin ve todo, operario ve sin asignar + asignados a el
function _filtrarPorRol(arr) {
  const rol = localStorage.getItem('usuarioRol');
  const uid = localStorage.getItem('usuarioUid');
  if (rol === 'admin') return arr;
  return arr.filter(o => {
    const uids = _getAsignadosUids(o);
    return !uids.length || uids.includes(uid);
  });
}

// Indica si una instalación tiene trabajo pendiente relevante para el usuario actual
// (vencidos en mantenimientos periódicos, o averías/tareas pendientes/en curso)
function _instalacionTienePendientes(instData) {
  if (!instData) return false;
  const mants   = _filtrarPorRol((instData.mantenimientosPeriodicos || []).filter(Boolean));
  const averias = _filtrarPorRol((instData.workOrdersAverias || []).filter(o => o && (!o.estado || o.estado === 'pendiente' || o.estado === 'en_curso')));
  const tareas  = _filtrarPorRol((instData.workOrdersTareas  || []).filter(o => o && (!o.estado || o.estado === 'pendiente' || o.estado === 'en_curso')));
  const hayVencidos = mants.some(m => esMantenimientoVencido(m));
  return hayVencidos || averias.length > 0 || tareas.length > 0;
}

// Devuelve los datos del usuario autenticado en sesión para trazabilidad
function _sesionAutor() {
  return {
    uid:    localStorage.getItem('usuarioUid')    || '',
    nombre: localStorage.getItem('usuarioNombre') || '',
    email:  localStorage.getItem('usuarioEmail')  || ''
  };
}

// Calcula la próxima fecha de mantenimiento dado el último registro
// Usa fechaUltimaEjecucion si existe (nuevo campo), cae en 'fecha' para compatibilidad
function calcularProximaFecha(mantenimiento) {
  const ancla = mantenimiento.fechaUltimaEjecucion || mantenimiento.fecha;
  const lastDate = new Date(ancla);
  return new Date(lastDate.getTime() + mantenimiento.periodicidad * 24 * 60 * 60 * 1000);
}

// Determina si un mantenimiento está vencido
function esMantenimientoVencido(mantenimiento) {
  if (!mantenimiento) return false;
  const ancla = mantenimiento.fechaUltimaEjecucion || mantenimiento.fecha;
  if (!ancla) return false;
  const d = new Date();
  const hoy = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return calcularProximaFecha(mantenimiento).toISOString().slice(0, 10) <= hoy;   // vence hoy o ya vencido: mismo criterio que el aviso de la campana
}

// Devuelve siempre un array de uids asignados, compatible con formato antiguo (string) y nuevo (array)
function _getAsignadosUids(registro) {
  if (!registro) return [];
  if (Array.isArray(registro.asignadoAUids)) return registro.asignadoAUids.filter(Boolean);
  if (registro.asignadoAUid) return [registro.asignadoAUid];
  return [];
}

// Devuelve siempre un array de nombres asignados, en paralelo a _getAsignadosUids
function _getAsignadosNombres(registro) {
  if (!registro) return [];
  if (Array.isArray(registro.asignadoANombres)) return registro.asignadoANombres.filter(Boolean);
  if (registro.asignadoANombre) return [registro.asignadoANombre];
  return [];
}


// Texto a mostrar como "Operario": siempre derivado de quién está realmente asignado.
// Si no hay nadie asignado (registros antiguos), cae al campo operario heredado.
function _operarioDisplay(registro) {
  if (!registro) return '';
  const nombres = _getAsignadosNombres(registro);
  if (nombres.length) return nombres.join(', ');
  if (registro.asignadoAExterno) return registro.asignadoAExterno;
  return registro.operario || '';
}

// Ordena un array por una propiedad de texto
function ordenarPorPropiedad(arr, prop) {
  return [...arr].sort((a, b) => {
    if (!a || !b || !a[prop] || !b[prop]) return 0;
    return a[prop].localeCompare(b[prop]);
  });
}

// ── Prioridad de partes de trabajo ──
const PRIORIDADES = {
  urgente: { label: 'Urgente', color: '#d32f2f', orden: 0 },
  alta:    { label: 'Alta',    color: '#f57c00', orden: 1 },
  normal:  { label: 'Normal',  color: '#1976d2', orden: 2 },
  baja:    { label: 'Baja',    color: '#757575', orden: 3 }
};
function prioridadKey(p) { return PRIORIDADES[p] ? p : 'normal'; }
function prioridadBadgeHtml(p) {
  const k = prioridadKey(p);
  return `<span style="background:${PRIORIDADES[k].color};color:#fff;font-size:0.7em;padding:2px 8px;border-radius:10px;margin-left:8px;vertical-align:middle;font-weight:600">${PRIORIDADES[k].label}</span>`;
}
function prioridadSelectHtml(id, p) {
  const k = prioridadKey(p);
  const esAdmin = localStorage.getItem('usuarioRol') === 'admin';
  return `<select id="edit-prioridad-${id}" ${esAdmin ? '' : 'disabled class="opacity-muted"'}>` +
    Object.keys(PRIORIDADES).map(key =>
      `<option value="${key}" ${key === k ? 'selected' : ''}>${PRIORIDADES[key].label}</option>`
    ).join('') + `</select>`;
}
// Ordena pendientes: 'prioridad' (desempata por equipo), 'fechaProgramada' o 'equipo'
function ordenarPendientes(arr, criterio) {
  const porEquipo = (a, b) => (a.equipo || '').localeCompare(b.equipo || '');
  return [...arr].sort((a, b) => {
    if (criterio === 'prioridad') {
      return PRIORIDADES[prioridadKey(a.prioridad)].orden - PRIORIDADES[prioridadKey(b.prioridad)].orden || porEquipo(a, b);
    }
    if (criterio === 'fechaProgramada') {
      return (a.fechaProgramada || a.fecha || '').localeCompare(b.fechaProgramada || b.fecha || '') || porEquipo(a, b);
    }
    return porEquipo(a, b);
  });
}

// Convierte un Blob a Base64
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

// Construye un Excel de una sola hoja a partir de un array de objetos
// Fecha local de hoy en AAAA-MM-DD (sin el desfase de la hora UTC)
function _hoyISO() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

// Escribe en Firebase y espera hasta 'ms'. Devuelve 'ok' (confirmado) o 'pendiente' (sin respuesta: probablemente sin conexión;
// Firebase lo enviará al recuperar la red si la app sigue abierta). Si Firebase rechaza la escritura, lanza el error.
async function _escribirConAviso(ref, valor, ms) {
  let hecho = false;
  const p = ref.set(valor).then(() => { hecho = true; return 'ok'; });
  p.catch(() => {});
  const t = new Promise(res => setTimeout(() => res(hecho ? 'ok' : 'pendiente'), ms || 8000));
  return Promise.race([p, t]);
}

// Interpreta AAAA-MM-DD o DD/MM/AAAA (también con - o .) y devuelve AAAA-MM-DD; null si no es una fecha real
function _parseFechaEntrada(txt) {
  const t = String(txt == null ? '' : txt).trim();
  let a, m, d, r;
  if ((r = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) { a = +r[1]; m = +r[2]; d = +r[3]; }
  else if ((r = t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/))) { d = +r[1]; m = +r[2]; a = +r[3]; }
  else return null;
  if (a < 2000 || a > 2100) return null;
  const f = new Date(Date.UTC(a, m - 1, d));
  if (f.getUTCFullYear() !== a || f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d) return null;
  return a + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}

function _fechaES(v) {
  if (typeof v !== 'string') return v;
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  if (/^\d{4}-\d{2}-\d{2}T/.test(v)) {
    const d = new Date(v);
    if (!isNaN(d)) return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  }
  return v;
}
function crearExcelBlob(filas, nombreHoja) {
  filas = (filas || []).map(f => { const o = {}; Object.keys(f).forEach(k => { o[k] = /fecha/i.test(k) ? _fechaES(f[k]) : f[k]; }); return o; });
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(filas);
  XLSX.utils.book_append_sheet(wb, ws, nombreHoja);
  const buffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
}

// Verifica si un equipo tiene algún recambio sin stock
function equipoTieneStockAgotado(equipo) {
  if (!equipo) return false;
  const cero = v => v !== null && v !== undefined && v !== '' && Number(v) === 0;
  if (cero(equipo.cantidad)) return true;
  return Array.isArray(equipo.recambios) && equipo.recambios.some(r => r && cero(r.cantidad));
}

// Pide el PIN al usuario y devuelve true si es correcto
async function verificarPin() {
  try {
    const u = auth.currentUser; if (!u) return false;
    const s = await realDb.ref('usuarios/' + u.uid + '/rol').once('value');
    return s.val() === 'admin';
  } catch (e) { return false; }
}

// Permisos: admin todo; encargado = almacén + equipos; además, permisos sueltos en usuarios/{uid}/permisos
const PERMISOS_ENCARGADO = ['almacen', 'equipos'];
function puede(permiso) {
  const rol = localStorage.getItem('usuarioRol');
  if (rol === 'admin') return true;
  if (rol === 'encargado' && PERMISOS_ENCARGADO.includes(permiso)) return true;
  try { return JSON.parse(localStorage.getItem('usuarioPermisos') || '{}')[permiso] === true; } catch (e) { return false; }
}
window.puede = puede;
async function verificarAcceso(permiso) {
  try {
    const u = auth.currentUser; if (!u) return false;
    const p = (await realDb.ref('usuarios/' + u.uid).once('value')).val() || {};
    if (p.estado !== 'activo') return false;
    return p.rol === 'admin' || (p.rol === 'encargado' && PERMISOS_ENCARGADO.includes(permiso)) || !!(p.permisos && p.permisos[permiso] === true);
  } catch (e) { return false; }
}


/* =============================================================================
   4. PERSISTENCIA — lectura y escritura de datos
============================================================================= */

// Guarda el estado principal en localStorage y en Firebase
async function saveToLocalStorage() {
  try {
    const user = auth.currentUser;
    if (!user) console.warn('Not authenticated, saving locally only');
    localStorage.setItem(LS_KEY_APP, JSON.stringify(db));
    // Sin instalación activa no se escribe en Firebase
    if (INST() === 'default') return;
  } catch (error) {
    console.error('Error saving data:', error);
  }
}

// Persiste el equiposDb en localStorage
function guardarEquiposDb() {
  (function backupEquipos(){
    try {
      const key = 'equipos_backup_' + Date.now();
      localStorage.setItem(key, JSON.stringify(window.equiposDb.equiposGuardados || []));
      const backups = Object.keys(localStorage)
        .filter(k => k.startsWith('equipos_backup_'))
        .sort();
      while (backups.length > 5) { localStorage.removeItem(backups.shift()); }
    } catch(e) { console.warn('backupEquipos error:', e); }
  })();
  localStorage.setItem(LS_KEY_EQUIPOS, JSON.stringify(window.equiposDb));
}

// Aplica el stock recibido de Firebase en memoria y localStorage
function _aplicarStockFirebase(firebaseStock) {
  if (!Array.isArray(firebaseStock)) return;
  const saved = localStorage.getItem(LS_KEY_EQUIPOS);
  if (!saved) return;
  const edb = JSON.parse(saved);
  edb.equiposGuardados = firebaseStock;
  localStorage.setItem(LS_KEY_EQUIPOS, JSON.stringify(edb));
  if (window.equiposDb) window.equiposDb.equiposGuardados = firebaseStock;
  updateStockIcon();
}

// Lee desde localStorage y luego sincroniza con Firebase
async function loadFromLocalStorage() {
  try {
    await new Promise((resolve) => auth.onAuthStateChanged(() => resolve()));

    // Sin instalación activa → no cargar nada, esperar selección
    if (INST() === 'default') {
      console.log('[session] No hay instalación activa, omitiendo carga');
      return;
    }

    const data = localStorage.getItem(LS_KEY_APP);
    if (data) {
      const loadedData = JSON.parse(data);

      // Saneamiento de arrays
      loadedData.mantenimientosPeriodicos = Array.isArray(loadedData.mantenimientosPeriodicos)
        ? loadedData.mantenimientosPeriodicos.filter(m => m && m.accion && m.equipo && m.fecha && m.periodicidad)
        : [];
      ['operarios', 'familias', 'zonas', 'equipos', 'items', 'workOrders', 'workOrdersAverias', 'workOrdersTareas'].forEach(key => {
        loadedData[key] = Array.isArray(loadedData[key]) ? loadedData[key].filter(Boolean) : [];
      });
      loadedData.pendingRecords = loadedData.pendingRecords || {
        incidencias: [], rutinas: [], preventivos: [], correctivos: [], modificativos: [], workorders: []
      };

      // Migración: añadir campos nuevos a datos existentes sin romper nada
      loadedData.workOrders = (loadedData.workOrders || []).map(wo => {
        if (!wo) return wo;
        return {
          ...wo,
          fechaProgramada:  wo.fechaProgramada  ?? wo.fecha ?? null,
          fechaCreacion:    wo.fechaCreacion     ?? null,
          fechaEjecucion:   wo.fechaEjecucion    ?? null,
          spareParts:       wo.spareParts        ?? []
        };
      });
      loadedData.mantenimientosPeriodicos = (loadedData.mantenimientosPeriodicos || []).map(m => {
        if (!m) return m;
        return {
          ...m,
          fechaUltimaEjecucion: m.fechaUltimaEjecucion ?? m.fecha ?? null,
          historial:            m.historial             ?? []
        };
      });

      loadedData.historialEquipos = (loadedData.historialEquipos && typeof loadedData.historialEquipos === 'object')
        ? loadedData.historialEquipos : {};

      Object.assign(db, loadedData);

      reconstruirMantenimientos();

      actualizarListaMantenimientos();
    }

    // ── CARGA FIREBASE: Lee directamente de instalaciones/${INST()} ──────────────
    // Lee SIEMPRE desde instalaciones/${INST()} — sin fallback a edarData
    async function _leerConFallback(clave) {
      if (INST() === 'default') return null; // sin instalación → nada
      const snap = await realDb.ref(`instalaciones/${INST()}/${clave}`).once('value').catch(() => null);
      return snap ? snap.val() : null;
    }

    // workOrders
    const _wo = await _leerConFallback('workOrders');
    if (Array.isArray(_wo)) {
      db.workOrders = _wo.filter(wo => wo !== null && wo !== undefined);
      localStorage.setItem(LS_KEY_APP, JSON.stringify(db));
    }

    // workOrdersAverias
    const _woa = await _leerConFallback('workOrdersAverias');
    if (_woa !== null) {
      db.workOrdersAverias = Array.isArray(_woa) ? _woa.filter(Boolean) : [];
      localStorage.setItem(LS_KEY_APP, JSON.stringify(db));
    }

    // workOrdersTareas
    const _wot = await _leerConFallback('workOrdersTareas');
    if (_wot !== null) {
      db.workOrdersTareas = Array.isArray(_wot) ? _wot.filter(Boolean) : [];
      localStorage.setItem(LS_KEY_APP, JSON.stringify(db));
    }

    // mantenimientosPeriodicos
    const _mant = await _leerConFallback('mantenimientosPeriodicos');
    if (Array.isArray(_mant)) {
      db.mantenimientosPeriodicos = _mant.filter(m => m && m.accion);
      localStorage.setItem(LS_KEY_APP, JSON.stringify(db));
    }

    // equiposDb (estructura biblioteca)
    const _edb = await _leerConFallback('equiposDb');
    if (_edb) { window.equiposDb = _edb; guardarEquiposDb(); }

    // stock (equiposGuardados — inventario con cantidades)
    const _stock = await _leerConFallback('stock');
    if (Array.isArray(_stock) && window.equiposDb) {
      window.equiposDb.equiposGuardados = _stock;
      guardarEquiposDb();
      updateStockIcon();
    }

    // Leer equiposDb desde localStorage si Firebase no tenía nada
    const savedEquiposDb = localStorage.getItem(LS_KEY_EQUIPOS);
    if (savedEquiposDb && !_edb) window.equiposDb = JSON.parse(savedEquiposDb);

    updateStockIcon();

    // historialEquipos
    try {
      const _hist = await _leerConFallback('historialEquipos');
      if (_hist && typeof _hist === 'object') db.historialEquipos = _hist;
    } catch(e) { console.warn('historialEquipos load error:', e); }

    // Listeners se registran solo al entrar (ver enterBtn)

  } catch (error) {
    console.error('Error loading data:', error);
  }
}


/* =============================================================================
   5. EXCEL / GITHUB — exportación de informes
============================================================================= */

// Exporta una fila a un único archivo Excel persistente en GitHub (append)
async function _exportarInformeGitHub(nuevaFila, nombreHoja, archivo, mensajeGit, mensajeExito) {
  try {
    const path = `instalaciones/${INST()}/${archivo}.xlsx`;

    let sha = null;
    let rows = [];
    const getResult = await _llamarGithubExport({ action: 'get', path });
    if (getResult.exists) {
      sha = getResult.sha;
      const raw = Uint8Array.from(atob(getResult.content.replace(/\n/g, '')), c => c.charCodeAt(0));
      const wb  = XLSX.read(raw, { type: 'array' });
      rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
    }

    rows.push(nuevaFila);
    const encoded = await blobToBase64(crearExcelBlob(rows, nombreHoja));
    await _llamarGithubExport({ action: 'put', path, content: encoded, message: mensajeGit, sha });
    alert(mensajeExito);
  } catch (error) {
    console.error(`Error exporting ${archivo}:`, error);
    alert(`Error al exportar: ${error.message}`);
  }
}

// Descarga un fichero localmente sin pasar por GitHub
function _descargarLocal(blob, nombre) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.click();
  URL.revokeObjectURL(url);
}

async function exportarWorkOrderToExcel(workOrder) {
  const autor = _sesionAutor();
  const fila = _normalizarFilaParte({
    Equipo:          workOrder.equipo || '',
    FechaInicio:     workOrder.fechaProgramada || workOrder.fecha || workOrder.fechaInicio || '',
    Averia:          workOrder.averia || '',
    Causa:           workOrder.causa || '',
    FechaFin:        workOrder.fechaEjecucion || workOrder.fechaFin || '',
    Descripcion:     workOrder.descripcion || '',
    CreadoPorUid:    autor.uid,
    CreadoPorNombre: autor.nombre,
    CreadoPorEmail:  autor.email
  });
  const instActiva = localStorage.getItem('instalacionActiva') || INST();
  const path = `instalaciones/${instActiva}/partes.xlsx`;

  let sha = null; let rows = [];
  const getResult = await _llamarGithubExport({ action: 'get', path });
  if (getResult.exists) {
    sha = getResult.sha;
    const raw = Uint8Array.from(atob(getResult.content.replace(/\n/g, '')), c => c.charCodeAt(0));
    const wbParsed = XLSX.read(raw, { type: 'array' });
    rows = XLSX.utils.sheet_to_json(wbParsed.Sheets[wbParsed.SheetNames[0]]);
  }
  rows.push(fila);
  rows = rows.map(_normalizarFilaParte);
  const encoded = await blobToBase64(crearExcelBlob(rows, 'Partes'));
  await _llamarGithubExport({ action: 'put', path, content: encoded, message: `Parte completado: ${workOrder.equipo}`, sha });
  console.log('partes.xlsx actualizado en GitHub');
}

/* ── COLA DE EXPORTACIONES PENDIENTES (outbox) ─────────────────────────────
   Al completar un parte, su registro se guarda en Firebase en
   instalaciones/{INST}/exportPendientes/{clave} en la MISMA escritura atómica
   que lo quita de pendientes. Solo se borra de la cola cuando GitHub confirma
   el guardado. Si GitHub falla, el registro queda en la cola y se reintenta. */
let _procesandoCola = false;
let _ultimoReintentoCola = 0;

function _colaExportPath() { return `instalaciones/${INST()}/exportPendientes`; }

function _claveCola(prefijo, id, extra) {
  return (prefijo + '_' + id + (extra ? '_' + extra : '')).replace(/[.#$\[\]\/]/g, '_');
}

function _normalizarFilaParte(r) {
  r = r || {};
  return {
    Equipo:          r.Equipo || '',
    FechaInicio:     r.FechaInicio || '',
    Averia:          r.Averia || '',
    Causa:           r.Causa || '',
    FechaFin:        r.FechaFin || r.Fecha || '',
    Descripcion:     r.Descripcion || '',
    CreadoPorUid:    r.CreadoPorUid || '',
    CreadoPorNombre: r.CreadoPorNombre || '',
    CreadoPorEmail:  r.CreadoPorEmail || ''
  };
}

function _entradaColaParte(wo) {
  const autor = _sesionAutor();
  return {
    clave: _claveCola('wo', wo.id),
    entrada: {
      instalacion: INST(),
      archivo:     'partes',
      hoja:        'Partes',
      mensajeGit:  `Parte completado: ${wo.equipo || ''}`,
      creado:      new Date().toISOString(),
      fila: _normalizarFilaParte({
        Equipo:          wo.equipo || '',
        FechaInicio:     wo.fechaProgramada || wo.fecha || wo.fechaInicio || '',
        Averia:          wo.averia || '',
        Causa:           wo.causa || '',
        FechaFin:        wo.fechaEjecucion || wo.fechaFin || '',
        Descripcion:     wo.descripcion || '',
        CreadoPorUid:    autor.uid,
        CreadoPorNombre: autor.nombre,
        CreadoPorEmail:  autor.email
      })
    }
  };
}

function _entradaColaMantenimiento(m, fechaProgramada, fechaEjecucion) {
  return {
    clave: _claveCola('mp', m.id, fechaEjecucion),
    entrada: {
      instalacion: INST(),
      archivo:     'maintenance',
      hoja:        'Mantenimientos',
      mensajeGit:  'Add completed maintenance record',
      creado:      new Date().toISOString(),
      fila: {
        FechaProgramada: fechaProgramada || '',
        FechaEjecucion:  fechaEjecucion || '',
        Equipo:          m.equipo || '',
        Accion:          m.accion || '',
        Estado:          'completado',
        ID:              String(m.id) + '_' + fechaEjecucion
      }
    }
  };
}

// Escritura atómica: actualiza la lista de pendientes Y añade el registro a la cola.
// Devuelve true si se usó la cola. Si las reglas de Firebase no permiten la cola,
// guarda como antes (sin cola) para no impedir completar partes.
async function _guardarYEncolar(refPath, valor, item) {
  const updates = {};
  updates[refPath] = valor;
  updates[`${_colaExportPath()}/${item.clave}`] = item.entrada;
  try {
    await realDb.ref().update(updates);
    return true;
  } catch (e) {
    if (e && e.code === 'PERMISSION_DENIED') {
      console.warn('Cola de exportación no permitida por las reglas de Firebase; se guarda sin cola.', e);
      await realDb.ref(refPath).set(valor);
      return false;
    }
    throw e;
  }
}

// Orden fijo de columnas del Excel de mantenimientos periódicos (Firebase devuelve las claves en orden alfabético)
const _ORDEN_MANTENIMIENTO = ['FechaProgramada', 'FechaEjecucion', 'Equipo', 'Accion', 'Estado', 'ID'];
function _ordenarFilaMantenimiento(r) {
  r = r || {}; const o = {};
  _ORDEN_MANTENIMIENTO.forEach(k => { o[k] = (k in r) ? r[k] : ''; });
  Object.keys(r).forEach(k => { if (!(k in o)) o[k] = r[k]; });
  return o;
}

// Sube al Excel de GitHub las filas indicadas (evita duplicados por ID y reintenta ante conflictos)
async function _subirFilasGitHub(path, grupo) {
  let ultimoError;
  for (let intento = 0; intento < 3; intento++) {
    try {
      let sha = null;
      let rows = [];
      const getResult = await _llamarGithubExport({ action: 'get', path });
      if (getResult.exists) {
        sha = getResult.sha;
        const raw = Uint8Array.from(atob(getResult.content.replace(/\n/g, '')), c => c.charCodeAt(0));
        const wb  = XLSX.read(raw, { type: 'array' });
        rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
      }
      const idsExistentes = new Set(rows.map(r => r && r.ID).filter(Boolean).map(String));
      const nuevas = grupo.items.map(i => i.fila).filter(f => !f.ID || !idsExistentes.has(String(f.ID)));
      if (nuevas.length) {
        rows.push(...nuevas);
        if (grupo.hoja === 'Partes') rows = rows.map(_normalizarFilaParte);
        else if (grupo.hoja === 'Mantenimientos') rows = rows.map(_ordenarFilaMantenimiento);
        const encoded = await blobToBase64(crearExcelBlob(rows, grupo.hoja));
        await _llamarGithubExport({ action: 'put', path, content: encoded, message: grupo.mensajeGit, sha });
      }
      return;
    } catch (e) {
      ultimoError = e;
      await new Promise(r => setTimeout(r, 800 * (intento + 1)));
    }
  }
  throw ultimoError;
}

// Procesa la cola: exporta a GitHub y borra de la cola SOLO lo confirmado
async function _procesarColaExportaciones() {
  if (_procesandoCola) return { exportados: 0, pendientes: null };
  _procesandoCola = true;
  try {
    const snap  = await realDb.ref(_colaExportPath()).once('value');
    const cola  = snap.val() || {};
    const grupos = {};
    Object.keys(cola).forEach(k => {
      const e = cola[k];
      if (!e || !e.fila || !e.archivo) return;
      const path = `instalaciones/${e.instalacion || INST()}/${e.archivo}.xlsx`;
      if (!grupos[path]) grupos[path] = { hoja: e.hoja || 'Hoja1', mensajeGit: e.mensajeGit || 'Add record', items: [] };
      grupos[path].items.push({ clave: k, fila: e.fila });
    });
    let exportados = 0;
    for (const path of Object.keys(grupos)) {
      const g = grupos[path];
      try {
        await _subirFilasGitHub(path, g);
        const borrar = {};
        g.items.forEach(i => { borrar[i.clave] = null; });
        await realDb.ref(_colaExportPath()).update(borrar);
        exportados += g.items.length;
      } catch (err) {
        console.warn('Exportación a GitHub pendiente (se reintentará):', path, err && err.message);
      }
    }
    const resto = await realDb.ref(_colaExportPath()).once('value');
    return { exportados, pendientes: Object.keys(resto.val() || {}).length };
  } finally {
    _procesandoCola = false;
  }
}

// Reintento automático y silencioso (máx. 1 vez por minuto)
async function _reintentarColaSilencioso() {
  if (Date.now() - _ultimoReintentoCola < 60000) return;
  _ultimoReintentoCola = Date.now();
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const r = await _procesarColaExportaciones();
    if (r.exportados > 0) console.log(`Cola de exportación: ${r.exportados} registro(s) enviados a GitHub`);
  } catch (e) {
    console.warn('Reintento de cola de exportación:', e && e.message);
  }
}

// Reintento manual (se puede enlazar a un botón: onclick="reintentarExportaciones()")
window.reintentarExportaciones = async function() {
  try {
    const r = await _procesarColaExportaciones();
    if (r.pendientes === null) alert('Ya hay una exportación en curso. Inténtalo en unos segundos.');
    else if (r.pendientes === 0) alert(r.exportados > 0 ? `Exportados ${r.exportados} registro(s) a GitHub.` : 'No hay exportaciones pendientes.');
    else alert(`Exportados ${r.exportados}. Quedan ${r.pendientes} pendientes (sin conexión con GitHub).`);
  } catch (e) {
    alert('No se pudo procesar la cola de exportaciones: ' + e.message);
  }
};
window.addEventListener('online', _reintentarColaSilencioso);

// --- Exportadores por tipo de informe ---

async function exportarIncidenciaGitHub() {
  const fecha      = document.getElementById('fechaIncidencia').value;
  const operario   = document.getElementById('operarioIncidencia').value;
  const equipo     = document.getElementById('incidenciaEquipo').value;
  const descripcion = document.getElementById('descripcionIncidencia').value;
  if (!fecha || !operario || !descripcion) { alert('Por favor complete todos los campos'); return; }
  await _exportarInformeGitHub(
    { Fecha: fecha, Operario: operario, Descripcion: descripcion },
    'Incidencias', 'incidencias', 'Add incident report', 'Incidencia exportada a GitHub con éxito'
  );
}

async function exportarIncidenciaLocal() {
  const fecha      = document.getElementById('fechaIncidencia').value;
  const operario   = document.getElementById('operarioIncidencia').value;
  const equipo     = document.getElementById('incidenciaEquipo').value;
  const descripcion = document.getElementById('descripcionIncidencia').value;
  if (!fecha || !operario || !equipo || !descripcion) { alert('Por favor complete todos los campos'); return; }
  try {
    const blob = crearExcelBlob([{ Fecha: fecha, Operario: operario, Equipo: equipo, Descripcion: descripcion }], 'Incidencia');
    _descargarLocal(blob, `incidencia_${Date.now()}.xlsx`);
    alert('Incidencia descargada con éxito');
  } catch (error) {
    console.error('Error downloading incident:', error);
    alert('Error al descargar la incidencia: ' + error.message);
  }
}

async function exportarRutinaGitHub() {
  const fecha      = document.getElementById('fechaRutina').value;
  const operario   = _sesionAutor().nombre || _sesionAutor().email;
  const equipo     = document.getElementById('rutinaEquipo').value;
  const descripcion = document.getElementById('descripcionRutina').value;
  if (!fecha || !descripcion) { alert('Por favor complete todos los campos'); return; }
  await _exportarInformeGitHub(
    { Fecha: fecha, Operario: operario, Descripcion: descripcion },
    'Rutinas', 'rutinas', 'Add routine report', 'Rutina exportada a GitHub con éxito'
  );
}

async function exportarPreventivoGitHub() {
  const fecha      = document.getElementById('fechaPreventivo').value;
  const operario   = document.getElementById('operarioPreventivo').value;
  const equipo     = document.getElementById('preventivoEquipo').value;
  const descripcion = document.getElementById('descripcionPreventivo').value;
  const gravedad   = document.getElementById('gravedadPreventivo').value;
  if (!fecha || !operario || !equipo || !descripcion) { alert('Por favor complete todos los campos'); return; }
  if (equipo) {
    try {
      await _guardarHistorialEquipo(equipo, { fecha, descripcion, tipo: 'preventivo' });
    } catch(e) { console.warn('historial preventivo error:', e); }
  }
  await _exportarInformeGitHub(
    { Fecha: fecha, Operario: operario, Equipo: equipo, Descripcion: descripcion,
      CreadoPorUid: _sesionAutor().uid, CreadoPorNombre: _sesionAutor().nombre, CreadoPorEmail: _sesionAutor().email },
    'Preventivos', 'preventivos', 'Add preventive maintenance report', 'Preventivo exportado a GitHub con éxito'
  );
}
async function exportarCorrectivoGitHub() {
  const fecha      = document.getElementById('fechaCorrectivo').value;
  const operario   = document.getElementById('operarioCorrectivo').value;
  const equipo     = document.getElementById('correctivoEquipo').value;
  const descripcion = document.getElementById('descripcionCorrectivo').value;
  const gravedad   = document.getElementById('gravedadCorrectivo').value;
  const solucion   = document.getElementById('solucionCorrectivo').value;
  const averia   = document.getElementById('averiaCorrectivo')     ? document.getElementById('averiaCorrectivo').value     : '';
  const causa    = document.getElementById('causaCorrectivo')      ? document.getElementById('causaCorrectivo').value      : '';
  const fechaFin = document.getElementById('fechaFinCorrectivo')   ? document.getElementById('fechaFinCorrectivo').value   : '';
  if (!fecha || !equipo || !descripcion) { alert('Por favor complete todos los campos'); return; }
  if (equipo) {
    try {
      await _guardarHistorialEquipo(equipo, { fecha: fechaFin || fecha, descripcion, tipo: 'correctivo' });
    } catch(e) { console.warn('historial correctivo error:', e); }
  }
  await _exportarInformeGitHub(
    { Equipo: equipo, FechaInicio: fecha, Averia: averia, Causa: causa, FechaFin: fechaFin, Descripcion: descripcion,
      CreadoPorUid: _sesionAutor().uid, CreadoPorNombre: _sesionAutor().nombre, CreadoPorEmail: _sesionAutor().email },
    'Correctivos', 'correctivos', 'Add corrective maintenance report', 'Correctivo exportado a GitHub con éxito'
  );
}

async function exportarModificativoGitHub() {
  const fecha      = document.getElementById('fechaModificativo').value;
  const operario   = document.getElementById('operarioModificativo').value;
  const equipo     = document.getElementById('equipoModificativo').value;
  const descripcion = document.getElementById('descripcionModificativo').value;
  const motivo     = document.getElementById('motivoModificativo').value;
  const averia   = document.getElementById('averiaModificativo')   ? document.getElementById('averiaModificativo').value   : '';
  const causa    = document.getElementById('causaModificativo')    ? document.getElementById('causaModificativo').value    : '';
  const fechaFin = document.getElementById('fechaFinModificativo') ? document.getElementById('fechaFinModificativo').value : '';
  if (!fecha || !equipo || !descripcion) { alert('Por favor complete todos los campos'); return; }
  if (equipo) {
    try {
      await _guardarHistorialEquipo(equipo, { fecha: fechaFin || fecha, descripcion, tipo: 'modificativo' });
    } catch(e) { console.warn('historial modificativo error:', e); }
  }
  await _exportarInformeGitHub(
    { Equipo: equipo, FechaInicio: fecha, Averia: averia, Causa: causa, FechaFin: fechaFin, Descripcion: descripcion,
      CreadoPorUid: _sesionAutor().uid, CreadoPorNombre: _sesionAutor().nombre, CreadoPorEmail: _sesionAutor().email },
    'Modificativos', 'modificativos', 'Add modificative maintenance report', 'Modificativo exportado a GitHub con éxito'
  );
}

async function exportarBackup() {
  try {
    const inst = INST();
    const leer = (ruta) => Promise.race([
      realDb.ref(ruta).once('value').then(s => s.val()),
      new Promise((_, rej) => setTimeout(() => rej(new Error('tiempo agotado')), 8000))
    ]);
    // Datos que viven solo en Firebase: se guardan en el backup como copia de seguridad
    const rutas = {
      workOrders:         `instalaciones/${inst}/workOrders`,
      workOrdersAverias:  `instalaciones/${inst}/workOrdersAverias`,
      workOrdersTareas:   `instalaciones/${inst}/workOrdersTareas`,
      almacen:            `instalaciones/${inst}/almacen`,
      almacenFamilias:    `instalaciones/${inst}/almacenFamilias`,
      documentos:         `instalaciones/${inst}/documentos`,
      historialEquipos:   `instalaciones/${inst}/historialEquipos`,
      historialTrabajos:  `instalaciones/${inst}/historialTrabajos`,
      preventivosEquipos: `instalaciones/${inst}/preventivosEquipos`,
      trabajosPeriodicos: `instalaciones/${inst}/trabajosPeriodicos`,
      compra:             `compra/${inst}/compra`
    };
    const datos = {}; const noLeidos = [];
    await Promise.all(Object.keys(rutas).map(async (k) => {
      try { const v = await leer(rutas[k]); if (v !== null && v !== undefined) datos[k] = v; }
      catch (e) { noLeidos.push(k); }
    }));
    const backupData = {
      version: 2,
      instalacion: inst,
      fecha: new Date().toISOString(),
      equipos: window.equiposDb.equiposGuardados || [],
      mantenimientos: db.mantenimientosPeriodicos || [],
      datos
    };
    const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
    _descargarLocal(blob, `EDAR_backup_${inst}_${_hoyISO()}.json`);
    alert('Backup exportado con éxito' + (noLeidos.length ? '\n\nNo se pudieron leer (sin conexión o sin permiso): ' + noLeidos.join(', ') : ''));
  } catch (error) {
    console.error('Error al exportar backup:', error);
    alert('Error al exportar el backup: ' + error.message);
  }
}

// Restaura SOLO equipos y mantenimientos periódicos (el resto del archivo, bajo "datos", es copia de seguridad).
async function importarBackup() {
  const fileInput = document.getElementById('backupFileInput');
  const file = fileInput.files[0];
  if (!file) { alert('Por favor seleccione un archivo'); return; }
  const reader = new FileReader();
  reader.onerror = () => alert('No se pudo leer el archivo.');
  reader.onload = async function(e) {
    const hecho = [];
    try {
      const data = JSON.parse(e.target.result);
      const equipos = data && Array.isArray(data.equipos) ? data.equipos : null;
      const mants   = data && Array.isArray(data.mantenimientos) ? data.mantenimientos : null;
      if (!equipos && !mants) throw new Error('Formato de archivo inválido');
      const objetos = (a) => a.every(x => x && typeof x === 'object');
      if ((equipos && !objetos(equipos)) || (mants && !objetos(mants))) throw new Error('El archivo contiene datos con formato incorrecto');

      const inst = INST();
      if (data.instalacion && data.instalacion !== inst &&
          !confirm(`Este backup es de la instalación «${data.instalacion}» y tienes activa «${inst}». ¿Seguro que quieres importarlo aquí?`)) return;

      const lineas = [];
      if (equipos) lineas.push(`• Equipos: ${equipos.length} (ahora hay ${(window.equiposDb.equiposGuardados || []).length})`);
      if (mants)   lineas.push(`• Mantenimientos periódicos: ${mants.length} (ahora hay ${(db.mantenimientosPeriodicos || []).length})`);
      if (!confirm(`Se SUSTITUIRÁ lo que hay en la instalación «${inst}» por el contenido del archivo:\n${lineas.join('\n')}\n\nNo se puede deshacer. ¿Continuar?`)) return;

      // Primero Firebase (fuente de verdad); solo si acepta, se actualiza memoria y localStorage
      if (equipos) {
        await realDb.ref(`instalaciones/${inst}/stock`).set(equipos);
        window.equiposDb.equiposGuardados = equipos;
        guardarEquiposDb();
        hecho.push('equipos');
      }
      if (mants) {
        await realDb.ref(`instalaciones/${inst}/mantenimientosPeriodicos`).set(mants);
        db.mantenimientosPeriodicos = mants;
        localStorage.setItem(LS_KEY_APP, JSON.stringify(db));
        hecho.push('mantenimientos');
      }
      alert('Backup importado con éxito');
      actualizarListaMantenimientos();
      actualizarListaEquipos();
      updateStockIcon();
      updateNotificationIcons();
      fileInput.value = '';
    } catch (error) {
      console.error('Error al importar backup:', error);
      alert('Error al importar el backup: ' + error.message +
        (hecho.length ? '\n\nYa restaurado antes del error: ' + hecho.join(', ') : '\n\nNo se ha cambiado nada.'));
    }
  };
  reader.readAsText(file);
}


/* =============================================================================
   6. UI — POPUPS
============================================================================= */

// Crea y muestra un popup genérico; devuelve el contenedor de contenido
function _crearPopup(titulo) {
  const existing = document.querySelector('.notification-popup');
  if (existing) existing.remove();

  // .notification-popup es la capa (fondo oscuro); .np-dialog es la ventana
  const popup = document.createElement('div');
  popup.className = 'notification-popup';
  popup.dataset.popup = titulo; // identifica qué popup es, para que solo lo cierre quien le corresponde
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-modal', 'true');
  popup.setAttribute('aria-label', titulo);
  popup.innerHTML = `
    <div class="np-dialog">
      <div class="np-header">
        <h3>${_h(titulo)}</h3>
        <span class="np-count" id="popupCount" style="display:none"></span>
        <button type="button" class="np-close" aria-label="Cerrar" onclick="closePopup(this)">&times;</button>
      </div>
      <div id="popupContent" class="np-body"></div>
    </div>
  `;
  document.body.appendChild(popup);
  popup.style.display = 'flex';

  // Si se está editando un parte, no se cierra por accidente al pulsar fuera o con Escape
  popup.addEventListener('input', e => {
    if (e.target.closest && e.target.closest('.work-order-edit-form, .edit-form')) popup.dataset.sucio = '1';
  });
  // Pulsar el fondo oscuro cierra la ventana (salvo que haya cambios sin guardar)
  popup.addEventListener('click', e => {
    if (e.target === popup && popup.dataset.sucio !== '1') popup.remove();
  });

  // Contador de registros visibles en la cabecera
  const body  = popup.querySelector('#popupContent');
  const count = popup.querySelector('#popupCount');
  const actualizarContador = () => {
    const n = body.querySelectorAll('.pending-record').length;
    count.textContent = n ? String(n) : '';
    count.style.display = n ? '' : 'none';
  };
  new MutationObserver(actualizarContador).observe(body, { childList: true, subtree: true });

  return body;
}

// Escape cierra la ventana abierta (salvo que haya cambios sin guardar)
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const p = document.querySelector('.notification-popup');
  if (p && p.dataset.sucio !== '1') p.remove();
});


// Cierra el popup abierto SOLO si es uno de los indicados (evita cerrar popups ajenos)
function _cerrarPopupSiEs(...titulos) {
  const p = document.querySelector('.notification-popup');
  if (p && titulos.includes(p.dataset.popup)) p.remove();
}

// Vuelve a pintar una lista de pendientes conservando los filtros elegidos y la posición de desplazamiento
function _conservarVista(refrescar) {
  const p = document.querySelector('.notification-popup');
  const cuerpo = p && (p.querySelector('.np-body') || p);
  const scroll = cuerpo ? cuerpo.scrollTop : 0;
  const filtros = p ? [...p.querySelectorAll('.pending-filter-bar select')].map(s => [s.id, s.value]) : [];
  refrescar();
  const p2 = document.querySelector('.notification-popup'); if (!p2) return;
  let cambiado = false;
  filtros.forEach(([id, v]) => { const s = id && p2.querySelector('#' + id); if (s && s.value !== v && [...s.options].some(o => o.value === v)) { s.value = v; cambiado = true; } });
  if (cambiado) { const s = p2.querySelector('.pending-filter-bar select'); if (s) s.dispatchEvent(new Event('change')); }
  const c2 = p2.querySelector('.np-body') || p2; c2.scrollTop = scroll;
}

function closePopup(buttonElement) {
  const popup = buttonElement.closest('.notification-popup');
  if (popup) popup.remove();
}

function showPendingWorkOrders() {
  const content = _crearPopup('Partes de Trabajo Pendientes');

  const pendingOrders = ordenarPendientes(
    _filtrarPorRol((db.workOrders || []).filter(o => o && o.estado === 'pendiente' && o.familia !== "MANTENIMIENTO")),
    'prioridad'
  );

  if (!pendingOrders.length) {
    content.innerHTML = '<p>No hay partes de trabajo pendientes</p>';
    return;
  }

  pendingOrders.forEach(order => {
    const photoHtml = _fotoHtml(order);
    const div = document.createElement('div');
    div.className = 'pending-record overdue';
    div.dataset.id = order.id;
    div.innerHTML = `
    <h4>${_h(order.equipo) || ''} ${prioridadBadgeHtml(order.prioridad)}</h4>
      <p><strong>Programado:</strong> ${order.fechaProgramada || order.fecha || ''} &nbsp;|&nbsp; <strong>Creado:</strong> ${order.fechaCreacion ? order.fechaCreacion.split('T')[0] : ''}</p>
      <p>Operario: <input type="text" value="${_h(order.operario) || ''}" onchange="updateWorkOrderOperator(${order.id}, this.value)"></p>
      <p>Descripción: ${_h(order.descripcion) || ''}</p>
      <p>Estado: ${order.estado || ''}</p>
      ${photoHtml}
      <button class="button" onclick="editWorkOrder(${order.id})">Editar</button>
      <button class="button" onclick="completeWorkOrder(${order.id}, this)">Marcar como completado</button>
      <div class="work-order-edit-form" id="edit-form-${order.id}">
        <div class="form-group">
          <label>Descripción:</label>
          <textarea id="edit-description-${order.id}">${_h(order.descripcion) || ''}</textarea>
        </div>
        <div class="form-group">
          <label>Operario:</label>
            <input type="text" id="edit-operator-${order.id}" value="${_h(order.operario) || ''}" />
        </div>
        <div class="form-group"><label>Prioridad:</label>${prioridadSelectHtml(order.id, order.prioridad)}
        </div>
        <div class="form-group">
          <label>Consumo de Recambios:</label>
          <select id="spare-part-${order.id}">
            <option value="">Seleccionar recambio</option>
            ${getSparePartsOptions(order.equipo)}
          </select>
          <input type="number" id="spare-part-quantity-${order.id}" placeholder="Cantidad" min="1">
          <button class="button" onclick="addSparePart(${order.id})">Añadir Recambio</button>
        </div>
        <div id="spare-parts-list-${order.id}" class="spare-parts-list">
          ${renderUsedSpareParts(order.spareParts || [])}
        </div>
        <div class="edit-delete-buttons">
          <button class="button" onclick="saveWorkOrderChanges(${order.id})">Guardar Cambios</button>
          <button class="button" onclick="cancelWorkOrderEdit(${order.id})">Cancelar</button>
        </div>
      </div>
    `;
    content.appendChild(div);
  });
}

async function showPendingMaintenances() {
  const content = _crearPopup('Mantenimientos Pendientes');

  if (!db.mantenimientosPeriodicos || !Array.isArray(db.mantenimientosPeriodicos)) {
    content.innerHTML = '<p>No hay mantenimientos vencidos</p>';
    return;
  }

  const vencidos = ordenarPorPropiedad(
    _filtrarPorRol((db.mantenimientosPeriodicos || []).filter(m => m && m.tipo === 'preventivo' && esMantenimientoVencido(m))),
    'equipo'
  );

  if (!vencidos.length) {
    content.innerHTML = '<p>No hay preventivos vencidos</p>';
    return;
  }

  vencidos.forEach(m => {
    if (!m) return;
    const nextDate = calcularProximaFecha(m);
    const div = document.createElement('div');
    div.className = 'pending-record overdue';
    div.innerHTML = `
      <h4>${_h(m.equipo)}</h4>
      <p>Operario: <input type="text" value="${_h(m.operario) || ''}" onchange="updateMaintenanceOperator('${m.id}', this.value)"></p>
      <p><strong>Acción:</strong> ${_h(m.accion)}</p>
      <p><strong>Periodicidad:</strong> ${m.periodicidad} días</p>
      <p><strong>Última ejecución:</strong> ${m.fechaUltimaEjecucion || m.fecha || '—'}</p>
      <p><strong>Fecha prevista:</strong> ${nextDate.toLocaleDateString()}</p>
      <p><strong>Ejecuciones registradas:</strong> ${(m.historial || []).length}</p>
      <div class="edit-delete-buttons">
        <button class="button" onclick="completeMaintenance('${m.id}', this)">Marcar como completado</button>
      </div>
    `;
    content.appendChild(div);
  });
}

function showStockAlerts() {
  const content = _crearPopup('Alertas de Stock');

  if (!window.equiposDb || !window.equiposDb.equiposGuardados) {
    content.innerHTML = '<p>No hay datos de inventario disponibles</p>';
    return;
  }

  const outOfStockItems = [];
  window.equiposDb.equiposGuardados.forEach(equipo => {
    if (!equipo) return;
    if (equipo.cantidad === 0) {
      outOfStockItems.push({ equipo: equipo.equipo, recambio: equipo.recambio, cantidad: 0 });
    }
    if (equipo.recambios && Array.isArray(equipo.recambios)) {
      equipo.recambios.forEach(r => {
        if (r.cantidad === 0) outOfStockItems.push({ equipo: equipo.equipo, recambio: r.nombre, cantidad: 0 });
      });
    }
  });

  if (!outOfStockItems.length) {
    content.innerHTML = '<p>No hay items sin stock</p>';
    return;
  }

  ordenarPorPropiedad(outOfStockItems, 'equipo').forEach(item => {
    const div = document.createElement('div');
    div.className = 'stock-info';
    div.innerHTML = `<h4>${_h(item.equipo)}</h4><p>Recambio: ${_h(item.recambio)}</p><p>Stock: ${_h(item.cantidad)}</p>`;
    content.appendChild(div);
  });
}

function showPhotoModal(photoUrl) {
  const modal = document.createElement('div');
  modal.className = 'photo-modal';
  modal.innerHTML = `
    <button class="photo-modal-close" onclick="this.parentElement.remove()">×</button>
    <img src="${photoUrl}" alt="Foto ampliada">
  `;
  document.body.appendChild(modal);
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
}


/* =============================================================================
   7. UI — ICONOS DE NOTIFICACIÓN
============================================================================= */

// Aplica o elimina la clase 'has-notifications' en un elemento icono
function _setIconEstado(iconEl, activo) {
  if (!iconEl) return;
  if (activo) {
    iconEl.classList.add('has-notifications');
    iconEl.style.color = '#0055a4';
  } else {
    iconEl.classList.remove('has-notifications');
    iconEl.style.color = 'white';
  }
}

function updateNotificationIcons() {
  // Sin instalación activa, no mostrar nada
  if (INST() === 'default') {
    ['maintenanceIcon','tareasProgramadasIcon','workOrderIconAverias','workOrderIconTareas'].forEach(id => {
      const el = document.getElementById(id);
      if (el) { el.classList.remove('has-notifications'); el.style.color = ''; }
    });
    return;
  }
  const tienePreventivos = (db.mantenimientosPeriodicos || []).some(m => m && m.tipo === 'preventivo' && esMantenimientoVencido(m));
  _setIconEstado(document.getElementById('maintenanceIcon'), tienePreventivos);

  const tieneTareasProg = (db.mantenimientosPeriodicos || []).some(m => m && m.tipo === 'trabajo' && esMantenimientoVencido(m));
  _setIconEstado(document.getElementById('tareasProgramadasIcon'), tieneTareasProg);

  if (!tienePreventivos && !tieneTareasProg) {
    _cerrarPopupSiEs('Mantenimientos Pendientes', 'Preventivos de Equipos', 'Trabajos Periódicos');
  }

  const tieneAverias = (db.workOrdersAverias || []).some(o => o && (!o.estado || o.estado === 'pendiente' || o.estado === 'en_curso'));
  _setIconEstado(document.getElementById('workOrderIconAverias'), tieneAverias);

  const tiene = (db.workOrdersTareas || []).some(o => o && (!o.estado || o.estado === 'pendiente' || o.estado === 'en_curso'));
  _setIconEstado(document.getElementById('workOrderIconTareas'), tiene);
}

window.updateNotificationIcons = updateNotificationIcons;
window.actualizarDatalistEquipos        = actualizarDatalistEquipos;
window.poblarSelectEquiposJerarquico    = poblarSelectEquiposJerarquico;
window.showPendingAverias      = showPendingAverias;
window.showPendingTareas               = showPendingTareas;
window._aplicarFiltroPendientesAverias = _aplicarFiltroPendientesAverias;
window._aplicarFiltroPendientesTareas  = _aplicarFiltroPendientesTareas;
window.renderMantenimientosSeparados   = renderMantenimientosSeparados;
window.reconstruirMantenimientos       = reconstruirMantenimientos;

function showPreventivosEquipos() {
  const content = _crearPopup('Preventivos de Equipos');
  const vencidos = (db.mantenimientosPeriodicos || []).filter(m =>
    m && m.tipo === 'preventivo' && esMantenimientoVencido(m)
  );
  if (!vencidos.length) { content.innerHTML = '<p>No hay preventivos vencidos</p>'; return; }
  vencidos.forEach(m => {
    const nextDate = calcularProximaFecha(m);
    const div = document.createElement('div');
    div.className = 'pending-record overdue';
    const esAdmin = localStorage.getItem('usuarioRol') === 'admin';
    const asigHtml = esAdmin
      ? '<div class="work-order-edit-form" id="asig-form-' + m.id + '" style="display:none;margin-top:8px">'
        + '<div class="form-group"><label>Asignado a (usuario(s) sistema):</label><div id="asig-sel-' + m.id + '" style="max-height:150px;overflow-y:auto;border:1px solid var(--border);border-radius:4px;padding:6px"></div></div>'
        + '<div class="form-group"><label>Asignado a (externo / turno):</label><input type="text" id="asig-ext-' + m.id + '" value="' + (m.asignadoAExterno || '') + '" placeholder="Ej: Tecnicwater, Turno tarde..."></div>'
        + '<button class="button button--sm" onclick="guardarAsignacionIcono(\'' + m.id + '\')">💾 Guardar asignación</button>'
        + '</div>'
      : '';
    div.innerHTML = `
      <h4>${_h(m.equipo)}</h4>
      <p><strong>Acción:</strong> ${_h(m.accion)}</p>
      <p><strong>Periodicidad:</strong> ${m.periodicidad} días</p>
      <p><strong>Vencido desde:</strong> ${nextDate.toLocaleDateString()}</p>
      <p><strong>Asignado a:</strong> ${_h(_getAsignadosNombres(m).join(', ')) || m.asignadoAExterno || '<span class="opacity-muted">Sin asignar</span>'}</p>
      ${esAdmin ? '<button class="button" onclick="toggleAsigForm(\'' + m.id + '\')">👤 Asignar</button>' : ''}
      <button class="button" onclick="completeMaintenance('${m.id}', this)">Marcar como completado</button>
    ` + asigHtml;
    content.appendChild(div);
  });
}

// Alias para compatibilidad con onclick en HTML
function showPendingPreventivos() { showPreventivosEquipos(); }

function showTareasProgramadas() {
  const content = _crearPopup('Trabajos Periódicos');
  const vencidos = (db.mantenimientosPeriodicos || []).filter(m =>
    m && m.tipo === 'trabajo' && esMantenimientoVencido(m)
  );
  if (!vencidos.length) { content.innerHTML = '<p>No hay trabajos periódicos vencidos</p>'; return; }
  vencidos.forEach(m => {
    const nextDate = calcularProximaFecha(m);
    const div = document.createElement('div');
    div.className = 'pending-record overdue';
    const esAdmin = localStorage.getItem('usuarioRol') === 'admin';
    const asigHtml = esAdmin
      ? '<div class="work-order-edit-form" id="asig-form-' + m.id + '" style="display:none;margin-top:8px">'
        + '<div class="form-group"><label>Asignado a (usuario(s) sistema):</label><div id="asig-sel-' + m.id + '" style="max-height:150px;overflow-y:auto;border:1px solid var(--border);border-radius:4px;padding:6px"></div></div>'
        + '<div class="form-group"><label>Asignado a (externo / turno):</label><input type="text" id="asig-ext-' + m.id + '" value="' + (m.asignadoAExterno || '') + '" placeholder="Ej: Tecnicwater, Turno tarde..."></div>'
        + '<button class="button button--sm" onclick="guardarAsignacionIcono(\'' + m.id + '\')">💾 Guardar asignación</button>'
        + '</div>'
      : '';
    div.innerHTML = `
      <h4>${_h(m.equipo || m.accion) || 'Trabajo periódico'}</h4>
      <p><strong>Acción:</strong> ${_h(m.accion) || '—'}</p>
      <p><strong>Periodicidad:</strong> ${m.periodicidad} días</p>
      <p><strong>Vencido desde:</strong> ${nextDate.toLocaleDateString()}</p>
      <p><strong>Asignado a:</strong> ${_h(_getAsignadosNombres(m).join(', ')) || m.asignadoAExterno || '<span class="opacity-muted">Sin asignar</span>'}</p>
      ${esAdmin ? '<button class="button" onclick="toggleAsigForm(\'' + m.id + '\')">👤 Asignar</button>' : ''}
      <button class="button" onclick="completeMaintenance('${m.id}', this)">Marcar como completado</button>
    ` + asigHtml;
    content.appendChild(div);
  });
}

window.showPreventivosEquipos  = showPreventivosEquipos;
window.showPendingPreventivos   = showPendingPreventivos;
window.showTareasProgramadas   = showTareasProgramadas;
window.checkPendingAverias     = checkPendingAverias;
window.checkPendingTareas      = checkPendingTareas;

async function toggleAsigForm(id) {
  const f = document.getElementById('asig-form-' + id);
  if (!f) return;
  const abrir = f.style.display === 'none';
  f.style.display = abrir ? 'block' : 'none';
  if (abrir) {
    const sel = document.getElementById('asig-sel-' + id);
    if (sel && !sel.dataset.cargado) {
      const m = db.mantenimientosPeriodicos.find(m => String(m.id) === String(id));
      await _cargarOperariosCheckboxes('asig-sel-' + id, _getAsignadosUids(m));
      sel.dataset.cargado = '1';
    }
  }
}

async function guardarAsignacionIcono(id) {
  const idx = db.mantenimientosPeriodicos.findIndex(m => String(m.id) === String(id));
  if (idx === -1) { alert('No encontrado.'); return; }
  const sel     = document.getElementById('asig-sel-' + id);
  const ext     = document.getElementById('asig-ext-' + id);
  const marcados = sel ? Array.from(sel.querySelectorAll('input[type=checkbox]:checked')) : [];
  const uids    = marcados.map(c => c.value);
  const nombres = marcados.map(c => c.dataset.nombre);
  const extVal  = ext?.value.trim() || '';
  Object.assign(db.mantenimientosPeriodicos[idx], _pnLeer('asig-sel-' + id));
  db.mantenimientosPeriodicos[idx].asignadoAUids    = uids;
  db.mantenimientosPeriodicos[idx].asignadoANombres = nombres;
  db.mantenimientosPeriodicos[idx].asignadoAExterno = uids.length ? '' : extVal;
  // Limpieza de campos antiguos para evitar inconsistencia de datos
  delete db.mantenimientosPeriodicos[idx].asignadoAUid;
  delete db.mantenimientosPeriodicos[idx].asignadoANombre;
  try {
    await realDb.ref(`instalaciones/${INST()}/mantenimientosPeriodicos`).set(db.mantenimientosPeriodicos);
    await saveToLocalStorage();
    alert('✅ Asignación guardada.');
    const p = document.querySelector('.notification-popup');
    const refrescar = { 'Preventivos de Equipos': showPreventivosEquipos, 'Trabajos Periódicos': showTareasProgramadas, 'Mantenimientos Pendientes': showPendingMaintenances }[p && p.dataset.popup];
    if (refrescar) _conservarVista(refrescar); else toggleAsigForm(id);
    updateNotificationIcons();
  } catch(e) { alert('Error: ' + e.message); }
}
window.toggleAsigForm          = toggleAsigForm;
window.guardarAsignacionIcono  = guardarAsignacionIcono;



function checkPendingWorkOrders() {
  // kept for compatibility — delegates to split functions
  checkPendingAverias();
  checkPendingTareas();
}

function checkPendingAverias() {
  const tiene = (db.workOrdersAverias || []).some(o => o && (!o.estado || o.estado === 'pendiente' || o.estado === 'en_curso'));
  _setIconEstado(document.getElementById('workOrderIconAverias'), tiene);
  if (!tiene) _cerrarPopupSiEs('Partes de Avería Pendientes');
}

function checkPendingTareas() {
  const tiene = (db.workOrdersTareas || []).some(o => o && (!o.estado || o.estado === 'pendiente' || o.estado === 'en_curso'));
  _setIconEstado(document.getElementById('workOrderIconTareas'), tiene);
  if (!tiene) _cerrarPopupSiEs('Tareas Operativas Pendientes');
}

let _pendAveriasCache = [];
let _pendTareasCache  = [];

function showPendingAverias() {
  const content = _crearPopup('Partes de Avería Pendientes');
  _pendAveriasCache = ordenarPorPropiedad(
    _filtrarPorRol((db.workOrdersAverias || []).filter(o => o && (!o.estado || o.estado === 'pendiente' || o.estado === 'en_curso'))),
    'equipo'
  );
  if (!_pendAveriasCache.length) { content.innerHTML = '<p>No hay partes de avería pendientes</p>'; return; }

  const asignados = [...new Set(_pendAveriasCache.flatMap(o => _getAsignadosNombres(o)))].filter(Boolean);
  content.innerHTML = `
    <div class="pending-filter-bar">
      <select id="pendFiltroEstadoAv" onchange="_aplicarFiltroPendientesAverias()">
        <option value="">Todos los estados</option>
        <option value="pendiente">Pendiente</option>
        <option value="en_curso">En curso</option>
      </select>
      <select id="pendFiltroAsigAv" onchange="_aplicarFiltroPendientesAverias()">
        <option value="">Todos los asignados</option>
        ${asignados.map(n => `<option value="${n}">${n}</option>`).join('')}
      </select>
      <select id="pendFiltroOrdenAv" onchange="_aplicarFiltroPendientesAverias()">
        <option value="prioridad">Ordenar: Prioridad</option>
        <option value="equipo">Ordenar: Equipo</option>
        <option value="fechaProgramada">Ordenar: Fecha programada</option>
      </select>
    </div>
    <div id="pendListAv"></div>
  `;
  _aplicarFiltroPendientesAverias();
}

function _aplicarFiltroPendientesAverias() {
  const estado = document.getElementById('pendFiltroEstadoAv')?.value || '';
  const asig   = document.getElementById('pendFiltroAsigAv')?.value || '';
  const orden  = document.getElementById('pendFiltroOrdenAv')?.value || 'prioridad';
  const cont   = document.getElementById('pendListAv');
  if (!cont) return;

  let lista = _pendAveriasCache.filter(o => {
    if (estado && (o.estado || 'pendiente') !== estado) return false;
    if (asig && !_getAsignadosNombres(o).includes(asig)) return false;
    return true;
  });
  lista = ordenarPendientes(lista, orden);

  cont.innerHTML = '';
  if (!lista.length) { cont.innerHTML = '<p>No hay partes que coincidan con el filtro</p>'; return; }
  lista.forEach(order => cont.appendChild(_crearItemPendienteAveria(order)));
}

function _crearItemPendienteAveria(order) {
  const photoHtml = _fotoHtml(order);
  const div = document.createElement('div');
  div.className = 'pending-record overdue';
  div.dataset.id = order.id;
  const esAdmin = localStorage.getItem('usuarioRol') === 'admin';
  div.innerHTML = `
    <h4>${_h(order.equipo) || ''} ${prioridadBadgeHtml(order.prioridad)}</h4>
    <p><strong>Programado:</strong> ${order.fechaProgramada || order.fecha || ''} &nbsp;|&nbsp; <strong>Creado:</strong> ${order.fechaCreacion ? order.fechaCreacion.split('T')[0] : ''}</p>
    <p><strong>Descripción:</strong> ${_h(order.descripcion) || ''}</p>
    <p><strong>Estado:</strong> ${order.estado || ''}</p>
    <p><strong>Asignado a:</strong> ${_h(_getAsignadosNombres(order).join(', ')) || order.asignadoAExterno || '<span class="opacity-muted">Sin asignar</span>'}</p>
    ${photoHtml}
    <button class="button" onclick="editWorkOrder(${order.id})">Editar</button>
    <button class="button" onclick="completeWorkOrder(${order.id}, this)">Marcar como completado</button>
    <div class="work-order-edit-form" id="edit-form-${order.id}">
      <div class="form-group"><label>Equipo:</label><input type="text" id="edit-equipo-${order.id}" value="${_h(order.equipo) || ''}" ${esAdmin ? '' : 'readonly class="opacity-muted"'}></div>
      <div class="form-group"><label>Fecha programada:</label><input type="date" id="edit-fecha-${order.id}" value="${order.fechaProgramada || order.fecha || ''}" ${localStorage.getItem('usuarioRol') === 'admin' ? '' : 'disabled class="opacity-muted"'}></div>
            <div class="form-group"><label>Prioridad:</label>${prioridadSelectHtml(order.id, order.prioridad)}</div>
      <div class="form-group"><label>Descripción:</label><textarea id="edit-description-${order.id}">${_h(order.descripcion) || ''}</textarea></div>
      <div class="form-group"><label>Operario:</label><input type="text" id="edit-operator-${order.id}" value="${_h(order.operario) || ''}" ${esAdmin ? '' : 'readonly class="opacity-muted"'}></div>
      ${esAdmin ? `
      <div class="form-group"><label>Asignado a (usuario(s) sistema):</label><div id="edit-asignado-${order.id}" style="max-height:150px;overflow-y:auto;border:1px solid var(--border);border-radius:4px;padding:6px"></div></div>
      <div class="form-group"><label>Asignado a (externo / empresa):</label><input type="text" id="edit-asignado-ext-${order.id}" value="${_h(order.asignadoAExterno) || ''}" placeholder="Ej: Tecnicwater"></div>
      ` : ''}
      <div class="form-group">
        <label>Consumo de Recambios:</label>
        <select id="spare-part-${order.id}"><option value="">Seleccionar recambio</option>${getSparePartsOptions(order.equipo)}</select>
        <input type="number" id="spare-part-quantity-${order.id}" placeholder="Cantidad" min="1">
        <button class="button" onclick="addSparePart(${order.id})">Añadir Recambio</button>
      </div>
      <div id="spare-parts-list-${order.id}" class="spare-parts-list">${renderUsedSpareParts(order.spareParts || [])}</div>
      <div class="edit-delete-buttons">
        <button class="button" onclick="saveWorkOrderChanges(${order.id})">Guardar Cambios</button>
        <button class="button" onclick="cancelWorkOrderEdit(${order.id})">Cancelar</button>
        ${esAdmin ? `<button class="button back-button" onclick="eliminarParte(${order.id})">🗑 Eliminar</button>` : ''}
      </div>
    </div>
  `;
  return div;
}

function showPendingTareas() {
  const content = _crearPopup('Tareas Operativas Pendientes');
  _pendTareasCache = ordenarPorPropiedad(
    _filtrarPorRol((db.workOrdersTareas || []).filter(o => o && (!o.estado || o.estado === 'pendiente' || o.estado === 'en_curso'))),
    'equipo'
  );
  if (!_pendTareasCache.length) { content.innerHTML = '<p>No hay tareas operativas pendientes</p>'; return; }

  const asignados = [...new Set(_pendTareasCache.flatMap(o => _getAsignadosNombres(o)))].filter(Boolean);
  content.innerHTML = `
    <div class="pending-filter-bar">
      <select id="pendFiltroEstadoTa" onchange="_aplicarFiltroPendientesTareas()">
        <option value="">Todos los estados</option>
        <option value="pendiente">Pendiente</option>
        <option value="en_curso">En curso</option>
      </select>
      <select id="pendFiltroAsigTa" onchange="_aplicarFiltroPendientesTareas()">
        <option value="">Todos los asignados</option>
        ${asignados.map(n => `<option value="${n}">${n}</option>`).join('')}
      </select>
      <select id="pendFiltroOrdenTa" onchange="_aplicarFiltroPendientesTareas()">
        <option value="prioridad">Ordenar: Prioridad</option>
        <option value="equipo">Ordenar: Equipo</option>
        <option value="fechaProgramada">Ordenar: Fecha programada</option>
      </select>
    </div>
    <div id="pendListTa"></div>
  `;
  _aplicarFiltroPendientesTareas();
}

function _aplicarFiltroPendientesTareas() {
  const estado = document.getElementById('pendFiltroEstadoTa')?.value || '';
  const asig   = document.getElementById('pendFiltroAsigTa')?.value || '';
  const orden  = document.getElementById('pendFiltroOrdenTa')?.value || 'prioridad';
  const cont   = document.getElementById('pendListTa');
  if (!cont) return;

  let lista = _pendTareasCache.filter(o => {
    if (estado && (o.estado || 'pendiente') !== estado) return false;
    if (asig && !_getAsignadosNombres(o).includes(asig)) return false;
    return true;
  });
  lista = ordenarPendientes(lista, orden);

  cont.innerHTML = '';
  if (!lista.length) { cont.innerHTML = '<p>No hay tareas que coincidan con el filtro</p>'; return; }
  lista.forEach(order => cont.appendChild(_crearItemPendienteTarea(order)));
}

function _crearItemPendienteTarea(order) {
  const photoHtml = _fotoHtml(order);
  const div = document.createElement('div');
  div.className = 'pending-record overdue';
  div.dataset.id = order.id;
  const esAdmin = localStorage.getItem('usuarioRol') === 'admin';
  div.innerHTML = `
    <h4>${_h(order.equipo) || ''} ${prioridadBadgeHtml(order.prioridad)}</h4>
    <p><strong>Programado:</strong> ${order.fechaProgramada || order.fecha || ''} &nbsp;|&nbsp; <strong>Creado:</strong> ${order.fechaCreacion ? order.fechaCreacion.split('T')[0] : ''}</p>
    <p><strong>Descripción:</strong> ${_h(order.descripcion) || ''}</p>
    <p><strong>Estado:</strong> ${order.estado || ''}</p>
    <p><strong>Asignado a:</strong> ${_h(_getAsignadosNombres(order).join(', ')) || order.asignadoAExterno || '<span class="opacity-muted">Sin asignar</span>'}</p>
    ${photoHtml}
    <button class="button" onclick="editWorkOrder(${order.id})">Editar</button>
    <button class="button" onclick="completeWorkOrder(${order.id}, this)">Marcar como completado</button>
    <div class="work-order-edit-form" id="edit-form-${order.id}">
      <div class="form-group"><label>Equipo:</label><input type="text" id="edit-equipo-${order.id}" value="${_h(order.equipo) || ''}" ${esAdmin ? '' : 'readonly class="opacity-muted"'}></div>
      <div class="form-group"><label>Fecha programada:</label><input type="date" id="edit-fecha-${order.id}" value="${order.fechaProgramada || order.fecha || ''}" ${localStorage.getItem('usuarioRol') === 'admin' ? '' : 'disabled class="opacity-muted"'}></div>
            <div class="form-group"><label>Prioridad:</label>${prioridadSelectHtml(order.id, order.prioridad)}</div>
      <div class="form-group"><label>Descripción:</label><textarea id="edit-description-${order.id}">${_h(order.descripcion) || ''}</textarea></div>
      <div class="form-group"><label>Operario:</label><input type="text" id="edit-operator-${order.id}" value="${_h(order.operario) || ''}" ${esAdmin ? '' : 'readonly class="opacity-muted"'}></div>
      ${esAdmin ? `
      <div class="form-group"><label>Asignado a (usuario(s) sistema):</label><div id="edit-asignado-${order.id}" style="max-height:150px;overflow-y:auto;border:1px solid var(--border);border-radius:4px;padding:6px"></div></div>
      <div class="form-group"><label>Asignado a (externo / empresa):</label><input type="text" id="edit-asignado-ext-${order.id}" value="${_h(order.asignadoAExterno) || ''}" placeholder="Ej: Tecnicwater"></div>
      ` : ''}
      <div class="form-group"><label>Material empleado / Aclaraciones:</label><textarea id="edit-material-${order.id}" rows="3" placeholder="Material empleado o aclaraciones...">${_h(order.material) || ''}</textarea></div>
      <div class="edit-delete-buttons">
        <button class="button" onclick="saveWorkOrderChanges(${order.id})">Guardar Cambios</button>
        <button class="button" onclick="cancelWorkOrderEdit(${order.id})">Cancelar</button>
        ${esAdmin ? `<button class="button back-button" onclick="eliminarParte(${order.id})">🗑 Eliminar</button>` : ''}
      </div>
    </div>
  `;
  return div;
}

function updateStockIcon() {
  const stockIcon = document.getElementById('stockIcon');
  if (!stockIcon) return;

  const saved = localStorage.getItem(LS_KEY_EQUIPOS);
  if (!saved) { stockIcon.classList.add('hidden'); return; }

  try {
    const edb = JSON.parse(saved);
    if (!edb || !edb.equiposGuardados) { stockIcon.classList.add('hidden'); return; }
    const hayAgotados = edb.equiposGuardados.some(equipoTieneStockAgotado);
    stockIcon.classList.toggle('hidden', !hayAgotados);
  } catch (error) {
    console.error('Error checking stock:', error);
    stockIcon.classList.remove('hidden');
  }
}


/* =============================================================================
   8. UI — PANTALLAS
============================================================================= */

async function showScreen(screenId) {
  document.querySelectorAll('.screen').forEach(s => { s.style.display = 'none'; });

  const screenElement = document.getElementById(screenId);
  if (!screenElement) { console.error(`Screen ${screenId} not found`); return; }
  screenElement.style.display = screenId === 'mainScreen' ? 'flex' : 'block';

  if (screenId === 'adminUsuariosScreen') {
    cargarUsuariosAdmin();
  }
  if (screenId === 'adminPeriodicidadScreen') {
    _gruposMantAbiertos.prev = false; _gruposMantAbiertos.tar = false;
    updateAdminLists();
  }
  if (screenId === 'almacenScreen' && window.almacenAlEntrar) window.almacenAlEntrar();
  if (screenId === 'adminInstalacionesScreen') {
    cargarInstalacionesAdmin();
  }
  if (screenId === 'adminNotificacionesScreen') {
    cargarDestinatariosNotifAdmin(); cargarNotificacionesAdmin();
  }
  if (screenId === 'adminHistorialScreen') {
    cargarSelectHistorialUsuarios();
  }
  if (screenId === 'workOrderScreen') {
    showWorkOrderScreen();
    const list = document.getElementById('workOrdersList');
    if (list) list.style.display = 'none';
  }
  if (screenId === 'equiposScreen')   actualizarListaEquipos(true);
  if (screenId === 'cuadranteScreen') cuadranteAbrir();
  if (screenId !== 'mainScreen' && screenId !== 'menuScreen') updateSelectors();
  if (screenId === 'menuScreen')      { checkPendingWorkOrders(); _mostrarUsuarioEnMenu(); checkPastDueMaintenances(); updateNotificationIcons(); _reintentarColaSilencioso(); if (typeof _cqAvisoMenu === 'function') _cqAvisoMenu(); }
  if (screenId === 'mainScreen')      { 
    const cerrarBtn = document.getElementById('cerrarSesionBtn');
    const adminBtn = document.getElementById('adminBtn');
    const esAdmin = localStorage.getItem('usuarioRol') === 'admin';
    if (cerrarBtn) cerrarBtn.style.display = localStorage.getItem('instalacionActiva') ? '' : 'none';
    if (adminBtn) adminBtn.style.display = esAdmin ? '' : 'none';
  }

  setupAutocomplete();
}

window.showScreen = showScreen;

async function authenticateAdmin() {
  if (await verificarPin()) {
    showScreen('adminScreen');
  } else {
    alert('Código incorrecto. Acceso denegado.');
    showScreen('menuScreen');
  }
}

// Pide PIN y navega a la pantalla indicada si es correcto
async function _autenticarYMostrar(screenId, permiso) {
  if (permiso ? await verificarAcceso(permiso) : await verificarPin()) {
    showScreen(screenId);
  } else {
    alert('Código incorrecto. Acceso denegado.');
    showScreen('menuScreen');
  }
}

function updateAdminLists() {
  const lista = document.getElementById('listaMantenimientosPeriodicos');
  if (lista && lista.style.display !== 'none') actualizarListaMantenimientos();
}


/* =============================================================================
   9. UI — LISTAS (renderizado de elementos dinámicos)
============================================================================= */

// Lista de recambios en modo lectura
function generarListaRecambios(recambios) {
  return (recambios || []).map(r => `
    <div class="spare-part-item"><span>${_h(r.nombre)}: ${_h(r.cantidad)} unidades${r.ubicacion ? ' · 📍 ' + _h(r.ubicacion) : ''}</span></div>
  `).join('');
}

// Lista de recambios en modo edición
function generarFormularioRecambios(recambios, equipoIndex) {
  return (recambios || []).map((r, i) => `
    <div class="spare-part-item">
      <input type="text"   id="recambio-nombre-${equipoIndex}-${i}"   value="${_h(r.nombre)}">
      <input type="number" id="recambio-cantidad-${equipoIndex}-${i}" value="${_h(r.cantidad)}" min="0">
    </div>
  `).join('');
}

// Opciones de recambios de un equipo para un <select>
function getSparePartsOptions(equipoName) {
  if (!window.equiposDb || !window.equiposDb.equiposGuardados) return '';
  const equipo = window.equiposDb.equiposGuardados.find(e => e && e.equipo === equipoName);
  if (!equipo || !equipo.recambios) return '';
  return equipo.recambios.map(r => `<option value="${_h(r.nombre)}">${_h(r.nombre)}</option>`).join('');
}

// Recambios ya usados en un parte de trabajo
function renderUsedSpareParts(spareParts) {
  if (!spareParts || !spareParts.length) return '';
  return spareParts.map(p => `<div class="spare-part-item">${_h(p.nombre)}: ${_h(p.cantidad)} unidades</div>`).join('');
}

let _filtroMantenimientosTexto = '';

// Estado abierto/cerrado de los dos grupos de Periodicidad (siempre cerrados al entrar en la pantalla)
const _gruposMantAbiertos = { prev: false, tar: false };
function _toggleGrupoMant(clave, seccion) {
  seccion.classList.toggle('eq-collapsed');
  _gruposMantAbiertos[clave] = !seccion.classList.contains('eq-collapsed');
}

// Periodicidad: se pintan 25 por sección y el resto bajo «Ver más»
const _limiteMant = { prev: 25, tar: 25 };
function _verMasMant(clave, arr, body, crear) {
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'button'; btn.style.cssText = 'width:100%;margin-top:8px';
  const pintarBtn = () => { btn.textContent = 'Ver más (' + (arr.length - _limiteMant[clave]) + ' restantes)'; };
  pintarBtn();
  btn.onclick = () => {
    const desde = _limiteMant[clave]; _limiteMant[clave] += 25;
    arr.slice(desde, _limiteMant[clave]).forEach(m => crear(m, body));
    if (_limiteMant[clave] >= arr.length) btn.remove(); else { pintarBtn(); body.appendChild(btn); }
  };
  body.appendChild(btn);
}

async function actualizarListaMantenimientos() {
  const listaDiv = document.getElementById('listaMantenimientosPeriodicos');
  if (!listaDiv) return;
  listaDiv.innerHTML = '';

  if (!db.mantenimientosPeriodicos || !Array.isArray(db.mantenimientosPeriodicos)) {
    console.warn('No hay mantenimientos periódicos definidos');
    return;
  }

  // ── Buscador (por equipo o acción) ───────────────────────────────────────
  const buscadorDiv = document.createElement('div');
  buscadorDiv.className = 'form-group';
  buscadorDiv.style.marginBottom = '10px';
  buscadorDiv.innerHTML = `<input type="text" id="filtroMantenimientos" placeholder="🔍 Buscar por equipo o acción..." style="width:100%">`;
  listaDiv.appendChild(buscadorDiv);
  const inputFiltro = buscadorDiv.querySelector('#filtroMantenimientos');
  inputFiltro.value = _filtroMantenimientosTexto;
  inputFiltro.addEventListener('input', (e) => {
    _filtroMantenimientosTexto = e.target.value; _limiteMant.prev = _limiteMant.tar = 25;
    const cursorPos = e.target.selectionStart;
    actualizarListaMantenimientos();
    const nuevoInput = document.getElementById('filtroMantenimientos');
    if (nuevoInput) { nuevoInput.focus(); nuevoInput.setSelectionRange(cursorPos, cursorPos); }
  });

  const filtroTexto  = _filtroMantenimientosTexto.trim().toLowerCase();
  const cumpleFiltro = m => !filtroTexto
    || (m.equipo || '').toLowerCase().includes(filtroTexto)
    || (m.accion || '').toLowerCase().includes(filtroTexto);

  const validos     = db.mantenimientosPeriodicos.filter(m => m && m.accion && cumpleFiltro(m));
  const preventivos = validos.filter(m => m.tipo === 'preventivo' || (m.tipo !== 'trabajo' && m.equipo && m.equipo.trim() !== ''));
  const tareas      = validos.filter(m => m.tipo === 'trabajo');
  actualizarContadorMantenimientos(validos.length);

  // Orden común: vencidos primero, luego alfabético
  function _ordenVencidosPrimero(a, b, claveA, claveB) {
    const va = esMantenimientoVencido(a) ? 0 : 1;
    const vb = esMantenimientoVencido(b) ? 0 : 1;
    if (va !== vb) return va - vb;
    return (claveA || '').localeCompare(claveB || '');
  }

  // Helper que crea una tarjeta de mantenimiento idéntica para ambos tipos
  function crearCardMantenimiento(m, body) {
    const nextDate = calcularProximaFecha(m);
    const vencido  = esMantenimientoVencido(m);
    const titulo   = m.tipo === 'trabajo' ? (m.equipo || m.accion) : (m.equipo || '—');
    const div = document.createElement('div');
    div.className = 'pending-record' + (vencido ? ' overdue' : '');
    div.dataset.id = m.id;
    // Una sola tarjeta abierta a la vez; al abrir, se coloca justo bajo la cabecera fija
    div.addEventListener('click', e => {
      if (!e.target.closest('.equipo-record-header')) return;
      const det = div.querySelector('.eq-detail');
      if (!det || det.classList.contains('eq-detail-open')) return;
      body.querySelectorAll('.eq-detail-open').forEach(x => x.classList.remove('eq-detail-open'));
      setTimeout(() => div.scrollIntoView({ block: 'start', behavior: 'smooth' }), 0);
    }, true);
    div.innerHTML = `
      <div class="equipo-record-header" onclick="this.nextElementSibling.classList.toggle('eq-detail-open')">
        <strong>${_h(titulo)}</strong>
        <span class="eq-model-tag">c/${m.periodicidad}d</span>
        <span class="eq-model-tag" style="color:${vencido ? 'var(--red)' : 'var(--green)'}">
          ${vencido ? '⚠ vencido' : '✓ ' + nextDate.toLocaleDateString()}
        </span>
        <span class="eq-chevron">›</span>
      </div>
      <div class="eq-detail">
        <p><strong>Acción:</strong> ${_h(m.accion)}</p>
        <p><strong>ID:</strong> ${m.id}</p>
        <p><strong>Operario:</strong> ${_h(m.operario) || '—'}</p>
        <p><strong>Periodicidad:</strong> ${m.periodicidad} días</p>
        <p><strong>Última ejecución:</strong> ${m.fechaUltimaEjecucion || m.fecha || '—'}</p>
        <p><strong>Asignado a:</strong> ${_h(_getAsignadosNombres(m).join(', ')) || '<span class="opacity-muted">Sin asignar</span>'}</p>
        <p><strong>Próxima fecha:</strong> ${nextDate.toLocaleDateString()}</p>
        <p><strong>Ejecuciones registradas:</strong> ${(m.historial || []).length}</p>
        <div class="edit-delete-buttons">
          <button class="button" onclick="editarMantenimiento('${m.id}')">Editar</button>
          <button class="button" onclick="eliminarMantenimiento('${m.id}')">Eliminar</button>
        </div>
        <div id="edit-${m.id}" class="edit-form" style="display:none;">
          <div class="form-group"><label>Última ejecución</label><input type="date" id="newDate-${m.id}" value="${m.fechaUltimaEjecucion || m.fecha || ''}"></div>
          <div class="form-group"><label>Operario</label><input type="text" id="newOperator-${m.id}" value="${_h(m.operario) || ''}"></div>
          <div class="form-group"><label>Equipo</label><input type="text" id="newEquipment-${m.id}" value="${_h(m.equipo) || ''}"></div>
          <div class="form-group"><label>Acción</label><input type="text" id="newAction-${m.id}" value="${_h(m.accion) || ''}"></div>
          <div class="form-group"><label>Periodicidad (días)</label><input type="number" id="newPeriod-${m.id}" value="${m.periodicidad || ''}"></div>
          <div class="form-group admin-only" id="bloque-asignado-${m.id}" style="display:none">
            <label>Asignado a (usuario sistema)</label>
            <div id="newAsignado-${m.id}" style="max-height:150px;overflow-y:auto;border:1px solid var(--border);border-radius:4px;padding:6px"></div>
          </div>
          <div class="form-group admin-only" id="bloque-asignado-ext-${m.id}" style="display:none">
            <label>Asignado a (externo / empresa)</label>
            <input type="text" id="newAsignadoExt-${m.id}" value="${_h(m.asignadoAExterno) || ''}" placeholder="Ej: Tecnicwater">
          </div>
          <button class="button" onclick="guardarEdicionMantenimiento('${m.id}')">Guardar cambios</button>
        </div>
      </div>
    `;
    body.appendChild(div);
    if (localStorage.getItem('usuarioRol') === 'admin') {
      const ba = div.querySelector(`[id="bloque-asignado-${m.id}"]`);
      const be = div.querySelector(`[id="bloque-asignado-ext-${m.id}"]`);
      if (ba) ba.style.display = 'block';
      if (be) be.style.display = 'block';
    }
  }

  // ── BLOQUE 1: Preventivos de Equipos ─────────────────────────────────────
  const vencPrev = preventivos.filter(esMantenimientoVencido).length;
  const secPrev = document.createElement('div');
  secPrev.className = 'eq-familia' + ((filtroTexto || _gruposMantAbiertos.prev) ? '' : ' eq-collapsed');
  secPrev.style.borderColor = 'var(--blue)';
  secPrev.innerHTML = `
    <div class="eq-familia-header" onclick="this.parentElement.classList.toggle('eq-collapsed')"
         style="background:var(--blue-dim)">
      <span class="eq-familia-icon">▾</span>
      <span>⚙️ Preventivos de Equipos</span>
      <span class="eq-familia-count">${preventivos.length}${vencPrev ? ' · <span style="color:var(--red)">' + vencPrev + ' vencido(s)</span>' : ''}</span>
    </div>
    <div class="eq-familia-body"></div>
  `;
  listaDiv.appendChild(secPrev);
  secPrev.querySelector('.eq-familia-header').onclick = () => _toggleGrupoMant('prev', secPrev);
  const bodyPrev = secPrev.querySelector('.eq-familia-body');

  preventivos
    .slice()
    .sort((a, b) => _ordenVencidosPrimero(a, b, a.equipo, b.equipo))
    .forEach((m, i, arr) => { if (i < _limiteMant.prev) crearCardMantenimiento(m, bodyPrev); else if (i === _limiteMant.prev) _verMasMant('prev', arr, bodyPrev, crearCardMantenimiento); });

  // ── BLOQUE 2: Trabajos Periódicos ─────────────────────────────────────────
  const vencTar = tareas.filter(esMantenimientoVencido).length;
  const secTar = document.createElement('div');
  secTar.className = 'eq-familia' + ((filtroTexto || _gruposMantAbiertos.tar) ? '' : ' eq-collapsed');
  secTar.style.borderColor = 'var(--green)';
  secTar.innerHTML = `
    <div class="eq-familia-header" onclick="this.parentElement.classList.toggle('eq-collapsed')"
         style="background:rgba(39,174,96,0.12)">
      <span class="eq-familia-icon">▾</span>
      <span>🛠️ Trabajos Periódicos</span>
      <span class="eq-familia-count">${tareas.length}${vencTar ? ' · <span style="color:var(--red)">' + vencTar + ' vencido(s)</span>' : ''}</span>
    </div>
    <div class="eq-familia-body"></div>
  `;
  listaDiv.appendChild(secTar);
  secTar.querySelector('.eq-familia-header').onclick = () => _toggleGrupoMant('tar', secTar);
  const bodyTar = secTar.querySelector('.eq-familia-body');

  tareas
    .slice()
    .sort((a, b) => _ordenVencidosPrimero(a, b, a.equipo || a.accion, b.equipo || b.accion))
    .forEach((m, i, arr) => { if (i < _limiteMant.tar) crearCardMantenimiento(m, bodyTar); else if (i === _limiteMant.tar) _verMasMant('tar', arr, bodyTar, crearCardMantenimiento); });
}

async function actualizarListaEquipos(reiniciar) {
  const listaDiv = document.getElementById('listaEquiposGuardados');
  if (!listaDiv) return;

  if (!window.equiposDb || !window.equiposDb.equiposGuardados) {
    listaDiv.innerHTML = '<p>No hay equipos guardados</p>';
    return;
  }

  // Estado de navegación local (persiste entre llamadas via closure en el propio DOM)
  // Por defecto se mantiene el nivel actual (familia/zona) y las fichas abiertas; solo se reinicia al entrar en la pantalla
  const abiertos = reiniciar ? [] : [...listaDiv.querySelectorAll('.equipo-record')].map(r => {
    const f = r.querySelector('.edit-form');
    return { idx: r.dataset.equipoIndex, detalle: !!r.querySelector('.eq-detail-open'), edicion: !!f && getComputedStyle(f).display !== 'none' };
  });
  if (reiniciar) _equiposNav = { paso: 'familia', familia: null, zona: null };
  _renderEquiposNav(listaDiv);
  abiertos.forEach(a => {
    const r = listaDiv.querySelector(`.equipo-record[data-equipo-index="${a.idx}"]`); if (!r) return;
    if (a.detalle) { const d = r.querySelector('.eq-detail'); if (d) d.classList.add('eq-detail-open'); }
    if (a.edicion) { const f = r.querySelector('.edit-form'); if (f) f.style.display = 'block'; }
  });
}

// Objeto de estado de navegación para la pantalla Equipos
let _equiposNav = { paso: 'familia', familia: null, zona: null };
let _origenAltaMantenimiento = null;

// Render central de la navegación jerárquica Equipos
function _renderEquiposNav(listaDiv) {
  if (!listaDiv) { listaDiv = document.getElementById('listaEquiposGuardados'); }
  if (!listaDiv) return;
  listaDiv.innerHTML = '';

  const equipos = window.equiposDb.equiposGuardados || [];

  if (_equiposNav.paso === 'familia') {
    // ── PASO 1: listar familias ───────────────────────────────
    const familias = new Map();
    equipos.forEach(eq => {
      if (!eq) return;
      const fam = eq.familia || '(Sin familia)';
      familias.set(fam, (familias.get(fam) || 0) + 1);
    });
    [...familias.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true, sensitivity: 'base' }))
      .forEach(([fam, count]) => {
        const btn = document.createElement('div');
        btn.className = 'eq-familia';
        btn.innerHTML = `
          <div class="eq-familia-header" onclick="window._equiposNavIr('zona',${_h(JSON.stringify(fam))})">
            <span class="eq-familia-icon">📂</span>
            <span>${_h(fam)}</span>
            <span class="eq-familia-count">${count} equipo(s)</span>
            <span class="eq-chevron">›</span>
          </div>`;
        listaDiv.appendChild(btn);
      });

  } else if (_equiposNav.paso === 'zona') {
    // ── PASO 2: listar zonas de la familia seleccionada ───────
    const fam = _equiposNav.familia;
    const zonas = new Map();
    equipos.filter(eq => eq && (eq.familia || '(Sin familia)') === fam).forEach(eq => {
      const z = eq.zona || '(Sin zona)';
      zonas.set(z, (zonas.get(z) || 0) + 1);
    });

    // Botón atrás
    const back = document.createElement('div');
    back.className = 'eq-nav-back';
    back.innerHTML = `<button class="button back-button" onclick="window._equiposNavIr('familia')">‹ Familias</button>
      <span class="eq-nav-breadcrumb">${_h(fam)}</span>`;
    listaDiv.appendChild(back);

    [...zonas.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true, sensitivity: 'base' }))
      .forEach(([zona, count]) => {
        const btn = document.createElement('div');
        btn.className = 'eq-familia';
        btn.innerHTML = `
          <div class="eq-familia-header" onclick="window._equiposNavIr('equipo',${_h(JSON.stringify(fam))},${_h(JSON.stringify(zona))})">
            <span class="eq-familia-icon">📍</span>
            <span>${_h(zona)}</span>
            <span class="eq-familia-count">${count} equipo(s)</span>
            <span class="eq-chevron">›</span>
          </div>`;
        listaDiv.appendChild(btn);
      });

  } else if (_equiposNav.paso === 'equipo') {
    // ── PASO 3: listar equipos de familia+zona ────────────────
    const fam  = _equiposNav.familia;
    const zona = _equiposNav.zona;
    const filtrados = equipos
      .map((eq, i) => eq ? { ...eq, originalIndex: i } : null)
      .filter(eq => eq && (eq.familia || '(Sin familia)') === fam && (eq.zona || '(Sin zona)') === zona)
      .sort((a, b) => (a.equipo || '').localeCompare(b.equipo || '', undefined, { numeric: true, sensitivity: 'base' }));

    // Botón atrás
    const back = document.createElement('div');
    back.className = 'eq-nav-back';
    back.innerHTML = `<button class="button back-button" onclick="window._equiposNavIr('zona',${_h(JSON.stringify(fam))})">‹ Zonas</button>
      <span class="eq-nav-breadcrumb">${_h(fam)} › ${_h(zona)}</span>`;
    listaDiv.appendChild(back);

    filtrados.forEach(equipo => {
      const idx = equipo.originalIndex;
      const recambiosBase = equipo.recambios || [{ nombre: equipo.recambio, cantidad: equipo.cantidad }];
      const div = document.createElement('div');
      div.className = 'equipo-record';
      div.dataset.equipoIndex = idx;
      div.innerHTML = `
        <div class="equipo-record-header" onclick="this.nextElementSibling.classList.toggle('eq-detail-open')">
          <strong>${_h(equipo.equipo) || ''}</strong>
          <span class="eq-model-tag">${_h(equipo.modelo) || ''}</span><span class="eq-doc-n" data-eq="${_h(equipo.equipo || '')}"></span>
          <span class="eq-chevron">›</span>
        </div>
        <div class="eq-detail">
          ${equipo.notas ? `<p class="eq-notas" style="white-space:pre-wrap"><strong>Notas:</strong> ${_h(equipo.notas)}</p>` : ''}
          <p><strong>Recambios:</strong></p>
          <div class="spare-parts-list">${generarListaRecambios(recambiosBase)}</div>
          <div class="eq-mantenimientos-periodicos" id="mant-ficha-${idx}">
            <p><strong>Mantenimientos periódicos:</strong></p>
            <div class="mant-ficha-lista">${_renderMantsFicha(equipo.equipo || '')}</div>
            <button class="button" style="margin-top:6px;width:100%" onclick="_abrirPreventivoConEquipo(${_h(JSON.stringify(equipo.equipo || ''))})">+ Añadir mantenimiento</button>
          </div>
          ${_auditoriaEquipo(equipo.equipo || '')}
          <div class="edit-delete-buttons">
            <button class="button" onclick="editarEquipo(${idx})">Editar</button>
            <button class="button" onclick="eliminarEquipo(${idx})">Eliminar</button>
            <button class="button" onclick="exportarHistorialEquipo(${_h(JSON.stringify(equipo.equipo || ''))})">📋 Exportar historial</button>
          </div>
          <div class="edit-form" id="edit-equipo-${idx}">
            <div class="form-group"><label>Familia</label><input type="text" id="familia-${idx}" value="${_h(equipo.familia) || ''}"></div>
            <div class="form-group"><label>Zona</label><input type="text" id="zona-${idx}" value="${_h(equipo.zona) || ''}"></div>
            <div class="form-group"><label>Equipo</label><input type="text" id="equipo-${idx}" value="${_h(equipo.equipo) || ''}"></div>
            <div class="form-group"><label>Modelo</label><input type="text" id="modelo-${idx}" value="${_h(equipo.modelo) || ''}"></div>
            <div class="form-group"><label>Notas</label><textarea id="notas-${idx}" rows="3" maxlength="2000" placeholder="Observaciones, particularidades del equipo…" style="width:100%">${_h(equipo.notas || '')}</textarea></div>
            <div class="form-group">
              <label>Recambios Actuales:</label>
              <div id="recambios-list-${idx}">${generarFormularioRecambios(recambiosBase, idx)}</div>
            </div>
            <div class="add-spare-part-form">
              <h4>Añadir Nuevo Recambio</h4>
              <div class="form-group"><label>Nombre del Recambio</label><input type="text" id="nuevo-recambio-nombre-${idx}"></div>
              <div class="form-group"><label>Cantidad</label><input type="number" id="nuevo-recambio-cantidad-${idx}" min="0"></div>
              <button class="button" onclick="agregarNuevoRecambio(${idx})">Añadir Recambio</button>
            </div>
            <button class="button" onclick="guardarEdicionEquipo(${idx})">Guardar Cambios</button>
          </div>
        </div>
      `;
      listaDiv.appendChild(div); _docsContador(div);
    });
  }
}

// Últimas actuaciones de la ficha con filtro (Todo / Mantenimiento / Averías y otros), sin volver a dibujar la ficha.
// El filtro solo aparece si el equipo tiene actuaciones de los dos grupos.
function _histFichaHtml(historial, htmlTodo) {
  const fila = h => `<p class="txt-secondary-sm" style="margin:2px 0 2px 14px">• ${_h(h.fecha || '')} — ${_h(String(h.descripcion || '').slice(0, 120))}</p>`;
  const esMant = h => _tipoHistLabel(h.tipo) === 'Mantenimiento';
  const mant = historial.filter(esMant).slice(0, 3), otros = historial.filter(h => !esMant(h)).slice(0, 3);
  if (!mant.length || !otros.length) return htmlTodo;
  const boton = (f, txt, activo) => `<button type="button" class="hist-f" style="font-size:0.75rem;padding:2px 9px;margin:0 4px 4px 0;border:1px solid var(--text-secondary,#888);border-radius:10px;background:transparent;color:inherit;cursor:pointer;font-weight:${activo ? 700 : 400}" onclick="_histFicha(this,'${f}')">${txt}</button>`;
  return `<div style="margin:4px 0 2px 14px">${boton('todo', 'Todo', true)}${boton('mant', 'Mantenimiento')}${boton('otros', 'Averías y otros')}</div>` +
    `<div data-hist="todo">${htmlTodo}</div>` +
    `<div data-hist="mant" style="display:none">${mant.map(fila).join('')}</div>` +
    `<div data-hist="otros" style="display:none">${otros.map(fila).join('')}</div>`;
}
window._histFicha = function (btn, f) {
  const caja = btn.closest('.eq-auditoria'); if (!caja) return;
  caja.querySelectorAll('[data-hist]').forEach(e => { e.style.display = e.dataset.hist === f ? '' : 'none'; });
  caja.querySelectorAll('.hist-f').forEach(b => { b.style.fontWeight = b === btn ? '700' : '400'; });
};

function _auditoriaEquipo(nombreEquipo) {
  const nombre = (nombreEquipo || '').trim().toLowerCase();
  const ahora  = new Date();
  const hace1y = new Date(ahora.getTime() - 365 * 24 * 60 * 60 * 1000);

  const mants     = (db.mantenimientosPeriodicos || []).filter(m => m && (m.equipo || '').trim().toLowerCase() === nombre);
  const vencidos  = mants.filter(m => esMantenimientoVencido(m)).length;
  const total     = mants.length;

  const correctivos = (db.workOrdersAverias || []).filter(w =>
    w && (w.equipo || '').trim().toLowerCase() === nombre &&
    w.fecha && new Date(w.fecha) >= hace1y
  ).length;

  const duplicados = mants.filter((m, i) =>
    mants.findIndex(n => n.accion === m.accion && n.periodicidad === m.periodicidad) !== i
  ).length;

  const historial  = _historialExportable(nombreEquipo).sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
  const ultimaInt  = historial.length ? (historial[0].fecha || '—') : '—';
  const ultimas    = historial.slice(0, 3).map(h =>
    `<p class="txt-secondary-sm" style="margin:2px 0 2px 14px">• ${_h(h.fecha || '')} — ${_h(String(h.descripcion || '').slice(0, 120))}</p>`
  ).join('');

  const grupo = _gruposEquipo(nombreEquipo);
  const faltan = grupo.length > 1 ? _planesFaltantes(nombreEquipo).length : 0;
  const lineaGrupo = grupo.length < 2 ? '' :
    `<p class="txt-secondary-sm">🔗 Plan compartido con: <strong>${_h(grupo.filter(n => n !== nombreEquipo).join(', '))}</strong>` +
    (faltan ? ` · <span style="color:#f0a500">${faltan} sin igualar</span> <button type="button" class="button" onclick="sincronizarPlanesGrupo(${_h(JSON.stringify(nombreEquipo))})">Igualar planes</button>` : ' · planes idénticos ✓') + '</p>';

  const semaforo = (vencidos > 4 || correctivos >= 5 || duplicados > 1) ? '🔴' :
                   (vencidos >= 2 || duplicados >= 1 || correctivos >= 2) ? '🟡' : '🟢';
  const color    = semaforo === '🔴' ? 'var(--red)' : semaforo === '🟡' ? '#f0a500' : 'var(--green)';

  return `
    ${_docsSeccionHtml(nombreEquipo)}<div class="eq-auditoria" style="margin:10px 0;padding:10px;border-radius:6px;border:1px solid ${color};background:color-mix(in srgb,${color} 8%,transparent)">
      <p style="font-weight:700;color:${color};margin:0 0 8px">${semaforo} AUDITORÍA DEL EQUIPO</p>
      <p class="txt-secondary-sm">📋 Mantenimientos programados: <strong>${total}</strong></p>
      ${lineaGrupo}
      <p style="font-size:0.83rem;margin:3px 0;color:${vencidos > 0 ? 'var(--red)' : 'inherit'}">⏰ Mantenimientos vencidos: <strong>${vencidos}</strong></p>
      <p style="font-size:0.83rem;margin:3px 0;color:${correctivos >= 5 ? 'var(--red)' : correctivos >= 2 ? '#f0a500' : 'inherit'}">🔧 Correctivos 12 meses: <strong>${correctivos}</strong></p>
      <p style="font-size:0.83rem;margin:3px 0;color:${duplicados > 0 ? '#f0a500' : 'inherit'}">⚠️ Posibles duplicados: <strong>${duplicados}</strong></p>
      <p class="txt-secondary-sm">🕐 Última intervención: <strong>${ultimaInt}</strong></p>
      ${_histFichaHtml(historial, ultimas)}
    </div>`;
}

/* =============================================================================
   DOCUMENTACIÓN DE EQUIPOS
   El manifiesto de Drive (Google Sheets → CSV) se importa a Firebase en
   instalaciones/{inst}/documentos/{equipo}/{zona}. Cada ficha lee solo su nodo
   (≈1 KB) cuando se abre la sección, y no se descarga nada al arrancar la app.
   ============================================================================= */
const _DOC_CACHE = {};
const _docKey = s => _histNorm(s).replace(/[^a-z0-9]+/g, '');   // «BAB 105 B - Bomba» == «BAB105B_Bomba»: se ignoran espacios, guiones y guiones bajos
const _docKeyZona = s => _docKey(String(s || '').replace(/^\s*\d+\s*[-_. ]+\s*/, ''));   // «03_Decantación» == «Decantación»

// Tipo de documento → icono y orden de aparición (manuales primero)
function _docCategoria(tipo, fmt) {
  const t = _histNorm(tipo);
  if (/instruccion de trabajo|procedimiento|protocolo|checklist|rutina|lubric|engrase|mantenimiento/.test(t)) return { i: '🛠', o: 5 };
  if (/esquema|electric|unifilar|cableado|bornas/.test(t)) return { i: '⚡', o: 1 };
  if (/manual|instruccion|usuario/.test(t)) return { i: '📘', o: 0 };
  if (/plano|layout|p&id|pid|dwg/.test(t)) return { i: '📐', o: 2 };
  if (/ficha|datasheet|hoja de datos|caracteristicas/.test(t)) return { i: '📋', o: 3 };
  if (/certific|conformidad|declaracion|homolog/.test(t)) return { i: '🏅', o: 4 };
  if (/foto|imagen|placa/.test(t) || /^(jpe?g|png|gif|webp|heic)$/i.test(fmt || '')) return { i: '🖼', o: 6 };
  return { i: '📄', o: 7 };
}
function _docFmtClase(f) {
  f = String(f || '').toUpperCase();
  if (f === 'PDF') return 'pdf';
  if (/^(XLSX?|XLSM|CSV|ODS)$/.test(f)) return 'xls';
  if (/^(DOCX?|ODT|RTF|TXT)$/.test(f)) return 'doc';
  if (/^(JPE?G|PNG|GIF|WEBP|HEIC|BMP|TIFF?)$/.test(f)) return 'img';
  if (/^(PPTX?|ODP)$/.test(f)) return 'ppt';
  if (/^(DWG|DXF|DWF)$/.test(f)) return 'cad';
  return 'otro';
}
function _docFecha(iso) {                                   // 2026-11-21 → 21/11/2026
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? m[3] + '/' + m[2] + '/' + m[1] : '';
}
function _docFechaISO(s) {                                  // acepta 2026-11-21 …, 21/11/2026 10:15:00 y 11/21/2026
  s = String(s || '').trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
  m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/.exec(s);
  if (!m) return '';
  let d = +m[1], mes = +m[2];
  if (mes > 12 && d <= 12) { const t = d; d = mes; mes = t; }      // hoja en formato mes/día
  if (mes < 1 || mes > 12 || d < 1 || d > 31) return '';
  return m[3] + '-' + String(mes).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}

// ---- Lectura en la ficha ---------------------------------------------------
async function _docsDe(nombre, zonaApp, forzar) {
  const base = `instalaciones/${INST()}/documentos`;
  try {
    if (!_DOC_CACHE._meta || forzar) _DOC_CACHE._meta = (await realDb.ref(base + '/_meta').once('value')).val() || {};
    const meta = _DOC_CACHE._meta;
    if (!meta.act) return { estado: 'sin-importar', docs: [], meta };
    for (const k of _nombresDeEquipo(nombre).map(n => _docKey(n)).filter(Boolean)) {   // nombre actual y anteriores
      if (_DOC_CACHE[k] === undefined || forzar) _DOC_CACHE[k] = (await realDb.ref(base + '/' + k).once('value')).val() || null;
      const nodo = _DOC_CACHE[k]; if (!nodo) continue;
      const zonas = Object.keys(nodo), kz = _docKeyZona(zonaApp);
      if (zonas.length > 1 && !nodo[kz]) return { estado: 'ambiguo', docs: [], meta, zonas: zonas.map(z => nodo[z].z || z) };
      const z = nodo[zonas.length === 1 ? zonas[0] : kz];
      return { estado: 'ok', docs: Array.isArray(z.d) ? z.d : Object.values(z.d || {}), carpeta: z.c || '', meta };
    }
    return { estado: 'no-encontrado', docs: [], meta };
  } catch (e) { console.warn('documentación:', e); return { estado: 'error', docs: [], meta: {} }; }
}
function _docsHtml(r) {
  const act = r.meta && r.meta.act ? _docFecha(String(r.meta.act).slice(0, 10)) : '';
  const pie = act ? '<p class="doc-pie">Biblioteca actualizada el ' + act + '</p>' : '';
  const carp = r.carpeta && /^https:\/\//i.test(r.carpeta) ? r.carpeta : '';
  const botonCarpeta = soloAdmin => carp && (!soloAdmin || localStorage.getItem('usuarioRol') === 'admin')
    ? '<a class="doc-carpeta" href="' + _h(carp) + '" target="_blank" rel="noopener noreferrer">📂 ' + (soloAdmin ? 'Abrir carpeta (añadir documentos)' : 'Abrir carpeta del equipo') + ' ↗</a>' : '';
  if (r.estado === 'error') return '<p class="doc-vacio">No se pudo cargar la documentación.</p><button type="button" class="doc-reintentar" onclick="_docsReintentar(this)">↻ Reintentar</button>';
  if (r.estado === 'sin-importar') return '<p class="doc-vacio">La biblioteca documental todavía no se ha importado en esta instalación.</p>';
  if (r.estado === 'no-encontrado') return '<p class="doc-vacio">Este equipo no figura en la biblioteca documental.</p><p class="doc-nota">Comprueba que su carpeta de Drive tenga el mismo nombre o código que el equipo en la app.</p>' + pie;
  if (r.estado === 'ambiguo') return '<p class="doc-vacio">Hay varias carpetas con este nombre en zonas distintas (' + _h(r.zonas.join(', ')) + ').</p><p class="doc-nota">Cambia el nombre o el código de una de ellas para poder distinguirlas.</p>' + pie;
  const docs = (r.docs || []).filter(d => d && d.t != null);
  if (!docs.length) return '<p class="doc-vacio">Sin documentación cargada todavía.</p>' + botonCarpeta(true) + pie;
  docs.sort((a, b) => _docCategoria(a.t, a.f).o - _docCategoria(b.t, b.f).o || String(a.t).localeCompare(String(b.t), 'es') || String(b.m || '').localeCompare(String(a.m || '')));
  return docs.map(d => {
    const c = _docCategoria(d.t, d.f), fmt = String(d.f || '').toUpperCase(), fecha = _docFecha(d.m), ok = /^https:\/\//i.test(String(d.u || ''));
    const dentro = '<span class="doc-ico" aria-hidden="true">' + c.i + '</span><span class="doc-info"><strong>' + _h(d.t) + '</strong><small>'
      + (fmt ? '<span class="doc-fmt doc-fmt-' + _docFmtClase(fmt) + '">' + _h(fmt) + '</span>' : '') + (fecha ? '<span>Actualizado ' + fecha + '</span>' : '')
      + '</small></span><span class="doc-abrir">' + (ok ? 'Abrir ↗' : 'Sin enlace') + '</span>';
    return ok ? '<a class="doc-item" href="' + _h(d.u) + '" target="_blank" rel="noopener noreferrer" aria-label="Abrir ' + _h(d.t) + (fmt ? ' (' + _h(fmt) + ')' : '') + '">' + dentro + '</a>'
              : '<div class="doc-item doc-sin-enlace">' + dentro + '</div>';
  }).join('') + botonCarpeta(false) + pie;
}
function _docsSeccionHtml(nombre) {
  const eq = ((window.equiposDb && window.equiposDb.equiposGuardados) || []).find(e => e && _histNorm(e.equipo) === _histNorm(nombre));
  return '<div class="doc-sec" data-eq="' + _h(nombre) + '" data-zona="' + _h(eq ? eq.zona : '') + '">'
    + '<button type="button" class="doc-toggle" aria-expanded="false" onclick="_docsToggle(this)">📁 Documentación <span class="doc-n"></span><span class="doc-flecha" aria-hidden="true">▾</span></button>'
    + '<div class="doc-cuerpo" hidden></div></div>';
}
async function _docsCargar(sec, forzar) {
  const cuerpo = sec.querySelector('.doc-cuerpo');
  cuerpo.innerHTML = '<p class="doc-vacio">Cargando…</p>';
  const r = await _docsDe(sec.dataset.eq, sec.dataset.zona, forzar);
  try { cuerpo.innerHTML = _docsHtml(r); cuerpo.dataset.cargado = r.estado === 'error' ? '' : '1'; }
  catch (e) { console.warn('documentación (pintado):', e); cuerpo.innerHTML = _docsHtml({ estado: 'error', docs: [], meta: {} }); cuerpo.dataset.cargado = ''; return; }
  const n = sec.querySelector('.doc-n'); if (n) n.textContent = r.estado === 'ok' && r.docs.length ? '(' + r.docs.length + ')' : '';
}
window._docsToggle = function (btn) {
  const sec = btn.closest('.doc-sec'), cuerpo = sec.querySelector('.doc-cuerpo'), abrir = cuerpo.hidden;
  cuerpo.hidden = !abrir; btn.setAttribute('aria-expanded', abrir ? 'true' : 'false'); sec.classList.toggle('abierta', abrir);
  if (abrir && !cuerpo.dataset.cargado) _docsCargar(sec);
};
window._docsReintentar = function (btn) { _docsCargar(btn.closest('.doc-sec'), true); };

// ---- Importación del manifiesto (solo administrador) --------------------------
function _docsCsv(txt, sep) {
  const out = []; let fila = [], campo = '', q = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (q) { if (c === '"') { if (txt[i + 1] === '"') { campo += '"'; i++; } else q = false; } else campo += c; }
    else if (c === '"') q = true;
    else if (c === sep) { fila.push(campo); campo = ''; }
    else if (c === '\n') { fila.push(campo); out.push(fila); fila = []; campo = ''; }
    else if (c !== '\r') campo += c;
  }
  if (campo !== '' || fila.length) { fila.push(campo); out.push(fila); }
  return out;
}
function _docsLeer(txt) {
  txt = String(txt || '').replace(/^\uFEFF/, '');
  const prim = txt.split('\n', 1)[0] || '';
  const sep = ['\t', ';', ','].map(s => [s, prim.split(s).length - 1]).sort((a, b) => b[1] - a[1])[0][0];
  const tabla = _docsCsv(txt, sep).filter(f => f.some(c => String(c).trim() !== ''));
  if (tabla.length < 2) return { error: 'No encuentro filas de datos. Comprueba que has pegado el manifiesto completo, con su fila de cabecera.' };
  const col = {}; tabla[0].forEach((h, i) => { col[_histNorm(h).replace(/[^a-z]/g, '')] = i; });
  const falta = ['instalacion', 'zona', 'equipo', 'archivo', 'tipo', 'formato', 'enlace', 'fecha'].filter(k => col[k] === undefined);
  if (falta.length) return { error: 'Faltan columnas en la cabecera: ' + falta.join(', ') + '.' };
  const g = (f, k) => String(f[col[k]] == null ? '' : f[col[k]]).trim();
  return { filas: tabla.slice(1).map(f => ({ inst: g(f, 'instalacion'), zona: g(f, 'zona'), equipo: g(f, 'equipo'), archivo: g(f, 'archivo'), tipo: g(f, 'tipo'), formato: g(f, 'formato').toUpperCase(), enlace: g(f, 'enlace'), fecha: _docFechaISO(g(f, 'fecha')), carpeta: col.enlacecarpeta === undefined ? '' : g(f, 'enlacecarpeta') })).filter(f => f.equipo) };
}
function _docsAgrupar(filas) {
  const m = {}; let omitidos = 0;
  filas.forEach(f => {
    const ek = _docKey(f.equipo); if (!ek) return;
    const zk = _docKeyZona(f.zona) || '_', g = m[ek + '|' + zk] = m[ek + '|' + zk] || { ek, zk, equipo: f.equipo, zona: f.zona, docs: [], names: new Set() }; g.names.add(f.equipo); if (!g.carpeta && /^https:\/\//i.test(f.carpeta || '')) g.carpeta = f.carpeta;
    if (/^pendiente$/i.test(f.tipo) || _histNorm(f.archivo) === 'carpeta vacia') return;      // carpeta de equipo aún sin documentos
    if (!/^https:\/\//i.test(f.enlace)) { omitidos++; return; }
    if (g.docs.some(d => d.u === f.enlace)) return;
    const d = { t: f.tipo || f.archivo, f: f.formato && f.formato !== '-' ? f.formato : '', u: f.enlace }; if (f.fecha) d.m = f.fecha;
    g.docs.push(d);
  });
  return { grupos: Object.values(m), omitidos };
}
function _docsInforme(grupos) {
  const eqs = ((window.equiposDb && window.equiposDb.equiposGuardados) || []).filter(Boolean), porEq = {};
  grupos.forEach(g => { (porEq[g.ek] = porEq[g.ek] || []).push(g); });
  const claves = Object.keys(porEq), enlazados = new Set(), sinCarpeta = [];
  eqs.forEach(e => { const hit = _nombresDeEquipo(e.equipo).map(n => _docKey(n)).find(k => porEq[k]); if (hit) enlazados.add(hit); else sinCarpeta.push(e.equipo); });
  return { equipos: grupos.length, conDocs: grupos.filter(g => g.docs.length).length, vacios: grupos.filter(g => !g.docs.length).length,
    docs: grupos.reduce((s, g) => s + g.docs.length, 0), ambiguos: claves.filter(k => porEq[k].length > 1).map(k => porEq[k][0].equipo),
    sinCarpeta, carpetasSueltas: claves.filter(k => !enlazados.has(k)).map(k => porEq[k][0].equipo), enlazados: enlazados.size, appTotal: eqs.length, parecidos: grupos.filter(g => g.names && g.names.size > 1).map(g => [...g.names].join(' ≈ ')) };
}
async function _docsGuardar(grupos, instNombre) {
  const obj = { _meta: { act: new Date().toISOString(), i: instNombre, e: grupos.length, n: grupos.reduce((s, g) => s + g.docs.length, 0), por: localStorage.getItem('usuarioNombre') || '' } };
  grupos.forEach(g => { (obj[g.ek] = obj[g.ek] || {})[g.zk] = Object.assign({ e: g.equipo, z: g.zona }, g.docs.length ? { d: g.docs } : { v: 1 }, g.carpeta ? { c: g.carpeta } : {}); });
  obj._idx = {}; grupos.forEach(g => { obj._idx[g.ek + '~' + g.zk] = g.docs.length; });
  const kb = JSON.stringify(obj).length / 1024;
  if (kb > 8000) throw new Error('El manifiesto es demasiado grande (' + Math.round(kb) + ' KB).');
  await realDb.ref(`instalaciones/${INST()}/documentos`).set(obj);
  Object.keys(_DOC_CACHE).forEach(k => delete _DOC_CACHE[k]);
  return Math.round(kb);
}
// ---- Contador «📁 N» en la lista de equipos y vista «Equipos sin documentación» -----------
// Usan un índice pequeño (documentos/_idx: clave de equipo~zona → nº de archivos) que se importa con el manifiesto
// y se lee una sola vez por sesión; no se descarga ningún documento.
function _docsIdx() {
  if (!_DOC_CACHE._idxP) _DOC_CACHE._idxP = realDb.ref(`instalaciones/${INST()}/documentos/_idx`).once('value').then(s => s.val() || null).catch(() => null);
  return _DOC_CACHE._idxP;
}
// nº de archivos del equipo según el índice: número, 0 (carpeta vacía) o null (sin carpeta)
function _docsN(idx, nombre, zona) {
  const kz = _docKeyZona(zona), claves = Object.keys(idx || {});
  for (const k of _nombresDeEquipo(nombre).map(n => _docKey(n)).filter(Boolean)) {
    const ks = claves.filter(x => x.startsWith(k + '~'));
    if (!ks.length) continue;
    if (ks.length === 1) return idx[ks[0]];
    return idx[k + '~' + kz] !== undefined ? idx[k + '~' + kz] : null;
  }
  return null;
}
async function _docsContador(div) {
  const b = div.querySelector('.eq-doc-n'); if (!b) return;
  const idx = await _docsIdx(); if (!idx) return;
  const eq = ((window.equiposDb && window.equiposDb.equiposGuardados) || [])[div.dataset.equipoIndex], n = _docsN(idx, b.dataset.eq, eq && eq.zona);
  if (n == null) { b.textContent = 'sin 📁'; b.className = 'eq-doc-n eq-doc-no'; b.title = 'Sin carpeta en la biblioteca documental'; }
  else if (n === 0) { b.textContent = '📁 0'; b.className = 'eq-doc-n eq-doc-cero'; b.title = 'Carpeta vacía'; }
  else { b.textContent = '📁 ' + n; b.className = 'eq-doc-n eq-doc-ok'; b.title = n + ' documento(s)'; }
}
window.documentacionHuecos = async function () {
  const c = _crearPopup('Equipos sin documentación');
  c.innerHTML = '<p class="doc-vacio">Cargando…</p>';
  const idx = await _docsIdx();
  if (!idx) { c.innerHTML = '<p class="doc-vacio">La biblioteca documental todavía no se ha importado en esta instalación, o hay que volver a importarla para activar el índice.</p>'; return; }
  const filas = ((window.equiposDb && window.equiposDb.equiposGuardados) || []).filter(e => e && e.equipo).map(e => {
    const n = _docsN(idx, e.equipo, e.zona);
    return { familia: e.familia || '(Sin familia)', zona: e.zona || '(Sin zona)', equipo: e.equipo, estado: n == null ? 'sin' : n === 0 ? 'vacia' : 'ok' };
  });
  const cuenta = k => filas.filter(f => f.estado === k).length, activo = { sin: true, vacia: true, ok: false };
  const ETQ = { sin: 'Sin carpeta', vacia: 'Carpeta vacía', ok: 'Con documentos' };
  const pintar = () => {
    const vis = filas.filter(f => activo[f.estado]).sort((a, b) => (a.familia + a.zona + a.equipo).localeCompare(b.familia + b.zona + b.equipo, undefined, { numeric: true, sensitivity: 'base' }));
    let ant = '', h = '';
    vis.forEach(f => { const g = f.familia + ' › ' + f.zona; if (g !== ant) { h += '<h4 class="doc-zona">' + _h(g) + '</h4>'; ant = g; } h += '<div class="doc-hueco"><span>' + _h(f.equipo) + '</span><small>' + ETQ[f.estado] + '</small></div>'; });
    c.querySelector('#huecosLista').innerHTML = h || '<p class="doc-vacio">Nada que mostrar con este filtro.</p>';
    c.querySelector('#huecosCsv').textContent = '⬇ Descargar lista (' + vis.length + ')';
  };
  c.innerHTML = '<p class="txt-secondary-sm">' + filas.length + ' equipos en la app. Pulsa un filtro para mostrar u ocultar.</p><div class="doc-chips">'
    + ['sin', 'vacia', 'ok'].map(k => '<button type="button" class="doc-chip' + (activo[k] ? ' on' : '') + '" data-k="' + k + '">' + ETQ[k] + ' (' + cuenta(k) + ')</button>').join('')
    + '</div><div id="huecosLista"></div><button type="button" class="button" id="huecosCsv"></button>';
  c.querySelectorAll('.doc-chip').forEach(b => b.addEventListener('click', () => { activo[b.dataset.k] = !activo[b.dataset.k]; b.classList.toggle('on', activo[b.dataset.k]); pintar(); }));
  c.querySelector('#huecosCsv').addEventListener('click', () => {
    const q = s => '"' + String(s).replace(/"/g, '""') + '"', vis = filas.filter(f => activo[f.estado]);
    const csv = ['familia;zona;equipo;estado'].concat(vis.map(f => [f.familia, f.zona, f.equipo, ETQ[f.estado]].map(q).join(';'))).join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' })); a.download = 'equipos_sin_documentacion.csv';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  pintar();
};
window.documentacionImportar = async function () {
  if (localStorage.getItem('usuarioRol') !== 'admin') { alert('Solo el administrador puede importar la documentación.'); return; }
  const c = _crearPopup('Importar documentación');
  c.innerHTML = '<p class="txt-secondary-sm">Pega el manifiesto (copiado de Google Sheets) o elige el archivo CSV descargado. Se sustituirá toda la documentación de la instalación activa.</p>'
    + '<div class="form-group"><input type="file" id="docsFile" accept=".csv,.tsv,.txt"></div>'
    + '<div class="form-group"><textarea id="docsTexto" rows="5" placeholder="Pega aquí las filas del manifiesto…"></textarea></div>'
    + '<button type="button" class="button" id="docsAnalizar">🔍 Analizar</button><div id="docsResultado"></div>';
  const res = c.querySelector('#docsResultado'), mostrar = h => { res.innerHTML = h; };
  let activa = INST();
  try { const m = await _instalacionesMeta(); if (m && m[INST()] && m[INST()].nombre) activa = m[INST()].nombre; } catch (e) { /* se usa el identificador */ }
  c.querySelector('#docsFile').addEventListener('change', ev => { const f = ev.target.files[0]; if (!f) return; const r = new FileReader(); r.onload = () => { c.querySelector('#docsTexto').value = r.result; }; r.readAsText(f); });
  c.querySelector('#docsAnalizar').addEventListener('click', () => {
    const lec = _docsLeer(c.querySelector('#docsTexto').value);
    if (lec.error) { mostrar('<p class="doc-error">' + _h(lec.error) + '</p>'); return; }
    const insts = [...new Set(lec.filas.map(f => f.inst).filter(Boolean))];
    if (!insts.length) { mostrar('<p class="doc-error">La columna «Instalacion» está vacía.</p>'); return; }
    const pre = insts.find(i => _docKey(i) === _docKey(activa));
    mostrar('<div class="form-group"><label for="docsInst">Instalación del manifiesto que se importa en «' + _h(activa) + '»</label><select id="docsInst">'
      + (pre ? '' : '<option value="">— elige —</option>') + insts.map(i => '<option value="' + _h(i) + '"' + (i === pre ? ' selected' : '') + '>' + _h(i) + '</option>').join('') + '</select></div><div id="docsInforme"></div>');
    const inf = res.querySelector('#docsInforme'), sel = res.querySelector('#docsInst');
    const pintar = () => {
      if (!sel.value) { inf.innerHTML = ''; return; }
      const ag = _docsAgrupar(lec.filas.filter(f => f.inst === sel.value)), r = _docsInforme(ag.grupos);
      const lista = (t, a) => a.length ? '<details class="doc-det"><summary>' + t + ' (' + a.length + ')</summary><p>' + a.slice(0, 15).map(_h).join(' · ') + (a.length > 15 ? ' · …' : '') + '</p></details>' : '';
      inf.innerHTML = '<ul class="doc-informe"><li><b>' + r.equipos + '</b> equipos en el manifiesto: <b>' + r.conDocs + '</b> con documentos (' + r.docs + ' archivos) y <b>' + r.vacios + '</b> sin documentación todavía.</li>'
        + '<li><b>' + r.enlazados + '</b> de los <b>' + r.appTotal + '</b> equipos de la app tienen carpeta.</li>'
        + (ag.omitidos ? '<li>' + ag.omitidos + ' archivos omitidos por no tener enlace https válido.</li>' : '')
        + '<li>' + (ag.grupos.some(g => g.carpeta) ? '<b>' + ag.grupos.filter(g => g.carpeta).length + '</b> equipos con enlace de carpeta.' : 'Sin columna «EnlaceCarpeta»: no habrá botón «Abrir carpeta».') + '</li></ul>'
        + lista('⚠ Carpetas con nombres casi idénticos (se unen en una)', r.parecidos) + lista('⚠ Nombres repetidos en varias zonas', r.ambiguos) + lista('Equipos de la app sin carpeta', r.sinCarpeta) + lista('Carpetas sin equipo en la app', r.carpetasSueltas)
        + '<button type="button" class="button" id="docsImportar">⬆ Importar ' + r.equipos + ' equipos</button>';
      inf.querySelector('#docsImportar').addEventListener('click', async ev => {
        if (!confirm('Se sustituirá TODA la documentación de «' + activa + '» por la de «' + sel.value + '» (' + r.equipos + ' equipos, ' + r.docs + ' archivos). ¿Continuar?')) return;
        ev.target.disabled = true;
        try { const kb = await _docsGuardar(ag.grupos, sel.value); mostrar('<p class="doc-ok">✔ Importado: ' + r.equipos + ' equipos y ' + r.docs + ' archivos (' + kb + ' KB).</p>'); }
        catch (e) { ev.target.disabled = false; mostrar('<p class="doc-error">No se pudo guardar: ' + _h(e.message) + '. Comprueba que las reglas de Firebase incluyen el nodo «documentos».</p>'); }
      });
    };
    sel.addEventListener('change', pintar); pintar();
  });
};

// Recepción de una compra en el almacén. Suma las unidades y marca la compra como recibida en UNA sola transacción:
// si otra persona o dispositivo ya la registró, se cancela y no se suma dos veces.
async function _recibirEnAlmacen(almacenId, compraId, q) {
  let ya = false;
  const res = await realDb.ref(`instalaciones/${INST()}/almacen/${almacenId}`).transaction(it => {
    if (it === null) return it;                                    // aún sin datos locales: Firebase repite con el valor real
    if (it.ultimaRecepcion === compraId) { ya = true; return; }    // ya recibida: se cancela la transacción
    ya = false;
    it.cantidad = (Number(it.cantidad) || 0) + q; it.ultimaRecepcion = compraId;
    it.actualizado = new Date().toISOString(); it.por = localStorage.getItem('usuarioNombre') || '';
    return it;
  });
  const valor = res.snapshot && res.snapshot.val();
  if (!ya && (!res.committed || !valor)) throw new Error(valor === null ? 'El artículo ya no existe en el almacén.' : 'No se pudo registrar la recepción.');
  return { ya, valor };
}

// Función de navegación global (llamada desde onclick en HTML generado)
window._equiposNavIr = function(paso, familia, zona) {
  _equiposNav.paso    = paso;
  _equiposNav.familia = familia || null;
  _equiposNav.zona    = zona    || null;
  _renderEquiposNav();
};
window._renderEquiposNav = _renderEquiposNav;

// Devuelve HTML con los mantenimientos periódicos del equipo (tipo preventivo)
function _normalizarNombreEquipo(s) {
  return (s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')  // quita tildes
    .trim().replace(/\s+/g, ' ')                         // colapsa espacios
    .toLowerCase();
}

function _renderMantsFicha(nombreEquipo) {
  if (!nombreEquipo) return '<p style="color:var(--text-muted);font-size:0.82rem">—</p>';
  const clave = _normalizarNombreEquipo(nombreEquipo);
  const mants = (db.mantenimientosPeriodicos || []).filter(m =>
    m && _normalizarNombreEquipo(m.equipo) === clave
  );
  if (!mants.length) return '<p style="color:var(--text-muted);font-size:0.82rem">No hay mantenimientos programados para este equipo</p>';
  return mants.slice().sort((a, b) => (a.periodicidad || 0) - (b.periodicidad || 0)).map(m => {
    const vencido = typeof esMantenimientoVencido === 'function' && esMantenimientoVencido(m);
    const _d = new Date(), _hoy = `${_d.getFullYear()}-${String(_d.getMonth() + 1).padStart(2, '0')}-${String(_d.getDate()).padStart(2, '0')}`;
    const venceHoy = vencido && calcularProximaFecha(m).toISOString().slice(0, 10) === _hoy;
    const badge   = vencido
      ? (venceHoy ? '<span style="color:var(--amber);font-size:0.75rem;margin-left:6px">⏰ Vence hoy</span>' : '<span style="color:var(--red);font-size:0.75rem;margin-left:6px">⚠ VENCIDO</span>')
      : '<span style="color:var(--green);font-size:0.75rem;margin-left:6px">✓ Al día</span>';
    return `<div style="padding:6px 0;border-bottom:1px solid var(--border);font-size:0.83rem">
      <strong>${_h(m.accion)}</strong>${badge}<br>
      <span style="color:var(--text-muted)">Cada ${m.periodicidad} días · Última: ${m.fechaUltimaEjecucion || m.fecha} · ${m.tipo || 'preventivo'}</span>
    </div>`;
  }).join('');
}

// Abre preventivoScreen con el equipo prellenado (desde ficha de equipo)
// Guarda el origen para poder volver a la misma ficha tras guardar
function _abrirPreventivoConEquipo(nombreEquipo) {
  _origenAltaMantenimiento = {
    desde: 'equipos',
    equipo: nombreEquipo,
    familia: _equiposNav.familia,
    zona: _equiposNav.zona
  };
  showScreen('adminScreen');
  const el = document.getElementById('equipoPeriodicidad');
  if (el) el.value = nombreEquipo;
}

// Muestra u oculta un formulario de edición inline (toggle)
function _toggleEditForm(id) {
  const form = document.getElementById(id);
  if (form) form.style.display = form.style.display === 'none' ? 'block' : 'none';
}

function _hideEditForm(id) {
  const form = document.getElementById(id);
  if (form) form.style.display = 'none';
}

// Returns the db array that contains the order with this id
function _getOrderArray(orderId) {
  if ((db.workOrdersAverias || []).find(o => o && o.id === orderId)) return { arr: db.workOrdersAverias, ref: `instalaciones/${INST()}/workOrdersAverias`, show: showPendingAverias };
  if ((db.workOrdersTareas  || []).find(o => o && o.id === orderId)) return { arr: db.workOrdersTareas,  ref: `instalaciones/${INST()}/workOrdersTareas`,  show: showPendingTareas  };
  return { arr: db.workOrders, ref: `instalaciones/${INST()}/workOrders`, show: showPendingWorkOrders };
}

async function eliminarParte(orderId) {
  if (localStorage.getItem('usuarioRol') !== 'admin') { alert('Solo el administrador puede eliminar partes.'); return; }
  const { arr, ref, show } = _getOrderArray(orderId);
  const order = (arr || []).find(wo => wo && wo.id === orderId);
  if (!order) { alert('No se encontró el parte.'); return; }
  if (!confirm(`¿Eliminar definitivamente el parte "${order.equipo || order.descripcion || 'sin título'}"?\n\nEsta acción no se puede deshacer.`)) return;
  try {
    const resto = arr.filter(wo => wo && wo.id !== orderId);
    await realDb.ref(ref).set(resto.length ? resto : null);
    if (ref.includes('Averias')) db.workOrdersAverias = resto;
    else if (ref.includes('Tareas')) db.workOrdersTareas = resto;
    else db.workOrders = resto;
    if (order.fotoId) {
      realDb.ref(`fotos/${INST()}/${order.fotoId}`).remove().catch(() => {});
      realDb.ref(`fotosIdx/${INST()}/${order.fotoId}`).remove().catch(() => {});
      realDb.ref(`instalaciones/${INST()}/fotos/${order.fotoId}`).remove().catch(() => {});
      realDb.ref(`instalaciones/${INST()}/fotosIdx/${order.fotoId}`).remove().catch(() => {});
    }
    localStorage.setItem(LS_KEY_APP, JSON.stringify(db));
    checkPendingWorkOrders();
    updateNotificationIcons();
    _conservarVista(show);
  } catch (e) { console.error('Error eliminando parte:', e); alert('Error al eliminar el parte: ' + e.message); }
}
window.eliminarParte = eliminarParte;


/* =============================================================================
   10. UI — FORMULARIOS
============================================================================= */

// Inicializa la pantalla de parte de trabajo reseteando todos sus campos
async function showWorkOrderScreen() {
  ['fechaWorkOrder', 'workOrderEquipo', 'descripcionWorkOrder'].forEach(id => {
    document.getElementById(id).value = '';
  });
  const prioSelInit = document.getElementById('prioridadWorkOrder');
  if (prioSelInit) prioSelInit.value = 'normal';
  const equipoSelect = document.getElementById("workOrderEquipo");
  equipoSelect.innerHTML = '<option value="">Seleccione un equipo</option>';
  const esAdmin = localStorage.getItem('usuarioRol') === 'admin';
  const bloqueAsig    = document.getElementById('bloqueAsignadoWorkOrder');
  const bloqueAsigExt = document.getElementById('bloqueAsignadoWorkOrderExt');
  if (esAdmin) {
    if (bloqueAsig) bloqueAsig.style.display = 'block';
    if (bloqueAsigExt) bloqueAsigExt.style.display = 'block';
    await _cargarOperariosCheckboxes('asignadoWorkOrder', []);
    const extInput = document.getElementById('asignadoWorkOrderExt');
    if (extInput) extInput.value = '';
  } else {
    if (bloqueAsig) bloqueAsig.style.display = 'none';
    if (bloqueAsigExt) bloqueAsigExt.style.display = 'none';
  }
  db.equipos.forEach(eq => {
    const opt = document.createElement('option');
    opt.value = eq.id; opt.textContent = eq.nombre;
    equipoSelect.appendChild(opt);
  });
}

// Actualiza todos los <select> de operario y equipo de la página
function updateSelectors() {
  document.querySelectorAll('[id$="operario"]').forEach(input => {
    if (!input || input.tagName !== 'SELECT') return;
    input.innerHTML = '<option value="">Seleccione un operario</option>';
    db.operarios.forEach(op => {
      const opt = document.createElement('option');
      opt.value = opt.textContent = op;
      input.appendChild(opt);
    });
  });

  document.querySelectorAll('[id$="equipo"]').forEach(input => {
    if (!input || input.tagName !== 'SELECT') return;
    input.innerHTML = '<option value="">Seleccione un equipo</option>';
    (db.equipos || []).forEach(eq => {
      if (eq && eq.id && eq.nombre) {
        const opt = document.createElement('option');
        opt.value = eq.id; opt.textContent = eq.nombre;
        input.appendChild(opt);
      }
    });
  });
}

function actualizarContadorMantenimientos(total) {
  const boton    = document.getElementById('toggleListaMantenimientos');
  const listaDiv = document.getElementById('listaMantenimientosPeriodicos');
  if (!boton) return;
  const visible = listaDiv && listaDiv.style.display !== 'none';
  boton.textContent = visible
    ? `Ocultar mantenimientos (${total})`
    : `Mostrar mantenimientos (${total})`;
}

function toggleListaMantenimientos() {
  const lista = document.getElementById('listaMantenimientosPeriodicos');
  const total = (db.mantenimientosPeriodicos || []).filter(m => m && m.accion && m.equipo).length;
  if (lista.style.display === 'none') {
    lista.style.display = 'block';
    actualizarListaMantenimientos();
  } else {
    lista.style.display = 'none';
  }
  actualizarContadorMantenimientos(total);
}


/* =============================================================================
   11. LÓGICA — PARTES DE TRABAJO
============================================================================= */

async function createWorkOrder() {
  const fecha      = document.getElementById('fechaWorkOrder').value;
  const equipo     = document.getElementById('workOrderEquipo').value;
  const descripcion = document.getElementById('descripcionWorkOrder').value;
  const photoData  = document.getElementById('photoPreview').dataset.photoData;
  const tipo       = document.getElementById("tipoWorkOrder").value; // 'averia' | 'tarea'
  const prioridad  = prioridadKey((document.getElementById('prioridadWorkOrder') || {}).value);

  if (!fecha || !equipo || !descripcion || !tipo) {
    alert('Por favor complete todos los campos, incluido el tipo de parte');
    return;
  }

  const esAdmin = localStorage.getItem('usuarioRol') === 'admin';
  let asignadoAUids, asignadoANombres, asignadoAExterno;

  if (esAdmin) {
    const asigContainer = document.getElementById('asignadoWorkOrder');
    const marcadosAsig = asigContainer ? Array.from(asigContainer.querySelectorAll('input[type=checkbox]:checked')) : [];
    asignadoAUids    = marcadosAsig.map(c => c.value);
    asignadoANombres = marcadosAsig.map(c => c.dataset.nombre);
    const asignadoExtEl = document.getElementById('asignadoWorkOrderExt');
    asignadoAExterno = (!asignadoAUids.length && asignadoExtEl) ? (asignadoExtEl.value.trim() || '') : '';
  } else {
    // Un operario que crea su propio parte queda asignado a sí mismo automáticamente
    asignadoAUids    = [_sesionAutor().uid];
    asignadoANombres = [_sesionAutor().nombre];
    asignadoAExterno = '';
  }

  const operario = asignadoANombres.join(', ') || asignadoAExterno || '';

  const workOrder = {
    id:               Date.now(),
    fecha,
    fechaProgramada:  fecha,
    fechaCreacion:    new Date().toISOString(),
    fechaEjecucion:   null,
    fechaInicio:      new Date().toISOString(),
    fechaFin:         null,
    operario,
    equipo,
    descripcion,
    estado:           'en_curso',
    prioridad,
    tipo: tipo,
    spareParts:       [],
    asignadoAUids,
    asignadoANombres,
    asignadoAExterno,
    ..._pnLeer('asignadoWorkOrder'),
    origen:           'parteTrabajo',
    creadoPorUid:     _sesionAutor().uid,
    creadoPorNombre:  _sesionAutor().nombre,
    creadoPorEmail:   _sesionAutor().email
  };
  
  if (photoData && photoData.trim() !== '') {
    try { workOrder.fotoId = await _guardarFoto(photoData); }
    catch (e) { alert('No se pudo guardar la foto: ' + e.message); return; }
  }

  const dbKey   = tipo === 'averia' ? 'workOrdersAverias' : 'workOrdersTareas';
  const fbRef   = tipo === 'averia' ? `instalaciones/${INST()}/workOrdersAverias` : `instalaciones/${INST()}/workOrdersTareas`;

  try {
    if (!db[dbKey]) db[dbKey] = [];
    const clean = [...db[dbKey].filter(Boolean), workOrder];
    await realDb.ref(fbRef).set(clean.map(o => ({ ...o, photo: o.photo || null })));
    db[dbKey] = clean;
    localStorage.setItem(LS_KEY_APP, JSON.stringify(db));

    ['fechaWorkOrder', 'workOrderEquipo', 'descripcionWorkOrder'].forEach(id => {
      document.getElementById(id).value = '';
    });
    const tipoSel = document.getElementById('tipoWorkOrder');
    if (tipoSel) tipoSel.value = '';
    const prioSel = document.getElementById('prioridadWorkOrder');
    if (prioSel) prioSel.value = 'normal';
    const preview = document.getElementById('photoPreview');
    preview.innerHTML = '';
    preview.dataset.photoData = '';

    alert('Parte de trabajo creado con éxito');
    updateNotificationIcons();
  } catch (error) {
    console.error('Error al crear parte de trabajo:', error);
    alert('Error al crear el parte: ' + error.message);
  }
}

async function editWorkOrder(orderId) {
  _toggleEditForm(`edit-form-${orderId}`);
  if (localStorage.getItem('usuarioRol') === 'admin') {
    const selAsig = document.getElementById(`edit-asignado-${orderId}`);
    if (selAsig && !selAsig.dataset.cargado) {
      const orden = (db.workOrdersAverias || []).find(o => o && o.id == orderId)
                 || (db.workOrdersTareas  || []).find(o => o && o.id == orderId);
      await _cargarOperariosCheckboxes(`edit-asignado-${orderId}`, _getAsignadosUids(orden));
      selAsig.dataset.cargado = '1';
    }
  }
}

async function cancelWorkOrderEdit(orderId) {
  _hideEditForm(`edit-form-${orderId}`);
}

async function saveWorkOrderChanges(orderId) {
  const { arr, ref, show } = _getOrderArray(orderId);
  const order = arr.find(wo => wo && wo.id === orderId);
  if (!order) return;

  const newEquipo      = document.getElementById(`edit-equipo-${orderId}`)?.value.trim();
  const newFecha       = document.getElementById(`edit-fecha-${orderId}`)?.value;
  const newDescription = document.getElementById(`edit-description-${orderId}`).value;
  const newOperator    = document.getElementById(`edit-operator-${orderId}`).value;
  const materialEl     = document.getElementById(`edit-material-${orderId}`);

  if (!newDescription) { alert('La descripción no puede estar vacía'); return; }
  if (newEquipo === '') { alert('El equipo no puede estar vacío'); return; }

  try {
    if (newEquipo) order.equipo = newEquipo;
    if (newFecha && localStorage.getItem('usuarioRol') === 'admin') { order.fechaProgramada = newFecha; order.fecha = newFecha; }
    order.descripcion = newDescription;
    if (newOperator) order.operario = newOperator;
    const selAsig = document.getElementById(`edit-asignado-${orderId}`);
    if (selAsig) {
      const marcadosSel = Array.from(selAsig.querySelectorAll('input[type=checkbox]:checked'));
      const uidsSel    = marcadosSel.map(c => c.value);
      const nombresSel = marcadosSel.map(c => c.dataset.nombre);
      order.asignadoAUids    = uidsSel;
      order.asignadoANombres = nombresSel;
      Object.assign(order, _pnLeer(`edit-asignado-${orderId}`));
      delete order.asignadoAUid;
      delete order.asignadoANombre;
      if (uidsSel.length) {
        order.asignadoAExterno = '';
      } else {
        const extEl = document.getElementById(`edit-asignado-ext-${orderId}`);
        order.asignadoAExterno = (extEl && extEl.value.trim()) ? extEl.value.trim() : '';
      }
    }
    if (materialEl) order.material = materialEl.value;
        const prioEl = document.getElementById(`edit-prioridad-${orderId}`);
    if (prioEl && !prioEl.disabled) order.prioridad = prioridadKey(prioEl.value);
    await realDb.ref(ref).set(arr);
    localStorage.setItem(LS_KEY_APP, JSON.stringify(db));
    _hideEditForm(`edit-form-${orderId}`);
    _conservarVista(show);
    alert('Cambios guardados con éxito');
  } catch (error) {
    console.error('Error saving work order changes:', error);
    alert('Error al guardar los cambios: ' + error.message);
  }
}

async function updateWorkOrderOperator(orderId, newOperator) {
  const { arr, ref, show } = _getOrderArray(orderId);
  const order = arr.find(wo => wo && wo.id === orderId);
  if (!order) return;
  order.operario = newOperator;
  try {
    await realDb.ref(ref).set(arr);
    localStorage.setItem(LS_KEY_APP, JSON.stringify(db));
    _conservarVista(show);
  } catch (error) {
    console.error('Error updating work order operator:', error);
    alert('Error al actualizar el operario');
  }
}

async function addSparePart(orderId) {
  const sparePartSelect = document.getElementById(`spare-part-${orderId}`);
  const quantityInput   = document.getElementById(`spare-part-quantity-${orderId}`);
  const sparePart = sparePartSelect.value;
  const quantity  = parseInt(quantityInput.value);

  if (!sparePart || !quantity || quantity < 1) {
    alert('Por favor seleccione un recambio y especifique una cantidad válida');
    return;
  }

  const { arr: woArr, ref: woRef } = _getOrderArray(orderId);
  const order = woArr.find(wo => wo && wo.id === orderId);
  if (!order) return;

  const equipoEnStock = window.equiposDb.equiposGuardados.find(e => e && e.equipo === order.equipo);
  if (!equipoEnStock) { alert('No se encontró el equipo en el inventario'); return; }

  const recambioEnStock = equipoEnStock.recambios.find(r => r.nombre === sparePart);
  if (!recambioEnStock) { alert('No se encontró el recambio en el inventario'); return; }

  if (recambioEnStock.cantidad < quantity) {
    alert('No hay suficiente stock disponible. Stock actual: ' + recambioEnStock.cantidad);
    return;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    alert('Sin conexión: el recambio no se puede descontar del stock ahora. Inténtalo cuando haya conexión.');
    return;
  }

  // Posiciones de las fichas que comparten esta lista de recambios (el principal y los que dependen de él)
  const _lista = window.equiposDb.equiposGuardados;
  const _ir = (equipoEnStock.recambios || []).indexOf(recambioEnStock);
  const _fichas = [];
  _lista.forEach((e, i) => { if (e && e.recambios === equipoEnStock.recambios && _ir >= 0) _fichas.push(i); });
  if (!_fichas.length) { alert('No se pudo localizar el recambio en el inventario'); return; }
  const _refStock = realDb.ref(`instalaciones/${INST()}/stock`);
  const _rutaCant = (i) => `${i}/recambios/${_ir}/cantidad`;

  // 1) Descuento atómico en Firebase: si otro usuario consume a la vez, se restan los dos
  let _res;
  try {
    _res = await _refStock.child(_rutaCant(_fichas[0])).transaction(cur => {
      const c = (typeof cur === 'number') ? cur : recambioEnStock.cantidad;
      return c >= quantity ? c - quantity : undefined;
    });
  } catch (err) {
    console.error('Stock no actualizado:', err);
    alert('No se pudo actualizar el stock: ' + err.message + '\nNo se ha añadido el recambio.');
    return;
  }
  if (!_res.committed) {
    const _actual = _res.snapshot.val();
    if (typeof _actual === 'number') recambioEnStock.cantidad = _actual;
    alert('No hay suficiente stock disponible. Stock actual: ' + (typeof _actual === 'number' ? _actual : recambioEnStock.cantidad));
    return;
  }
  const _sincronizarFichas = (valor) => {
    recambioEnStock.cantidad = valor;
    const resto = {};
    _fichas.slice(1).forEach(i => { resto[_rutaCant(i)] = valor; });
    if (Object.keys(resto).length) _refStock.update(resto).catch(err => console.warn('Stock de fichas compartidas no sincronizado:', err));
  };
  _sincronizarFichas(_res.snapshot.val());

  // 2) Registrar el recambio en el parte; si no se puede guardar, se devuelve el stock
  if (!order.spareParts) order.spareParts = [];
  order.spareParts.push({ nombre: sparePart, cantidad: quantity });
  try {
    await realDb.ref(woRef).set(woArr);
  } catch (error) {
    console.error('Error guardando el parte con el recambio:', error);
    order.spareParts.pop();
    try {
      const _dev = await _refStock.child(_rutaCant(_fichas[0])).transaction(cur => (typeof cur === 'number' ? cur + quantity : cur));
      if (_dev.committed && typeof _dev.snapshot.val() === 'number') _sincronizarFichas(_dev.snapshot.val());
    } catch (e2) { console.error('No se pudo devolver el stock:', e2); }
    alert('No se pudo guardar el recambio en el parte: ' + error.message + '\nSe ha devuelto el stock; revisa la cantidad.');
    return;
  }

  try {
    localStorage.setItem(LS_KEY_EQUIPOS, JSON.stringify(window.equiposDb));
    localStorage.setItem(LS_KEY_APP, JSON.stringify(db));
    document.getElementById(`spare-parts-list-${orderId}`).innerHTML = renderUsedSpareParts(order.spareParts);
    sparePartSelect.value = '';
    quantityInput.value   = '';
    updateStockIcon();
    alert('Recambio añadido y stock actualizado con éxito');
  } catch (error) {
    console.error('Error actualizando la pantalla tras añadir el recambio:', error);
    alert('El recambio se ha guardado, pero no se pudo refrescar la pantalla: ' + error.message);
  }
}

async function completeWorkOrder(orderId, buttonElement) {
  const { arr, ref } = _getOrderArray(orderId);
  // Work on a snapshot of the order before any mutation
  const order = arr.find(wo => wo && wo.id === orderId);
  if (!order) { console.error('Work order not found:', orderId); return; }

  if (!confirm(`¿Marcar como completado "${order.equipo || order.descripcion || 'este parte'}"?`)) return;
  const part = await _pedirParticipantes(order); if (!part) return;

  const hoy = _hoyISO();
  const fechaInput = prompt('Fecha de ejecución real (AAAA-MM-DD o DD/MM/AAAA):', hoy);
  if (fechaInput === null) return;
  const fechaEjecucion = fechaInput.trim() ? _parseFechaEntrada(fechaInput) : hoy;
  if (!fechaEjecucion) { alert('Fecha no válida. Usa AAAA-MM-DD o DD/MM/AAAA (por ejemplo 2026-12-11 o 11/12/2026). No se ha guardado nada.'); return; }

  // Stamp completion data on a copy — do not mutate the live object yet
  const completedOrder = { ...order, fechaEjecucion, estado: 'completado',
    participantesUids:    part.uids,
    participantesNombres: part.nombres,
    cerradoPorUid:    _sesionAutor().uid,
    cerradoPorNombre: _sesionAutor().nombre,
    cerradoPorEmail:  _sesionAutor().email
  };

  part.uids.forEach((u, k) => _archivarHistorialTrabajo({
    origen:      completedOrder.origen || (ref.includes('Tareas') ? 'parteTrabajo' : 'averiaAntigua'),
    equipo:      completedOrder.equipo,
    descripcion: completedOrder.descripcion,
    fecha:       completedOrder.fechaEjecucion,
    uid:         u,
    nombre:      part.nombres[k]
  }));

  try {

    // ── STEP 1: Remove from the correct in-memory array immediately ──────────
    if (ref.includes('Averias'))     db.workOrdersAverias = db.workOrdersAverias.filter(wo => wo && wo.id !== orderId);
    else if (ref.includes('Tareas')) db.workOrdersTareas  = db.workOrdersTareas.filter(wo => wo && wo.id !== orderId);
    else                             db.workOrders        = db.workOrders.filter(wo => wo && wo.id !== orderId);

    // ── STEP 2: Persist to Firebase (source of truth) ────────────────────────
    const updatedArr = ref.includes('Averias') ? db.workOrdersAverias
                     : ref.includes('Tareas')  ? db.workOrdersTareas
                     :                           db.workOrders;
    // Escritura atómica: quita de pendientes Y deja el registro en la cola de exportación
    const colaItem = _entradaColaParte(completedOrder);
    const colaOk   = await _guardarYEncolar(ref, updatedArr.length ? updatedArr : null, colaItem);

    // ── STEP 3: Persist to localStorage ──────────────────────────────────────
    localStorage.setItem(LS_KEY_APP, JSON.stringify(db));

    // ── STEP 4: Update UI immediately — do not wait for export ───────────────
    checkPendingWorkOrders();
    updateNotificationIcons();
    const recordDiv = buttonElement.closest('.pending-record');
    if (recordDiv) {
      recordDiv.remove();
      const remaining = updatedArr.filter(wo => wo && wo.estado === 'pendiente');
      if (!remaining.length) {
        const popup = document.querySelector('.notification-popup');
        if (popup) popup.remove();
      }
    }

    // ── STEP 5: Historial del equipo ─────────────────────────────────────────
    await _guardarHistorialEquipo(completedOrder.equipo, {
      fecha:       completedOrder.fechaEjecucion || completedOrder.fecha || '',
      descripcion: completedOrder.descripcion || '',
      tipo:        completedOrder.tipo || 'parte'
    });

    // ── STEP 6: Export to GitHub (desde la cola; si falla, queda pendiente) ───
    try {
      if (colaOk) {
        const r = await _procesarColaExportaciones();
        if (r.pendientes === 0) alert('Parte completado y exportado a GitHub correctamente');
        else alert('Parte completado. No se pudo exportar a GitHub ahora: queda guardado y se reintentará automáticamente.');
      } else {
        await exportarWorkOrderToExcel(completedOrder);
        alert('Parte completado y exportado a GitHub correctamente');
      }
    } catch (ghError) {
      console.error('GitHub export error:', ghError.message);
      alert('Parte completado. Error al exportar a GitHub: ' + ghError.message + (colaOk ? ' (queda pendiente y se reintentará)' : ''));
    }

  } catch (error) {
    console.error('Error completing work order:', error);
    alert('Error al completar el parte de trabajo: ' + error.message);
  }
}


/* =============================================================================
   12. LÓGICA — MANTENIMIENTOS
============================================================================= */

function guardarPreventivoEquipo(m) {
  if (!db.preventivosEquipos) db.preventivosEquipos = [];
  db.preventivosEquipos.push(m);
  realDb.ref(`instalaciones/${INST()}/preventivosEquipos`).set(db.preventivosEquipos).catch(e => console.warn(e));
}

function guardarTrabajoPeriodico(m) {
  if (!db.trabajosPeriodicos) db.trabajosPeriodicos = [];
  db.trabajosPeriodicos.push(m);
  realDb.ref(`instalaciones/${INST()}/trabajosPeriodicos`).set(db.trabajosPeriodicos).catch(e => console.warn(e));
}

async function _cargarOperariosSelect(selectId, uidsActuales) {
  const el = document.getElementById(selectId);
  if (!el) return;
  const actuales = Array.isArray(uidsActuales) ? uidsActuales : (uidsActuales ? [uidsActuales] : []);
  el.innerHTML = el.multiple ? '' : '<option value="">Sin asignar</option>';
  try {
    const snap = await realDb.ref('usuarios').once('value');
    const usuarios = snap.val() || {};
    Object.entries(usuarios).forEach(([uid, u]) => {
      if (u.estado !== 'activo') return;
      const opt = document.createElement('option');
      opt.value = uid;
      opt.textContent = u.nombre || u.email || uid;
      opt.dataset.nombre = u.nombre || u.email || uid;
      if (actuales.includes(uid)) opt.selected = true;
      el.appendChild(opt);
    });
  } catch(e) { console.warn('_cargarOperariosSelect error:', e); }
}

async function _cargarOperariosCheckboxes(containerId, uidsActuales) {
  const el = document.getElementById(containerId);
  if (!el) return;
  const actuales = Array.isArray(uidsActuales) ? uidsActuales : (uidsActuales ? [uidsActuales] : []);
  el.className = 'asig-checkbox-container';
  el.innerHTML = '<p class="txt-muted-xs">Cargando...</p>';
  try {
    const snap = await realDb.ref('usuarios').once('value');
    const usuarios = snap.val() || {};
    const items = Object.entries(usuarios).filter(([, u]) => u.estado === 'activo');
    const filas = items.map(([uid, u]) => {
      const nombre = u.nombre || u.email || uid;
      const checked = actuales.includes(uid) ? 'checked' : '';
      const sel = actuales.includes(uid) ? ' seleccionado' : '';
      return `<label class="${sel}"><input type="checkbox" value="${uid}" data-nombre="${_h(nombre)}" ${checked}> ${_h(nombre)}</label>`;
    }).join('') || '<p class="txt-muted-xs">Sin operarios disponibles</p>';
    const btnQuitar = items.length
      ? '<button type="button" class="asig-checkbox-clear" onclick="this.parentElement.querySelectorAll(\'input[type=checkbox]\').forEach(c=>c.checked=false);this.parentElement.querySelectorAll(\'label\').forEach(l=>l.classList.remove(\'seleccionado\'))">🗑 Sin asignar (quitar todos)</button>'
      : '';
    el.innerHTML = btnQuitar + (items.length && typeof cuadranteAsignarTarde === 'function' ? '<button type="button" class="asig-checkbox-clear" onclick="cuadranteAsignarTarde(this)">🌙 De tarde</button>' : '') + filas;
    el.querySelectorAll('input[type="checkbox"]').forEach(chk => {
      chk.addEventListener('change', () => chk.closest('label').classList.toggle('seleccionado', chk.checked));
    });
  } catch(e) { console.warn('_cargarOperariosCheckboxes error:', e); }
}

// ── Plan de mantenimiento compartido entre equipos idénticos (los que comparten recambios) ──
function _planNorm(s) { return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase(); }
// Equipos del grupo (principal + los que usan sus recambios); [nombre] si no comparte
function _gruposEquipo(nombre) {
  const l = (window.equiposDb && window.equiposDb.equiposGuardados) || [];
  const eq = l.find(e => e && e.equipo === nombre);
  if (!eq) return [nombre];
  const principal = eq.recambiosDe || eq.equipo;
  return [principal].concat(l.filter(e => e && e.recambiosDe === principal).map(e => e.equipo)).filter((n, i, a) => n && a.indexOf(n) === i);
}
// Mismo preventivo (acción y periodicidad) en los demás equipos del grupo
function _gemelosPlan(m) {
  if (!m || !m.equipo || (m.tipo || 'preventivo') !== 'preventivo') return [];
  const otros = _gruposEquipo(m.equipo).filter(n => n !== m.equipo);
  if (!otros.length) return [];
  const k = _planNorm(m.accion);
  return (db.mantenimientosPeriodicos || []).filter(o => o && o.id !== m.id && (o.tipo || 'preventivo') === 'preventivo'
    && otros.includes(o.equipo) && Number(o.periodicidad) === Number(m.periodicidad) && _planNorm(o.accion) === k);
}
function _copiaPlan(o, equipo, id) {
  return { id, fecha: o.fecha, fechaUltimaEjecucion: o.fechaUltimaEjecucion || o.fecha, operario: '', equipo, accion: o.accion,
    periodicidad: o.periodicidad, tipo: 'preventivo', historial: [], creadoPorUid: _sesionAutor().uid,
    creadoPorNombre: _sesionAutor().nombre, creadoPorEmail: _sesionAutor().email, asignadoAUids: [], asignadoANombres: [] };
}
// Planes que existen en algún equipo del grupo y faltan en otro
function _planesFaltantes(nombre) {
  const grupo = _gruposEquipo(nombre); if (grupo.length < 2) return [];
  const lista = (db.mantenimientosPeriodicos || []).filter(m => m && (m.tipo || 'preventivo') === 'preventivo' && grupo.includes(m.equipo));
  const clave = m => _planNorm(m.accion) + '|' + Number(m.periodicidad);
  const faltan = [], vistos = {};
  lista.forEach(m => grupo.forEach(g => {
    const id = g + '#' + clave(m);
    if (g === m.equipo || vistos[id] || lista.some(o => o.equipo === g && clave(o) === clave(m))) return;
    vistos[id] = true; faltan.push({ origen: m, destino: g });
  }));
  return faltan;
}
async function sincronizarPlanesGrupo(nombre) {
  const falt = _planesFaltantes(nombre);
  if (!falt.length) { alert('Los planes de mantenimiento de este grupo ya son idénticos.'); return; }
  const resumen = falt.map(f => '• ' + f.destino + ': ' + f.origen.accion + ' (cada ' + f.origen.periodicidad + ' días)').join('\n');
  if (!confirm('Se crearán ' + falt.length + ' mantenimiento(s) para igualar los planes de los equipos que comparten recambios:\n\n' + resumen + '\n\nLa fecha de referencia es la del equipo de origen. ¿Continuar?')) return;
  try {
    const t = Date.now();
    const nuevos = falt.map((f, i) => _copiaPlan(f.origen, f.destino, 'MANT-' + t + '-' + (i + 1)));
    db.mantenimientosPeriodicos.push(...nuevos);
    if (!db.preventivosEquipos) db.preventivosEquipos = [];
    db.preventivosEquipos.push(...nuevos);
    await realDb.ref(`instalaciones/${INST()}/mantenimientosPeriodicos`).set(db.mantenimientosPeriodicos);
    realDb.ref(`instalaciones/${INST()}/preventivosEquipos`).set(db.preventivosEquipos).catch(e => console.warn(e));
    await saveToLocalStorage();
    actualizarListaMantenimientos(); checkPastDueMaintenances(); updateNotificationIcons(); actualizarListaEquipos();
    alert(nuevos.length + ' mantenimiento(s) creados. Los planes del grupo ya son idénticos.');
  } catch (e) { console.error('sincronizarPlanesGrupo:', e); alert('Error al igualar los planes: ' + e.message); }
}
window.sincronizarPlanesGrupo = sincronizarPlanesGrupo;

async function agregarMantenimientoPeriodico() {
  const fecha        = document.getElementById('fechaMantenimiento').value;
  const equipo       = document.getElementById('equipoPeriodicidad').value;
  const accion       = document.getElementById('accionMantenimiento').value;
  const periodicidad = parseInt(document.getElementById('periodicidadDias').value);
  const tipoEl       = document.getElementById('tipoMantenimiento');
  const tipo         = tipoEl ? tipoEl.value : 'preventivo';
  const esTarea      = tipo === 'trabajo';
  const operario     = '';

  // Equipo obligatorio solo para preventivos
  if (!fecha || (!esTarea && !equipo) || !accion || isNaN(periodicidad)) {
    alert('Por favor complete todos los campos correctamente');
    return;
  }

  const mantenimiento = {
    id:                   `MANT-${Date.now()}`,
    fecha,
    fechaUltimaEjecucion: fecha,
    operario,
    equipo:               equipo,
    accion,
    periodicidad,
    tipo:                 (document.getElementById('tipoMantenimiento')?.value === 'trabajo') ? 'trabajo' : 'preventivo',
    historial:            [],
    creadoPorUid:         _sesionAutor().uid,
    creadoPorNombre:      _sesionAutor().nombre,
    creadoPorEmail:       _sesionAutor().email,
    asignadoAUids:        [],
    asignadoANombres:     []
  };

  try {
    if (!db.mantenimientosPeriodicos) db.mantenimientosPeriodicos = [];
    // Plan compartido: el mismo mantenimiento en los equipos que comparten recambios (cada uno con su historial y fechas)
    let copias = [];
    const hermanos = esTarea ? [] : _gruposEquipo(equipo).filter(n => n !== equipo && !db.mantenimientosPeriodicos.some(o =>
      o && o.equipo === n && (o.tipo || 'preventivo') === 'preventivo' && _planNorm(o.accion) === _planNorm(accion) && Number(o.periodicidad) === periodicidad));
    if (hermanos.length && confirm('«' + equipo + '» comparte recambios con: ' + hermanos.join(', ') + '.\n\n¿Crear este mismo mantenimiento también en ellos? (Si los equipos son idénticos, el plan debe serlo.)')) {
      copias = hermanos.map((n, i) => _copiaPlan(mantenimiento, n, mantenimiento.id + '-' + (i + 1)));
    }
    db.mantenimientosPeriodicos.push(mantenimiento, ...copias);
    await realDb.ref(`instalaciones/${INST()}/mantenimientosPeriodicos`).set(db.mantenimientosPeriodicos);

    // Routing por tipo seleccionado — criterio único
    if (esTarea) {
      guardarTrabajoPeriodico(mantenimiento);
    } else {
      if (!db.preventivosEquipos) db.preventivosEquipos = [];
      copias.forEach(c => db.preventivosEquipos.push(c));
      guardarPreventivoEquipo(mantenimiento);
    }

    await saveToLocalStorage();

    ['fechaMantenimiento', 'operarioMantenimiento', 'equipoPeriodicidad', 'accionMantenimiento', 'periodicidadDias']
      .forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    if (tipoEl) tipoEl.value = 'preventivo';

    actualizarListaMantenimientos();
    updateNotificationIcons();

    if (_origenAltaMantenimiento && _origenAltaMantenimiento.desde === 'equipos') {
      const origen = _origenAltaMantenimiento;
      _origenAltaMantenimiento = null;
      showScreen('equiposScreen');
      _equiposNav = { paso: 'equipo', zona: origen.zona, familia: origen.familia };
      actualizarListaEquipos();
      setTimeout(() => {
        const cards = document.querySelectorAll('.equipo-record');
        cards.forEach(c => {
          const nombreCard = c.querySelector('.equipo-record-header strong')?.textContent;
          if (nombreCard === origen.equipo) {
            c.querySelector('.eq-detail')?.classList.add('eq-detail-open');
            c.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        });
      }, 100);
    } else {
      alert('Mantenimiento periódico agregado con éxito');
    }
  } catch (error) {
    console.error('Error al agregar mantenimiento:', error);
    alert('Error al agregar el mantenimiento: ' + error.message);
  }
}

async function editarMantenimiento(id) {
  _toggleEditForm(`edit-${id}`);
  if (localStorage.getItem('usuarioRol') === 'admin') {
    const m = db.mantenimientosPeriodicos.find(m => String(m.id) === String(id));
    const selAsig = document.querySelector(`[id="newAsignado-${id}"]`);
    if (selAsig && !selAsig.dataset.cargado) {
      await _cargarOperariosCheckboxes(`newAsignado-${id}`, _getAsignadosUids(m));
      selAsig.dataset.cargado = '1';
    }
  }
}

async function renderCumplimientoOperarios() {
  const el = document.getElementById('cumplimientoResult');
  if (!el) return;
  el.innerHTML = '<p class="opacity-muted">Cargando...</p>';

  const usuarios = {};
  try {
    const snap = await realDb.ref('usuarios').once('value');
    snap.forEach(c => {
      const u = c.val();
      if (u && u.estado === 'activo') usuarios[c.key] = u.nombre || u.email;
    });
  } catch(e) { console.warn('renderCumplimientoOperarios: error cargando usuarios', e); }

  const mants  = (db.mantenimientosPeriodicos || []).filter(Boolean);
  const tareas = (db.workOrdersTareas || []).filter(Boolean);
  const ahora  = new Date(); ahora.setHours(0,0,0,0);

  const stats = {};
  function reg(uid) {
    if (!stats[uid]) stats[uid] = { asignadas: 0, completadas: 0, aTiempo: 0 };
    return stats[uid];
  }

  mants.forEach(m => {
    const uids = _getAsignadosUids(m);
    if (!uids.length) return;
    uids.forEach(uid => {
      const s = reg(uid);
      s.asignadas++;
      if (m.confirmadoPorUid) {
        s.completadas++;
        const prox = calcularProximaFecha(m);
        if (m.fechaConfirmacion && new Date(m.fechaConfirmacion) <= prox) s.aTiempo++;
      }
    });
  });

  tareas.forEach(t => {
    const uids = _getAsignadosUids(t);
    if (!uids.length) return;
    uids.forEach(uid => {
      const s = reg(uid);
      s.asignadas++;
      if (t.estado === 'completado') {
        s.completadas++;
        if (t.fechaProgramada && t.fechaEjecucion && new Date(t.fechaEjecucion) <= new Date(t.fechaProgramada)) s.aTiempo++;
        else if (!t.fechaProgramada) s.aTiempo++;
      }
    });
  });

  const filas = Object.keys(stats).map(uid => {
    const s = stats[uid];
    const tasa = s.asignadas ? Math.round((s.completadas / s.asignadas) * 100) : 0;
    return { uid, nombre: usuarios[uid] || uid, ...s, tasa };
  }).sort((a, b) => b.asignadas - a.asignadas);

  if (!filas.length) {
    el.innerHTML = '<p class="opacity-muted">No hay datos de asignación todavía.</p>';
    return;
  }

  const filasHtml = filas.map(f =>
    '<tr>' +
    '<td style="padding:4px 8px;font-size:0.85rem">' + f.nombre + '</td>' +
    '<td style="padding:4px 8px;text-align:center;font-size:0.85rem">' + f.asignadas + '</td>' +
    '<td style="padding:4px 8px;text-align:center;font-size:0.85rem">' + f.completadas + '</td>' +
    '<td style="padding:4px 8px;text-align:center;font-size:0.85rem">' + f.aTiempo + '</td>' +
    '<td style="padding:4px 8px;text-align:center;font-size:0.85rem;font-weight:600;color:' + (f.tasa >= 80 ? 'var(--green)' : f.tasa >= 50 ? 'orange' : 'var(--red)') + '">' + f.tasa + '%</td>' +
    '</tr>'
  ).join('');

  el.innerHTML = '<table class="tbl-full">' +
    '<thead><tr>' +
    '<th class="th-left">Operario</th>' +
    '<th style="padding:4px 8px;font-size:0.8rem;opacity:0.7">Asignadas</th>' +
    '<th style="padding:4px 8px;font-size:0.8rem;opacity:0.7">Completadas</th>' +
    '<th style="padding:4px 8px;font-size:0.8rem;opacity:0.7">A tiempo</th>' +
    '<th style="padding:4px 8px;font-size:0.8rem;opacity:0.7">% Cumplimiento</th>' +
    '</tr></thead><tbody>' + filasHtml + '</tbody></table>';
}

window.renderCumplimientoOperarios = renderCumplimientoOperarios;
function renderHistorialConfirmaciones() {
  const el = document.getElementById('historialConfirmacionesResult');
  if (!el) return;

  const mants  = (db.mantenimientosPeriodicos || []).filter(m => m && m.confirmadoPorUid);
  const tareas = (db.workOrdersTareas || []).filter(t => t && t.estado === 'completado' && t.confirmadoPorUid);

  const registros = [
    ...mants.map(m => {
      const prox = calcularProximaFecha(m);
      const aTiempo = m.fechaConfirmacion ? new Date(m.fechaConfirmacion) <= prox : null;
      return {
        etiqueta: [m.equipo, m.accion].filter(Boolean).join(' — '),
        operario: m.confirmadoPorNombre || '—',
        fecha: m.fechaConfirmacion || m.fechaUltimaEjecucion || '',
        obs: m.ultimaObservacion || '',
        aTiempo
      };
    }),
    ...tareas.map(t => {
      const aTiempo = (t.fechaProgramada && t.fechaEjecucion) ? new Date(t.fechaEjecucion) <= new Date(t.fechaProgramada) : null;
      return {
        etiqueta: [t.equipo, t.accion || t.descripcion].filter(Boolean).join(' — '),
        operario: t.confirmadoPorNombre || '—',
        fecha: t.fechaConfirmacion || t.fechaEjecucion || '',
        obs: t.observaciones || '',
        aTiempo
      };
    })
  ].filter(r => r.fecha).sort((a, b) => new Date(b.fecha) - new Date(a.fecha));

  if (!registros.length) {
    el.innerHTML = '<p class="opacity-muted">No hay confirmaciones registradas todavía.</p>';
    return;
  }

  const fmt = f => new Date(f).toLocaleString('es-ES', { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' });

  const filasHtml = registros.slice(0, 100).map(r => {
    const colorEstado = r.aTiempo === null ? 'var(--text)' : (r.aTiempo ? 'var(--green)' : 'var(--red)');
    const textoEstado = r.aTiempo === null ? '—' : (r.aTiempo ? '✓ A tiempo' : '⚠ Tarde');
    return '<tr>' +
      '<td style="padding:4px 8px;font-size:0.82rem">' + r.etiqueta + '</td>' +
      '<td style="padding:4px 8px;font-size:0.82rem">' + r.operario + '</td>' +
      '<td style="padding:4px 8px;font-size:0.78rem;white-space:nowrap">' + fmt(r.fecha) + '</td>' +
      '<td style="padding:4px 8px;font-size:0.78rem;color:' + colorEstado + '">' + textoEstado + '</td>' +
      '<td style="padding:4px 8px;font-size:0.78rem;opacity:0.8">' + (r.obs || '—') + '</td>' +
      '</tr>';
  }).join('');

  el.innerHTML = '<table class="tbl-full">' +
    '<thead><tr>' +
    '<th class="th-left">Tarea</th>' +
    '<th class="th-left">Operario</th>' +
    '<th class="th-left">Fecha confirmación</th>' +
    '<th class="th-left">Estado</th>' +
    '<th class="th-left">Observaciones</th>' +
    '</tr></thead><tbody>' + filasHtml + '</tbody></table>';
}
window.renderHistorialConfirmaciones = renderHistorialConfirmaciones;
async function eliminarMantenimiento(id) {
  if (!confirm('¿Está seguro de eliminar este mantenimiento periódico?')) return;
  try {
    const _m = db.mantenimientosPeriodicos.find(m => m.id === id), _gem = _m ? _gemelosPlan(_m) : [], _quitar = new Set([id]);
    if (_gem.length && confirm('Este mantenimiento también está en: ' + _gem.map(g => g.equipo).join(', ') + ' (comparten recambios).\n\n¿Eliminarlo también en ellos?')) _gem.forEach(g => _quitar.add(g.id));
    db.mantenimientosPeriodicos = db.mantenimientosPeriodicos.filter(m => !_quitar.has(m.id));
    await realDb.ref(`instalaciones/${INST()}/mantenimientosPeriodicos`).set(db.mantenimientosPeriodicos);
    await saveToLocalStorage();
    actualizarListaMantenimientos();
    updateNotificationIcons();
  } catch (error) {
    console.error('Error eliminando mantenimiento:', error);
    alert('Error al eliminar el mantenimiento');
  }
}

async function guardarEdicionMantenimiento(id) {
  const newDate      = document.getElementById(`newDate-${id}`).value;
  const newOperator  = document.getElementById(`newOperator-${id}`).value;
  const newEquipment = document.getElementById(`newEquipment-${id}`).value;
  const newAction    = document.getElementById(`newAction-${id}`).value;
  const newPeriod    = parseInt(document.getElementById(`newPeriod-${id}`).value);

  if (!newDate || !newOperator || !newEquipment || !newAction || isNaN(newPeriod)) {
    alert('Por favor complete todos los campos correctamente');
    return;
  }

  try {
    const index = db.mantenimientosPeriodicos.findIndex(m => m.id === id);
    if (index === -1) throw new Error('Mantenimiento no encontrado');

    const registroPrevio = db.mantenimientosPeriodicos[index];
    const selAsig    = document.getElementById(`newAsignado-${id}`);
    const extAsig    = document.getElementById(`newAsignadoExt-${id}`);
    const marcadosSel = selAsig ? Array.from(selAsig.querySelectorAll('input[type=checkbox]:checked')) : [];
    const uidsFinal    = marcadosSel.map(c => c.value);
    const nombresFinal = marcadosSel.map(c => c.dataset.nombre);
    const extFinal     = uidsFinal.length ? '' : (extAsig?.value.trim() || '');

    db.mantenimientosPeriodicos[index] = {
      ...registroPrevio,
      fecha:                newDate,       // compatibilidad
      fechaUltimaEjecucion: newDate,       // sincronizado
      operario:             newOperator,
      equipo:               newEquipment,
      accion:               newAction,
      periodicidad:         newPeriod,
      tipo:                 registroPrevio.tipo || 'preventivo',
      asignadoAUids:        uidsFinal,
      asignadoANombres:     nombresFinal,
      asignadoAExterno:     extFinal,
      ..._pnLeer(`newAsignado-${id}`)
    };

    // Plan compartido: si cambia la acción o la periodicidad, se ofrece aplicarlo igual en los equipos gemelos
    const gemelos = (registroPrevio.equipo === newEquipment && (registroPrevio.accion !== newAction || Number(registroPrevio.periodicidad) !== newPeriod)) ? _gemelosPlan(registroPrevio) : [];
    if (gemelos.length && confirm('Este mantenimiento también está en: ' + gemelos.map(g => g.equipo).join(', ') + ' (comparten recambios).\n\n¿Aplicar el mismo cambio de acción y periodicidad en ellos?')) {
      gemelos.forEach(g => { g.accion = newAction; g.periodicidad = newPeriod; });
    }
    await realDb.ref(`instalaciones/${INST()}/mantenimientosPeriodicos`).set(db.mantenimientosPeriodicos);
    await saveToLocalStorage();
    actualizarListaMantenimientos();
    checkPastDueMaintenances();
    updateNotificationIcons();
    _hideEditForm(`edit-${id}`);
    alert('Cambios guardados con éxito');
  } catch (error) {
    console.error('Error guardando cambios:', error);
    alert('Error al guardar los cambios: ' + error.message);
  }
}
async function renderPanelAsignaciones() {
  const contenedor = document.getElementById('panelAsignacionesResult');
  if (!contenedor) return;
  contenedor.innerHTML = '<p class="opacity-muted">Cargando...</p>';

  // Cargar lista de operarios una sola vez
  const usuarios = [];
  try {
    const snap = await realDb.ref('usuarios').once('value');
    snap.forEach(c => {
      const u = c.val();
      if (u && u.estado === 'activo') usuarios.push({ uid: c.key, nombre: u.nombre || u.email });
    });
  } catch(e) { console.warn(': error cargando usuarios', e); }

  function opcionesCheckboxes(uidsActuales) {
    const actuales = Array.isArray(uidsActuales) ? uidsActuales : (uidsActuales ? [uidsActuales] : []);
    return usuarios.map(u =>
      `<label style="display:flex;align-items:center;gap:4px;font-size:0.8rem;padding:1px 0">
        <input type="checkbox" value="${u.uid}" data-nombre="${_h(u.nombre)}" ${actuales.includes(u.uid) ? 'checked' : ''}> ${_h(u.nombre)}
      </label>`
    ).join('');
  }

  async function guardarAsignacion(tipo, id, uids, nombres) {
    try {
      if (tipo === 'periodico') {
        const idx = db.mantenimientosPeriodicos.findIndex(m => m.id == id);
        if (idx === -1) return;
        db.mantenimientosPeriodicos[idx].asignadoAUids    = uids;
        db.mantenimientosPeriodicos[idx].asignadoANombres = nombres;
        delete db.mantenimientosPeriodicos[idx].asignadoAUid;
        delete db.mantenimientosPeriodicos[idx].asignadoANombre;
        await realDb.ref(`instalaciones/${INST()}/mantenimientosPeriodicos`).set(db.mantenimientosPeriodicos);
      } else {
        const idx = db.workOrdersTareas.findIndex(m => m.id == id);
        if (idx === -1) return;
        db.workOrdersTareas[idx].asignadoAUids    = uids;
        db.workOrdersTareas[idx].asignadoANombres = nombres;
        delete db.workOrdersTareas[idx].asignadoAUid;
        delete db.workOrdersTareas[idx].asignadoANombre;
        await realDb.ref(`instalaciones/${INST()}/workOrdersTareas`).set(db.workOrdersTareas);
      }
      await saveToLocalStorage();
    } catch(e) { alert('Error guardando asignación: ' + e.message); }
  }

  function crearFila(tipo, m) {
    const tr = document.createElement('tr');
    const etiqueta = [m.equipo, m.accion || m.descripcion].filter(Boolean).join(' — ') || m.id;
    tr.dataset.tipo = tipo;
    tr.dataset.id   = m.id;
    tr.innerHTML = `
      <td style="padding:4px 8px"><input type="checkbox" class="chk-asignacion"></td>
      <td style="padding:4px 8px;font-size:0.85rem">${etiqueta}</td>
      <td style="padding:4px 8px">
        <div class="fila-asig-checkboxes" style="max-height:90px;overflow-y:auto">${opcionesCheckboxes(_getAsignadosUids(m))}</div>
      </td>
    `;
    tr.querySelector('.fila-asig-checkboxes').addEventListener('change', function() {
      const marcados = Array.from(this.querySelectorAll('input[type=checkbox]:checked'));
      const uids    = marcados.map(c => c.value);
      const nombres = marcados.map(c => c.dataset.nombre);
      guardarAsignacion(tipo, m.id, uids, nombres);
    });
    return tr;
  }

  const periodicos = (db.mantenimientosPeriodicos || []).filter(Boolean);
  const tareas     = (db.workOrdersTareas || []).filter(o => o && (!o.estado || o.estado === 'pendiente' || o.estado === 'en_curso'));

  let html = '';
  if (!periodicos.length && !tareas.length) {
    contenedor.innerHTML = '<p class="opacity-muted">No hay registros.</p>';
    return;
  }

 function crearSeccion(titulo, tipo, items) {
    if (!items.length) return null;
    const sec = document.createElement('div');
    sec.style.marginBottom = '16px';
    sec.innerHTML = `<p style="font-weight:600;margin-bottom:6px">${_h(titulo)} (${items.length})</p>`;
    const table = document.createElement('table');
    table.style.cssText = 'width:100%;border-collapse:collapse';
    table.innerHTML = `<thead><tr>
      <th style="padding:4px 8px;width:32px"></th>
      <th class="th-left">Registro</th>
      <th class="th-left">Asignado a</th>
    </tr></thead>`;
    const tbody = document.createElement('tbody');
    items.forEach(m => tbody.appendChild(crearFila(tipo, m)));
    table.appendChild(tbody);
    sec.appendChild(table);
    return sec;
  }

  contenedor.innerHTML = '';

  const barra = document.createElement('div');
  barra.style.cssText = 'display:flex;gap:8px;align-items:center;margin-bottom:14px;flex-wrap:wrap';
  barra.innerHTML = `
    <select id="masivo-operario" style="flex:1;font-size:0.85rem">
      <option value="">— Operario para asignación masiva —</option>
      ${usuarios.map(u => `<option value="${u.uid}" data-nombre="${_h(u.nombre)}">${_h(u.nombre)}</option>`).join('')}
    </select>
    <button class="button button--sm" id="btn-asignar-masivo" style="white-space:nowrap">✔ Asignar seleccionados</button>
    <label style="font-size:0.82rem;display:flex;align-items:center;gap:4px">
      <input type="checkbox" id="chk-todos"> Todos
    </label>
  `;
  contenedor.appendChild(barra);

  const secP = crearSeccion('⚙️ Mantenimientos / Trabajos periódicos', 'periodico', periodicos);
  const secT = crearSeccion('📋 Tareas operativas pendientes', 'tarea', tareas);
  if (secP) contenedor.appendChild(secP);
  if (secT) contenedor.appendChild(secT);

  document.getElementById('chk-todos').addEventListener('change', function() {
    contenedor.querySelectorAll('.chk-asignacion').forEach(c => c.checked = this.checked);
  });

  document.getElementById('btn-asignar-masivo').addEventListener('click', async function() {
    const sel    = document.getElementById('masivo-operario');
    const uid    = sel.value;
    const nombre = sel.selectedOptions[0]?.dataset.nombre || '';
    if (!uid) { alert('Selecciona un operario primero.'); return; }
    const marcados = contenedor.querySelectorAll('tr[data-id] .chk-asignacion:checked');
    if (!marcados.length) { alert('Marca al menos un registro.'); return; }
    this.disabled = true;
    this.textContent = 'Guardando...';
    for (const chk of marcados) {
      const tr   = chk.closest('tr');
      const tipo = tr.dataset.tipo;
      const id   = tr.dataset.id;
      const selectFila = tr.querySelector('.fila-asig-checkboxes');
      const previosChk = selectFila ? Array.from(selectFila.querySelectorAll('input[type=checkbox]:checked')) : [];
      const uidsPrevios    = previosChk.map(c => c.value);
      const nombresPrevios = previosChk.map(c => c.dataset.nombre);
      const uidsFinal    = uidsPrevios.includes(uid) ? uidsPrevios : [...uidsPrevios, uid];
      const nombresFinal = uidsPrevios.includes(uid) ? nombresPrevios : [...nombresPrevios, nombre];
      await guardarAsignacion(tipo, id, uidsFinal, nombresFinal);
      if (selectFila) selectFila.querySelectorAll('input[type=checkbox]').forEach(c => c.checked = uidsFinal.includes(c.value));
      chk.checked = false;
    }
    document.getElementById('chk-todos').checked = false;
    this.disabled = false;
    this.textContent = '✔ Asignar seleccionados';
  });
}
async function updateMaintenanceOperator(maintenanceId, newOperator) {
  try {
    const m = db.mantenimientosPeriodicos.find(m => m.id === maintenanceId);
    if (!m) return;
    m.operario = newOperator;
    await realDb.ref(`instalaciones/${INST()}/mantenimientosPeriodicos`).set(db.mantenimientosPeriodicos);
    localStorage.setItem(LS_KEY_APP, JSON.stringify(db));
    _conservarVista(showPendingMaintenances);
  } catch (error) {
    console.error('Error updating maintenance operator:', error);
    alert('Error al actualizar el operario');
  }
}

async function completeMaintenance(id, buttonElement) {
  let m = db.mantenimientosPeriodicos.find(m => m.id === id);
  if (!m) { console.error('Maintenance record not found:', id); return; }

  // Pedir fecha de ejecución real al operario (por defecto hoy)
  const hoy = _hoyISO();
  const fechaInput = prompt('Fecha de ejecución real (AAAA-MM-DD o DD/MM/AAAA):', hoy);
  if (fechaInput === null) return; // cancelado
  const fechaEjecucion = fechaInput.trim() ? _parseFechaEntrada(fechaInput) : hoy;
  if (!fechaEjecucion) { alert('Fecha no válida. Usa AAAA-MM-DD o DD/MM/AAAA (por ejemplo 2026-12-11 o 11/12/2026). No se ha guardado nada.'); return; }
  const part = await _pedirParticipantes(m); if (!part) return;

  // Mientras se elegían los participantes pudieron llegar cambios de Firebase: se vuelve a localizar el registro vivo
  m = db.mantenimientosPeriodicos.find(x => x && x.id === id);
  if (!m) { alert('Este mantenimiento ya no existe (otro usuario lo ha modificado). Recarga la pantalla y vuelve a intentarlo.'); return; }
  const fechaProgramada = calcularProximaFecha(m).toISOString().split('T')[0];
  const diasDesviacion  = Math.round(
    (new Date(fechaEjecucion) - new Date(fechaProgramada)) / (1000 * 60 * 60 * 24)
  );

  // Entrada de historial — inmutable una vez guardada
    const entradaHistorial = {
    fechaEjecucion,
    fechaProgramada,
    diasDesviacion,
    operario:         _operarioDisplay(m),
    observaciones:    '',
    participantes:    part.nombres,
    participantesUids: part.uids,
    cerradoPorUid:    _sesionAutor().uid,
    cerradoPorNombre: _sesionAutor().nombre,
    cerradoPorEmail:  _sesionAutor().email
  };

  try {
    const blob = crearExcelBlob([{
      ID:               m.id,
      Equipo:           m.equipo,
      Accion:           m.accion,
      Periodicidad:     m.periodicidad,
      FechaProgramada:  fechaProgramada,
      FechaEjecucion:   fechaEjecucion,
      DiasDesviacion:   diasDesviacion,
      Operario:         _operarioDisplay(m),
      Estado:           'completado'
    }], 'Mantenimiento Periódico');

    // Actualizar registro con historial y nueva fecha ancla
    if (!m.historial) m.historial = [];
    m.historial.push(entradaHistorial);
    m.fechaUltimaEjecucion = fechaEjecucion;
    m.fecha = fechaEjecucion;

    // Firebase + localStorage primero (crítico), junto con la cola de exportación (atómico)
    const colaOk = await _guardarYEncolar(
      `instalaciones/${INST()}/mantenimientosPeriodicos`,
      db.mantenimientosPeriodicos,
      _entradaColaMantenimiento(m, fechaProgramada, fechaEjecucion)
    );
    await saveToLocalStorage();
    checkPastDueMaintenances();
    updateNotificationIcons();

    const recordDiv = buttonElement.closest('.pending-record');
    if (recordDiv) {
      recordDiv.remove();
      if (!db.mantenimientosPeriodicos.some(esMantenimientoVencido)) {
        const popup = document.querySelector('.notification-popup');
        if (popup) popup.remove();
      }
    }

    // Historial del equipo
    if (HISTORIAL_PERIODICOS_EN_EQUIPO) await _guardarHistorialEquipo(m.equipo, {
      fecha:       fechaEjecucion,
      descripcion: m.accion || '',
      tipo:        'mantenimiento'
    });

    // GitHub export — desde la cola; si falla, queda pendiente y se reintenta
    try {
      if (colaOk) {
        const r = await _procesarColaExportaciones();
        if (r.pendientes === 0) alert('Mantenimiento completado y exportado a GitHub correctamente');
        else alert('Mantenimiento completado. No se pudo exportar a GitHub ahora: queda guardado y se reintentará automáticamente.');
      } else {
        await _exportarInformeGitHub(
          { FechaProgramada: fechaProgramada, FechaEjecucion: fechaEjecucion,
            Equipo: m.equipo, Accion: m.accion, Estado: 'completado' },
          'Mantenimientos', 'maintenance',
          'Add completed maintenance record',
          'Mantenimiento completado y exportado a GitHub correctamente'
        );
      }
    } catch (ghError) {
      console.error('GitHub export error (no bloqueante):', ghError);
      alert('Mantenimiento completado. No se pudo exportar a GitHub: ' + ghError.message);
    }
  } catch (error) {
    console.error('Error completing maintenance:', error);
    alert('Error al completar el mantenimiento: ' + error.message);
  }
}

// Genera partes de trabajo automáticos para mantenimientos vencidos
async function verificarMantenimientosPeriodicos() {
  if (!db.mantenimientosPeriodicos || !Array.isArray(db.mantenimientosPeriodicos)) return;
  const today = new Date();
  let maintenanceNeeded = false;

  db.mantenimientosPeriodicos.forEach(m => {
    if (!m || !m.fecha) return;
    if (new Date() > calcularProximaFecha(m)) {
      maintenanceNeeded = true;
      const equipo = db.equipos.find(e => e.id === m.equipo);
      const yaExiste = db.workOrders.some(wo => wo.equipo === m.equipo && wo.estado === 'pendiente' && wo.familia === 'MANTENIMIENTO');
      if (equipo && !yaExiste) {
        const fechaProg = calcularProximaFecha(m).toISOString().split('T')[0];
        const wo = {
          id:               Date.now(),
          fecha:            fechaProg,                                  // compatibilidad
          fechaProgramada:  fechaProg,                                  // cuándo tocaba
          fechaCreacion:    today.toISOString(),                        // cuándo se generó
          fechaEjecucion:   null,                                       // pendiente
          operario:         '',
          equipo:           m.equipo,
          descripcion:      `Mantenimiento periódico: ${m.accion}`,
          estado:           'pendiente',
          familia:          'MANTENIMIENTO',
          spareParts:       [],
          mantenimientoRef: m.id                                        // referencia cruzada
        };
        db.workOrders.push(wo);
        realDb.ref(`instalaciones/${INST()}/workOrders`).set(db.workOrders);
      }
    }
  });

  if (maintenanceNeeded) updateNotificationIcons();
}

// Añade la clase 'overdue' a los registros del DOM que correspondan
function checkPastDueMaintenances() {
  if (!db.mantenimientosPeriodicos || !Array.isArray(db.mantenimientosPeriodicos)) return;
  // Marcar elementos DOM si están visibles
  db.mantenimientosPeriodicos.forEach(m => {
    if (!m || !m.equipo) return;
    if (esMantenimientoVencido(m)) {
      try {
        const selector = `.pending-record[data-equipo="${m.equipo.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`;
        const recordDiv = document.querySelector(selector);
        if (recordDiv) recordDiv.classList.add('overdue');
      } catch(e) { /* selector inválido, ignorar */ }
    }
  });
  // Actualizar iconos siempre, independiente del DOM
  updateNotificationIcons();
}


/* =============================================================================
   13. LÓGICA — EQUIPOS
============================================================================= */

async function guardarEquipo() {
  const familia  = document.getElementById('equiposFamilia').value;
  const zona     = document.getElementById('equiposZona').value;
  const equipo   = document.getElementById('equiposEquipo').value;
  const modelo   = document.getElementById('equiposItem').value;
  const recambio = document.getElementById('equiposRecambio').value;
  const cantidad = parseInt(document.getElementById('equiposCantidad').value);

  if (!familia || !zona || !equipo || !modelo || !recambio || isNaN(cantidad)) {
    alert('Por favor complete todos los campos correctamente');
    return;
  }

  try {
    if (!window.equiposDb.equiposGuardados) window.equiposDb.equiposGuardados = [];
    window.equiposDb.equiposGuardados.push({ familia, zona, equipo, modelo, recambios: [{ nombre: recambio, cantidad }] });
    await realDb.ref(`instalaciones/${INST()}/stock`).set(window.equiposDb.equiposGuardados);
    guardarEquiposDb();

    ['equiposFamilia', 'equiposZona', 'equiposEquipo', 'equiposItem', 'equiposRecambio', 'equiposCantidad']
      .forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });

    actualizarListaEquipos();
    actualizarDatalistEquipos();
    updateStockIcon();
    autoBackupEquipos();
    alert('Equipo guardado con éxito');
  } catch (error) {
    console.error('Error al guardar equipo:', error);
    alert('Error al guardar el equipo: ' + error.message);
  }
}

async function editarEquipo(index) {
  _toggleEditForm(`edit-equipo-${index}`);
}

// Quita un equipo de la biblioteca (equiposDb: equipos, modelos y recambios) para que no reaparezca al exportar/importar el CSV
async function _purgarBiblioteca(nombre) {
  const edb = window.equiposDb, n = s => String(s || '').trim().toLowerCase(), nom = n(nombre);
  const tam = () => (edb.equipos || []).length + (edb.modelos || []).length + (edb.recambios || []).length;
  const antes = tam();
  const ids = new Set((edb.equipos || []).filter(e => e && n(e.nombre) === nom).map(e => e.id));
  edb.equipos   = (edb.equipos   || []).filter(e => !(e && n(e.nombre) === nom));
  edb.modelos   = (edb.modelos   || []).filter(m => !ids.has(m.equipoId));
  edb.recambios = (edb.recambios || []).filter(r => !ids.has(r.equipoId) && n(r.equipo) !== nom);
  if (tam() === antes) return;   // no estaba en la biblioteca: sin escrituras
  try { await Promise.all(['equipos', 'modelos', 'recambios'].map(k => realDb.ref(`instalaciones/${INST()}/equiposDb/${k}`).set(edb[k]))); }
  catch (e) { console.warn('purga biblioteca:', e); }
  guardarEquiposDb();
}
// Limpieza puntual: quita de la biblioteca los equipos que ya no existen en Equipos (restos de eliminaciones anteriores)
async function limpiarEquiposFantasma() {
  const edb = window.equiposDb, n = s => String(s || '').trim().toLowerCase();
  if (!(edb.equiposGuardados || []).length) { alert('La lista de equipos está vacía; no se limpia nada por seguridad.'); return; }
  const vivos = new Set(edb.equiposGuardados.map(e => n(e && e.equipo)));
  const muertos = (edb.equipos || []).filter(e => e && !vivos.has(n(e.nombre)));
  if (!muertos.length) { alert('No hay equipos fantasma en la biblioteca.'); return; }
  if (!confirm(`Hay ${muertos.length} equipo(s) en la biblioteca que ya no existen en Equipos:\n\n${muertos.slice(0, 25).map(e => '• ' + e.nombre).join('\n')}${muertos.length > 25 ? '\n…' : ''}\n\n¿Eliminarlos por completo?`)) return;
  for (const e of muertos) await _purgarBiblioteca(e.nombre);
  alert(`${muertos.length} equipo(s) eliminados de la biblioteca.`);
}
window.limpiarEquiposFantasma = limpiarEquiposFantasma;

async function eliminarEquipo(originalIndex) {
  const eliminado = (window.equiposDb.equiposGuardados || [])[originalIndex];
  const antes = (window.equiposDb.equiposGuardados || []).length;
  await _eliminarEquipoBase(originalIndex);
  if (eliminado && eliminado.equipo && (window.equiposDb.equiposGuardados || []).length < antes) await _purgarBiblioteca(eliminado.equipo);
}
async function _eliminarEquipoBase(originalIndex) {
  if (!confirm('¿Está seguro de eliminar este equipo?')) return;
  try {
    const equipos = [...window.equiposDb.equiposGuardados];
    equipos.splice(originalIndex, 1);
    window.equiposDb.equiposGuardados = equipos;
    await realDb.ref(`instalaciones/${INST()}/stock`).set(equipos);
    guardarEquiposDb();
    actualizarListaEquipos();
    updateStockIcon();
    autoBackupEquipos();
    alert('Equipo eliminado con éxito');
  } catch (error) {
    console.error('Error al eliminar equipo:', error);
    alert('Error al eliminar el equipo: ' + error.message);
  }
}

async function agregarNuevoRecambio(equipoIndex) {
  const nombre   = document.getElementById(`nuevo-recambio-nombre-${equipoIndex}`).value.trim();
  const cantidad = parseInt(document.getElementById(`nuevo-recambio-cantidad-${equipoIndex}`).value);

  if (!nombre || isNaN(cantidad) || cantidad < 0) {
    alert('Por favor ingrese un nombre y una cantidad válida para el recambio');
    return;
  }

  const equipo = window.equiposDb.equiposGuardados[equipoIndex];
  if (!equipo.recambios) equipo.recambios = [{ nombre: equipo.recambio, cantidad: equipo.cantidad }];
  equipo.recambios.push({ nombre, cantidad });

  document.getElementById(`recambios-list-${equipoIndex}`).innerHTML =
    generarFormularioRecambios(equipo.recambios, equipoIndex);
  document.getElementById(`nuevo-recambio-nombre-${equipoIndex}`).value = '';
  document.getElementById(`nuevo-recambio-cantidad-${equipoIndex}`).value = '';
}

async function guardarEdicionEquipo(index) {
  const familia = document.getElementById(`familia-${index}`).value;
  const zona    = document.getElementById(`zona-${index}`).value;
  const equipo  = document.getElementById(`equipo-${index}`).value;
  const modelo  = document.getElementById(`modelo-${index}`).value;

  if (!familia || !zona || !equipo || !modelo) {
    alert('Por favor complete todos los campos correctamente');
    return;
  }

  const equipoActual = window.equiposDb.equiposGuardados[index];
  const numRecambios = equipoActual.recambios ? equipoActual.recambios.length : 1;
  const recambios = [];

  for (let i = 0; i < numRecambios; i++) {
    const nombre   = document.getElementById(`recambio-nombre-${index}-${i}`).value;
    const cantidad = parseInt(document.getElementById(`recambio-cantidad-${index}-${i}`).value);
    if (!nombre || isNaN(cantidad)) {
      alert('Por favor complete todos los campos de recambios correctamente');
      return;
    }
    const prev = (equipoActual.recambios || []).find(x => x && x.nombre === nombre) || {};   // conserva ubicación y mínimo
    recambios.push(Object.assign({}, prev.ubicacion ? { ubicacion: prev.ubicacion } : {}, prev.minimo ? { minimo: prev.minimo } : {}, { nombre, cantidad }));
  }

  try {
    const equipos = [...window.equiposDb.equiposGuardados];
    equipos[index] = { familia: familia, zona: zona, equipo, modelo, recambios };
    _equiposNav = { paso: 'equipo', familia: familia, zona: zona }; // sigue al equipo aunque cambie de familia o zona
    window.equiposDb.equiposGuardados = equipos;
    await realDb.ref(`instalaciones/${INST()}/stock`).set(equipos);
    guardarEquiposDb();
    actualizarListaEquipos();
    updateStockIcon();
    alert('Cambios guardados con éxito');
  } catch (error) {
    console.error('Error al guardar cambios:', error);
    alert('Error al guardar los cambios: ' + error.message);
  }
}

// ── Helpers de normalización (usados solo por el importador) ─────────────────

function _normalizarClave(obj) {
  const nuevo = {};
  Object.keys(obj).forEach(k => { nuevo[k.toLowerCase().trim()] = obj[k]; });
  return nuevo;
}

function _limpiarData(rawText) {
  return rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/Vac.o/g, 'Vac\u00EDo');
}

function _detectarFormato(data) {
  if (Array.isArray(data)) return 'plano';
  if (data && (data.equipos || data.familias || data.zonas || data.modelos || data.recambios)) return 'estructurado';
  return 'desconocido';
}

function _convertirPlano(rows) {
  const familias = [], zonas = [], equipos = [], modelos = [], recambios = [];
  const mapEquipos = new Map();

  rows.forEach((row, i) => {
    const r        = _normalizarClave(row);
    const familia  = (r.familia  || r.family  || '').trim();
    const zona     = (r.zona     || r.zone    || r.ubicacion || '').trim();
    const equipo   = (r.equipo   || r.equip   || r.nombre   || '').trim();
    const modelo   = (r.modelo   || r.model   || '').trim();
    const recambio = (r.recambio || r.spare   || r.pieza    || '').trim();

    if (!equipo) return; // fila sin equipo → ignorar

    const esValido = v => v && v !== 'NA' && v !== 'N/A' && v !== '-' && v !== '';

    if (esValido(familia) && !familias.find(f => f.nombre === familia))
      familias.push({ id: 'FAM-' + familias.length, nombre: familia });

    if (esValido(zona) && !zonas.find(z => z.nombre === zona))
      zonas.push({ id: 'ZON-' + zonas.length, nombre: zona });

    let equipoId;
    if (!mapEquipos.has(equipo)) {
      equipoId = 'EQ-' + mapEquipos.size;
      equipos.push({ id: equipoId, nombre: equipo, zona, familia });
      mapEquipos.set(equipo, equipoId);
    } else {
      equipoId = mapEquipos.get(equipo);
    }

    if (esValido(modelo))
      modelos.push({ id: 'MOD-' + i, nombre: modelo, equipoId });

    if (esValido(recambio))
      recambios.push({ id: 'REC-' + i, nombre: recambio, equipoId, cantidad: 1 });
  });

  return { familias, zonas, equipos, modelos, recambios };
}

// ── Importador robusto ────────────────────────────────────────────────────────

function importarBibliotecaEquipos() {
  const fileInput = document.getElementById('equiposJsonFileInput');
  const file = fileInput.files[0];
  if (!file) { alert('Por favor seleccione un archivo'); return; }

  const reader = new FileReader();
  reader.onload = async function(e) {
    try {
      // 1. Limpiar texto raw (caracteres rotos, retornos de carro)
      const textoLimpio = _limpiarData(e.target.result);

      // 2. Parsear JSON
      let data;
      try {
        data = JSON.parse(textoLimpio);
      } catch (parseErr) {
        throw new Error('JSON no válido: ' + parseErr.message);
      }

      // 3. Detectar formato y convertir si es plano
      const formato = _detectarFormato(data);
      if (formato === 'desconocido') throw new Error('Formato no reconocido');
      if (formato === 'plano') data = _convertirPlano(data);

      // 4. Aplicar al equiposDb (solo claves presentes en el JSON)
      ['equipos', 'recambios', 'familias', 'zonas', 'modelos'].forEach(key => {
        if (data[key] && Array.isArray(data[key])) window.equiposDb[key] = data[key];
      });

      // 4b. Construir equiposGuardados (lo que renderiza la UI y los desplegables)
      // Prioridad: equiposGuardados explícito > construir desde equipos+recambios
      if (data.equiposGuardados && Array.isArray(data.equiposGuardados)) {
        window.equiposDb.equiposGuardados = data.equiposGuardados;
      } else if (data.equipos && Array.isArray(data.equipos)) {
        // Construir equiposGuardados desde el array equipos + recambios del JSON
        window.equiposDb.equiposGuardados = data.equipos.map(eq => {
          // Buscar recambios asociados a este equipo
          const recambiosEq = (data.recambios || [])
            .filter(r => r.equipoId === eq.id || r.equipo === eq.nombre || r.equipo === eq.id)
            .map(r => ({ nombre: r.nombre, cantidad: r.cantidad || 1 }));
          return {
            familia:   eq.familia  || '',
            zona:      eq.zona     || '',
            equipo:    eq.nombre   || eq.equipo || '',
            modelo:    (data.modelos || []).find(m => m.equipoId === eq.id)?.nombre || '',
            recambios: recambiosEq.length ? recambiosEq : [{ nombre: 'Sin recambio', cantidad: 0 }]
          };
        });
      }

      // 5. Persistir en Firebase (misma ruta que siempre) y localStorage
      await realDb.ref(`instalaciones/${INST()}/stock`).set(window.equiposDb.equiposGuardados);
      await realDb.ref(`instalaciones/${INST()}/equiposDb`).set(window.equiposDb);
      guardarEquiposDb();
      autoBackupEquipos();

      const total = (window.equiposDb.equiposGuardados || []).length;
      alert('Biblioteca importada (' + formato + '): ' + total + ' equipo(s)');

      actualizarListaEquipos();
      actualizarDatalistEquipos();

    } catch (error) {
      console.error('importarBibliotecaEquipos error:', error);
      alert('Error al importar: ' + error.message);
    }
  };
  reader.readAsText(file, 'UTF-8');
}


/* =============================================================================
   13b. BIBLIOTECA DE EQUIPOS — exportar / backup automático local
        (importarBibliotecaEquipos ya existe en sección 13)
============================================================================= */

// Exporta la biblioteca completa como CSV (compatible con importarCSVEquipos)
function exportarBibliotecaEquipos() {
  try {
    var base = window.equiposDb.equipos || [];
    var guardados = window.equiposDb.equiposGuardados || [];
    var fusion = base.slice();
    for (var i = 0; i < guardados.length; i++) {
      var g = guardados[i];
      if (!g || !g.equipo) continue;
      var yaEsta = false;
      for (var j = 0; j < fusion.length; j++) { if (fusion[j].nombre === g.equipo) { yaEsta = true; break; } }
      if (!yaEsta) fusion.push({ id: 'EQ-man-' + i, nombre: g.equipo, familia: g.familia || '', zona: g.zona || '', ordenFamilia: 0, ordenZona: 0, ordenEquipo: 0 });
    }
    fusion.sort(function(a,b){ return (a.familia||'').localeCompare(b.familia||'') || (a.zona||'').localeCompare(b.zona||'') || (a.nombre||'').localeCompare(b.nombre||''); });
    var cabecera = 'familia,zona,equipo,modelo,recambio,cantidad,ordenzona,ordenfamilia,ordenequipo';
    var lineas = [cabecera];
    for (var i = 0; i < fusion.length; i++) {
      var eq = fusion[i];
      var eg = null;
      for (var k = 0; k < guardados.length; k++) { if (guardados[k].equipo === eq.nombre) { eg = guardados[k]; break; } }
      var modelo = eg ? (eg.modelo || '') : '';
      if (!modelo) { var mods = window.equiposDb.modelos || []; for (var m = 0; m < mods.length; m++) { if (mods[m].equipoId === eq.id) { modelo = mods[m].nombre || ''; break; } } }
      var recs = eg ? (eg.recambios || []) : [];
      if (!recs.length) { var allRecs = window.equiposDb.recambios || []; for (var r = 0; r < allRecs.length; r++) { if (allRecs[r].equipoId === eq.id) recs.push(allRecs[r]); } }
      var oZ = eq.ordenZona || eq.orden || 0;
      var oF = eq.ordenFamilia || eq.orden || 0;
      var oE = eq.ordenEquipo || eq.orden || 0;
      if (recs.length) {
        for (var r = 0; r < recs.length; r++) {
          var cols = [eq.familia||'', eq.zona||'', eq.nombre||'', modelo, recs[r].nombre||'', recs[r].cantidad !== undefined ? recs[r].cantidad : 1, oZ, oF, oE];
          lineas.push(cols.map(function(v){ return '"' + String(v).replace(/"/g, '""') + '"'; }).join(','));
        }
      } else {
        var cols = [eq.familia||'', eq.zona||'', eq.nombre||'', modelo, '', '', oZ, oF, oE];
        lineas.push(cols.map(function(v){ return '"' + String(v).replace(/"/g, '""') + '"'; }).join(','));
      }
    }
    var blob = new Blob([lineas.join('\n')], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a'); a.href = url; a.download = 'backup_equipos.csv'; a.click();
    URL.revokeObjectURL(url);
    alert('Biblioteca exportada con éxito');
  } catch (e) {
    console.error('exportarBibliotecaEquipos error:', e);
    alert('Error al exportar: ' + e.message);
  }
}

// Inventario de equipos: UNA fila por equipo, en Excel (la biblioteca CSV lleva una fila por recambio y sirve para importar en otras instalaciones)
function exportarInventarioEquipos() {
  try {
    const lista = (window.equiposDb.equiposGuardados || []).filter(e => e && e.equipo);
    if (!lista.length) { alert('No hay equipos en el inventario'); return; }
    const txt = (v) => String(v == null ? '' : v);
    const filas = lista.slice().sort((x, y) =>
      txt(x.familia).localeCompare(txt(y.familia)) || txt(x.zona).localeCompare(txt(y.zona)) || txt(x.equipo).localeCompare(txt(y.equipo))
    ).map(e => {
      const recs = Array.isArray(e.recambios) ? e.recambios : [];
      return {
        'Familia': txt(e.familia),
        'Zona': txt(e.zona),
        'Equipo': txt(e.equipo),
        'Modelo': txt(e.modelo),
        'Notas': txt(e.notas),
        'Nº recambios': e.recambiosDe ? '' : recs.length,
        'Recambios (stock)': e.recambiosDe
          ? 'Comparte los recambios de: ' + txt(e.recambiosDe)
          : recs.map(r => txt(r && r.nombre) + (r && r.cantidad != null ? ' (' + r.cantidad + ')' : '')).join('; ')
      };
    });
    _descargarLocal(crearExcelBlob(filas, 'Inventario'), `inventario_equipos_${INST()}_${_hoyISO()}.xlsx`);
    alert('Inventario exportado: ' + filas.length + ' equipos');
  } catch (e) {
    console.error('exportarInventarioEquipos error:', e);
    alert('Error al exportar el inventario: ' + e.message);
  }
}
window.exportarInventarioEquipos = exportarInventarioEquipos;

// ── CSV parser + importador ───────────────────────────────────────────────────

function parseCSV(text) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const result = [];
  let header = null;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    // Split respetando comillas
    const cols = [];
    let cur = '', inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { inQ = !inQ; }
      else if (ch === ',' && !inQ) { cols.push(cur.trim()); cur = ''; }
      else { cur += ch; }
    }
    cols.push(cur.trim());
    if (!header) { header = cols.map(h => h.toLowerCase().trim()); continue; }
    const row = {};
    header.forEach((h, i) => { row[h] = (cols[i] || '').trim(); });
    result.push(row);
  }
  return result;
}

async function importarCSVEquipos(csvText) {
  try {
    const rows = parseCSV(csvText).filter(r => r.equipo && r.equipo !== '');

    const famMap   = new Map();
    const zonaMap  = new Map();
    const equipoMap = new Map();

    const familias = [], zonas = [], equipos = [], modelos = [], recambios = [];

    const esValido = v => v && v !== 'NA' && v !== 'N/A' && v !== '-';

    rows.forEach((r, i) => {
      const familia  = r.familia  || '';
      const zona     = r.zona     || '';
      const equipo   = r.equipo   || '';
      const modelo   = r.modelo   || '';
      const recambio  = r.recambio  || '';
      const cantidad  = r.cantidad !== undefined && r.cantidad !== '' ? parseInt(r.cantidad, 10) : 1;
      const ordZona  = r.ordenzona    || r.ordzonaa || '0';
      const ordFam   = r.ordenfamilia || '0';
      const ordEq    = r.ordenequipo  || '0';

      if (esValido(familia) && !famMap.has(familia)) {
        const id = 'FAM-' + famMap.size;
        famMap.set(familia, id);
        familias.push({ id, nombre: familia, orden: ordFam });
      }

      if (esValido(zona) && !zonaMap.has(zona)) {
        const id = 'ZON-' + zonaMap.size;
        zonaMap.set(zona, id);
        zonas.push({ id, nombre: zona, orden: ordZona });
      }

      if (!equipoMap.has(equipo)) {
        const id = 'EQ-' + equipoMap.size;
        equipoMap.set(equipo, id);
        equipos.push({
          id, nombre: equipo,
          zonaId:    zonaMap.get(zona)    || '',
          familiaId: famMap.get(familia)  || '',
          zona, familia, orden: ordEq
        });
      }

      const equipoId = equipoMap.get(equipo);

      if (esValido(modelo)) {
        // Evitar modelo duplicado para el mismo equipo
        if (!modelos.find(m => m.equipoId === equipoId && m.nombre === modelo)) {
          modelos.push({ id: 'MOD-' + modelos.length, nombre: modelo, equipoId });
        }
      }

      if (esValido(recambio)) {
        if (!recambios.find(r2 => r2.equipoId === equipoId && r2.nombre === recambio)) {
          recambios.push({ id: 'REC-' + recambios.length, nombre: recambio, equipoId, cantidad });
        }
      }
    });

    // Aplicar a equiposDb
    window.equiposDb.familias  = familias;
    window.equiposDb.zonas     = zonas;
    window.equiposDb.equipos   = equipos;
    window.equiposDb.modelos   = modelos;
    window.equiposDb.recambios = recambios;

    // Construir equiposGuardados para la UI y los desplegables
    window.equiposDb.equiposGuardados = equipos.map(eq => {
      const recambiosEq = recambios
        .filter(r => r.equipoId === eq.id)
        .map(r => ({ nombre: r.nombre, cantidad: r.cantidad }));
      const modeloEq = (modelos.find(m => m.equipoId === eq.id) || {}).nombre || '';
      return {
        familia:   eq.familia,
        zona:      eq.zona,
        equipo:    eq.nombre,
        modelo:    modeloEq,
        recambios: recambiosEq.length ? recambiosEq : [{ nombre: 'Sin recambio', cantidad: 0 }]
      };
    });

    // Persistir localStorage
    guardarEquiposDb();
    autoBackupEquipos();

    // Persistir Firebase — solo las claves de equiposDb, sin tocar edarData
    await realDb.ref(`instalaciones/${INST()}/equiposDb`).set(window.equiposDb);
    await realDb.ref(`instalaciones/${INST()}/stock`).set(window.equiposDb.equiposGuardados);

    // Refrescar UI
    actualizarListaEquipos();
    actualizarDatalistEquipos();
    updateStockIcon();

    const resumen = {
      familias: familias.length, zonas: zonas.length,
      equipos: equipos.length, modelos: modelos.length, recambios: recambios.length
    };
    console.log('Importación CSV completada', resumen);
    alert('CSV importado correctamente\n' +
      'Equipos: ' + equipos.length + ' | Familias: ' + familias.length +
      ' | Zonas: ' + zonas.length + ' | Recambios: ' + recambios.length);

  } catch (e) {
    console.error('importarCSVEquipos error:', e);
    alert('Error al importar CSV: ' + e.message);
  }
}


// Backup automático en localStorage — máx 1 copia (key fija, no acumula)
function autoBackupEquipos() {
  try {
    const copia = {
      fecha: new Date().toISOString(),
      data:  JSON.parse(JSON.stringify(window.equiposDb))
    };
    localStorage.setItem('backup_equipos_auto', JSON.stringify(copia));
    console.log('[autoBackup] backup_equipos_auto guardado');
  } catch (e) {
    console.warn('[autoBackup] error:', e.message);
  }
}

// Restaura biblioteca desde el backup automático local
function restaurarBackupEquiposLocal() {
  const raw = localStorage.getItem('backup_equipos_auto');
  if (!raw) { alert('No hay backup automático guardado'); return; }
  try {
    const copia = JSON.parse(raw);
    if (!confirm('Restaurar backup del ' + (copia.fecha ? copia.fecha.split('T')[0] : '?') + '?')) return;
    Object.assign(window.equiposDb, copia.data);
    guardarEquiposDb();
    actualizarListaEquipos();
    actualizarDatalistEquipos();
    updateStockIcon();
    alert('Backup local restaurado correctamente');
  } catch (e) {
    alert('Error al restaurar backup: ' + e.message);
  }
}

// Las ejecuciones de los mantenimientos periódicos se leen de m.historial (completo y sin tope) y ya no se copian a
// historialEquipos, para no duplicarlas (ya aparecen en la ficha y en la exportación). Si hiciera falta volver al comportamiento
// anterior (copiarlas también), basta con poner esto en true.
const HISTORIAL_PERIODICOS_EN_EQUIPO = false;

// Tipos de historial unificados para mostrar y exportar (en los datos se conservan los valores originales)
function _tipoHistLabel(t) {
  const k = _histNorm(t).replace(/[^a-z]/g, '');
  const m = { mantenimiento: 'Mantenimiento', preventivo: 'Mantenimiento', tarea: 'Mantenimiento', correctivo: 'Correctivo', averia: 'Correctivo', averiaantigua: 'Correctivo', modificativo: 'Modificativo', parte: 'Parte de trabajo', partetrabajo: 'Parte de trabajo', tareaoperativa: 'Tarea operativa' };
  if (Object.prototype.hasOwnProperty.call(m, k)) return m[k];
  return (typeof ORIGEN_LABELS_HIST !== 'undefined' && ORIGEN_LABELS_HIST[t]) || String(t == null ? '' : t);
}

// Nombre actual del equipo y los que tuvo antes (nombresAnteriores), para hallar su historial aunque se haya renombrado.
// Un nombre anterior que hoy pertenece a OTRO equipo se descarta, para no mezclar historiales.
function _nombresDeEquipo(nombre) {
  const out = [String(nombre || '').trim()].filter(Boolean), k = _histNorm(nombre);
  const lista = (window.equiposDb && window.equiposDb.equiposGuardados) || [];
  const eq = lista.find(e => e && _histNorm(e.equipo) === k);
  if (eq && Array.isArray(eq.nombresAnteriores)) eq.nombresAnteriores.forEach(n => {
    const kn = _histNorm(n);
    if (!kn || out.some(o => _histNorm(o) === kn) || lista.some(e => e && e !== eq && _histNorm(e.equipo) === kn)) return;
    out.push(n);
  });
  return out;
}

// Historial completo de un equipo para exportar: ejecuciones de sus mantenimientos periódicos (m.historial, sin tope)
// más historialEquipos (sin tope) sin duplicados. Devuelve [{ fecha, descripcion, tipo, operario, detalle }]
function _historialExportable(nombre) {
  const nombres = _nombresDeEquipo(nombre), ks = nombres.map(n => _histNorm(n)), out = [], visto = {};
  const clave = (f, d) => (f || '') + '|' + _histNorm(d);
  (db.mantenimientosPeriodicos || []).forEach(m => {
    if (!m || ks.indexOf(_histNorm(m.equipo)) < 0) return;
    (Array.isArray(m.historial) ? m.historial : []).forEach(h => {
      if (!h) return;
      const fecha = h.fechaEjecucion || h.fecha || '', desc = m.accion || h.obs || '', det = [];
      if (h.fechaProgramada) det.push('Programada: ' + h.fechaProgramada + (typeof h.diasDesviacion === 'number' && h.diasDesviacion ? ' (' + (h.diasDesviacion > 0 ? '+' : '') + h.diasDesviacion + ' d)' : ''));
      if (h.observaciones || h.obs) det.push(h.observaciones || h.obs);
      const quien = Array.isArray(h.participantes) && h.participantes.length ? h.participantes.join(', ') : (h.operario || h.nombre || h.cerradoPorNombre || '');
      out.push({ fecha, descripcion: desc, tipo: 'mantenimiento', operario: quien, detalle: det.join(' · ') });
      visto[clave(fecha, desc)] = true;
    });
  });
  const refs = new Set();
  nombres.forEach(n => _historialDeEquipo(n).forEach(e => {
    if (!e || refs.has(e) || visto[clave(e.fecha, e.descripcion)]) return;
    refs.add(e);
    out.push({ fecha: e.fecha || '', descripcion: e.descripcion || '', tipo: e.tipo || '', operario: e.operario || '', detalle: '' });
  }));
  return out;
}

async function exportarHistorialEquipo(nombreEquipo) {
  var lista = _historialExportable(nombreEquipo).map(function(e) {
    return { fecha: e.fecha || '', descripcion: e.descripcion || '', tipo: _tipoHistLabel(e.tipo), operario: e.operario || '', detalle: e.detalle || '' };
  });
  // Actuaciones anteriores que solo quedaron en historialTrabajos (una lectura de ~20 KB, solo al pulsar)
  try {
    if (INST() !== 'default') {
      var snap = await realDb.ref('instalaciones/' + INST() + '/historialTrabajos').once('value');
      var ks = _nombresDeEquipo(nombreEquipo).map(function(n) { return _histNorm(n); }), visto = {};
      lista.forEach(function(e) { visto[e.fecha + '|' + _histNorm(e.descripcion)] = true; });
      snap.forEach(function(ch) {
        var v = ch.val() || {};
        if (ks.indexOf(_histNorm(v.equipo)) < 0) return;
        var clave = (v.fecha || '') + '|' + _histNorm(v.descripcion);
        if (visto[clave]) return;
        visto[clave] = true;
        lista.push({ fecha: v.fecha || '', descripcion: v.descripcion || '', tipo: _tipoHistLabel(v.origen), operario: v.nombre || '' });
      });
    }
  } catch (e) { console.warn('exportarHistorialEquipo: historialTrabajos no disponible', e); }
  lista.sort(function(a, b) { return String(b.fecha).localeCompare(String(a.fecha)); });
  if (!lista.length) { alert('No hay historial registrado para este equipo'); return; }
  var lineas = ['fecha,equipo,descripcion,tipo,operario,detalle'];
  for (var i = 0; i < lista.length; i++) {
    var e2 = lista[i];
    var cols = [e2.fecha, nombreEquipo, e2.descripcion, e2.tipo, e2.operario, e2.detalle || ''];
    lineas.push(cols.map(function(v) { return '"' + String(v).replace(/"/g, '""') + '"'; }).join(','));
  }
  var blob = new Blob(['\uFEFF' + lineas.join('\n')], { type: 'text/csv;charset=utf-8;' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a'); a.href = url; a.download = 'historial_' + nombreEquipo.replace(/[^a-z0-9]/gi, '_') + '.csv'; a.click();
  URL.revokeObjectURL(url);
}
window.exportarHistorialEquipo = exportarHistorialEquipo;

/* =============================================================================
   14. AUTOCOMPLETE
============================================================================= */

// ── Historial de equipos ────────────────────────────────────────────────────

// Búsqueda tolerante: mayúsculas, tildes, espacios y guiones (– — -) no distinguen
function _histNorm(s) {
  return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\s+/g, ' ').trim().toLowerCase();
}
// Clave válida en Firebase (no admite . $ # [ ] /)
function _histClave(nombre) { return String(nombre || '').trim().replace(/[.$#\[\]\/]/g, '_'); }
// Historial de un equipo (más reciente primero), tanto si se guardó como lista o como objeto
function _historialDeEquipo(nombre) {
  const mapa = db.historialEquipos || {};
  const k1 = _histNorm(nombre), k2 = _histNorm(_histClave(nombre));
  if (!k1) return [];
  let out = [];
  Object.keys(mapa).forEach(function(clave) {
    const kc = _histNorm(clave);
    if (kc !== k1 && kc !== k2) return;
    const v = mapa[clave];
    out = out.concat(Array.isArray(v) ? v : Object.values(v || {}));
  });
  return out.filter(Boolean).sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
}

// Renombrado de equipo: cuántos registros se actualizarán (para avisar antes de confirmar)
function _resumenRenombrado(viejo) {
  const kv = _histNorm(viejo), c = a => (Array.isArray(a) ? a : []).filter(x => x && _histNorm(x.equipo) === kv).length;
  return { mant: c(db.mantenimientosPeriodicos), partes: c(db.workOrders) + c(db.workOrdersAverias) + c(db.workOrdersTareas), hist: _historialDeEquipo(viejo).length };
}

// Renombrado en cascada: mantiene unidos plan, partes, averías, tareas e historial bajo el nombre nuevo.
// Cada nodo se actualiza por separado; si uno falla se deshace en memoria y se devuelve en errores.
async function _renombrarEquipoEnCascada(viejo, nuevo) {
  const out = { errores: [] };
  const kv = _histNorm(viejo);
  if (!kv || !String(nuevo || '').trim() || viejo === nuevo) return out;
  const base = `instalaciones/${INST()}`;
  const nodos = [['mantenimientosPeriodicos', 'mantenimientos periódicos'], ['workOrders', 'partes'], ['workOrdersAverias', 'averías'], ['workOrdersTareas', 'tareas']];
  for (const [nodo, etiqueta] of nodos) {
    const arr = db[nodo]; if (!Array.isArray(arr)) continue;
    const tocados = arr.filter(x => x && _histNorm(x.equipo) === kv);
    if (!tocados.length) continue;
    const previos = tocados.map(x => x.equipo);
    tocados.forEach(x => { x.equipo = nuevo; });
    try { await realDb.ref(`${base}/${nodo}`).set(arr); }
    catch (e) { tocados.forEach((x, i) => { x.equipo = previos[i]; }); out.errores.push(etiqueta); console.warn('renombrar equipo: ' + nodo, e); }
  }
  if (kv !== _histNorm(nuevo)) {                                    // el historial va por nombre: se mueve a la clave nueva
    try {
      const mapa = db.historialEquipos || {}, k2 = _histNorm(_histClave(viejo)), kn = _histNorm(nuevo), kn2 = _histNorm(_histClave(nuevo));
      const origen = Object.keys(mapa).filter(c => { const k = _histNorm(c); return k === kv || k === k2; });
      const previo = Object.keys(mapa).find(c => { const k = _histNorm(c); return k === kn || k === kn2; });
      if (origen.length) {
        const destino = previo || _histClave(nuevo), lista = [];
        origen.concat(previo && !origen.includes(previo) ? [previo] : []).forEach(c => { const v = mapa[c]; (Array.isArray(v) ? v : Object.values(v || {})).forEach(e => { if (e) lista.push(e); }); });
        lista.sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
        const upd = {}; upd[destino] = lista; origen.forEach(c => { if (c !== destino) upd[c] = null; });
        await realDb.ref(`${base}/historialEquipos`).update(upd);
        origen.forEach(c => { if (c !== destino) delete mapa[c]; });
        mapa[destino] = lista; db.historialEquipos = mapa;
      }
    } catch (e) { out.errores.push('historial'); console.warn('renombrar equipo: historial', e); }
  }
  try { localStorage.setItem(LS_KEY_APP, JSON.stringify(db)); } catch (e) { /* sin espacio local: no es crítico */ }
  return out;
}

// Guarda una intervención en el historial del equipo: escribe solo el nodo de ese equipo (<1 KB)
async function _guardarHistorialEquipo(nombreEquipo, entrada) {
  nombreEquipo = String(nombreEquipo || '').trim();
  if (!nombreEquipo) return;
  if (!db.historialEquipos) db.historialEquipos = {};
  let operario = (entrada && entrada.operario) || '';
  if (!operario) { try { operario = _sesionAutor().nombre || ''; } catch (e) {} }
  const limpia = {
    fecha:       (entrada && entrada.fecha) || _hoyISO(),
    descripcion: (entrada && entrada.descripcion) || '',
    tipo:        (entrada && entrada.tipo) || '',
    operario:    operario
  };
  const k = _histNorm(nombreEquipo);
  const clave = Object.keys(db.historialEquipos).find(c => _histNorm(c) === k) || _histClave(nombreEquipo);
  try {
    const res = await realDb.ref(`instalaciones/${INST()}/historialEquipos/${clave}`).transaction(function(actual) {
      const lista = Array.isArray(actual) ? actual.slice() : Object.values(actual || {});
      lista.unshift(limpia);                 // más reciente primero; sin tope: no se descarta ninguna actuación
      return lista;
    });
    const v = res && res.snapshot ? res.snapshot.val() : null;
    db.historialEquipos[clave] = Array.isArray(v) ? v : Object.values(v || {});
    localStorage.setItem(LS_KEY_APP, JSON.stringify(db));
  } catch (e) { console.warn('historialEquipos sync error:', e); }
}

// Muestra las últimas 3 intervenciones bajo el input indicado
function _mostrarHistorialEquipo(nombreEquipo, inputEl) {
  const prev = inputEl.parentElement.querySelector('.eq-historial-panel');
  if (prev) prev.remove();
  if (!nombreEquipo) return;
  const entries = _historialExportable(nombreEquipo).sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || ''))).slice(0, 4);
  if (!entries.length) return;
  const panel = document.createElement('div');
  panel.className = 'eq-historial-panel';
  panel.innerHTML = '<p class="eq-historial-title">Últimas intervenciones:</p>' +
    entries.map(e =>
      `<div class="eq-historial-entry">
        <span class="eq-historial-fecha">${_h(e.fecha || '')}</span>
        <span>${_h(e.descripcion) || ''}</span>
      </div>`
    ).join('');
  inputEl.parentElement.appendChild(panel);
}

// Activa autorrelleno + historial en un input de equipo
function _activarEquipoInput(inputId) {
  const input = document.getElementById(inputId);
  if (!input || input.dataset.equipoHistInit) return;
  input.dataset.equipoHistInit = 'true';
  input.addEventListener('change', function() {
    const nombre = this.value.trim();
    if (!nombre) return;
    // Autorrelleno familia/ubicacion desde db.equipos si el equipo es objeto
    const eq = (db.equipos || []).find(e =>
      e && (typeof e === 'object' ? e.nombre === nombre : e === nombre)
    );
    if (eq && typeof eq === 'object') {
      const famEl = document.getElementById('equiposFamilia');
      const ubEl  = document.getElementById('equiposUbicacion');
      if (famEl && eq.familia) famEl.value = eq.familia;
      if (ubEl  && eq.ubicacion) ubEl.value = eq.ubicacion;
    }
    _mostrarHistorialEquipo(nombre, this);
  });
}

// Puebla el datalist compartido con todos los equipos de equiposGuardados
function actualizarDatalistEquipos() {
  const dl = document.getElementById('datalist-equipos');
  if (!dl) return;
  dl.innerHTML = '';

  const equiposDb = window.equiposDb;
  // Si tenemos estructura jerárquica (equipos con zona/familia/orden), usarla
  if (equiposDb.equipos && equiposDb.equipos.length) {
    // Construir mapa zona → { orden, familias: { nombre → { orden, equipos[] } } }
    const zonaMap = new Map();
    equiposDb.equipos.forEach(eq => {
      const zona     = eq.zona     || '';
      const familia  = eq.familia  || '';
      const nombre   = eq.nombre   || eq.equipo || '';
      const ordZona  = parseFloat(eq.ordenZona  || eq.orden || 0);
      const ordFam   = parseFloat(eq.ordenFamilia || 0);
      const ordEq    = parseFloat(eq.ordenEquipo || 0);
      if (!nombre) return;
      if (!zonaMap.has(zona)) zonaMap.set(zona, { orden: ordZona, familias: new Map() });
      const zonaEntry = zonaMap.get(zona);
      if (!zonaEntry.familias.has(familia)) zonaEntry.familias.set(familia, { orden: ordFam, equipos: [] });
      zonaEntry.familias.get(familia).equipos.push({ nombre, orden: ordEq });
    });

    // Ordenar zonas → familias → equipos
    const zonasOrdenadas = [...zonaMap.entries()].sort((a,b) => a[1].orden - b[1].orden || a[0].localeCompare(b[0]));
    zonasOrdenadas.forEach(([zona, zonaData]) => {
      const famsOrdenadas = [...zonaData.familias.entries()].sort((a,b) => a[1].orden - b[1].orden || a[0].localeCompare(b[0]));
      famsOrdenadas.forEach(([familia, famData]) => {
        const eqsOrdenados = famData.equipos.sort((a,b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre));
        eqsOrdenados.forEach(eq => {
          const opt = document.createElement('option');
          opt.value = eq.nombre;
          // Label con zona y familia para orientación visual en el datalist
          opt.label = (zona ? zona + (familia ? ' › ' + familia : '') + ' › ' : '') + eq.nombre;
          dl.appendChild(opt);
        });
      });
    });
  } else {
    // Fallback: lista plana desde equiposGuardados
    const nombres = [...new Set(
      (equiposDb.equiposGuardados || []).filter(e => e && e.equipo).map(e => e.equipo)
    )].sort();
    nombres.forEach(nombre => {
      const opt = document.createElement('option');
      opt.value = nombre;
      dl.appendChild(opt);
    });
  }
}

// Construye un <select> con <optgroup> jerárquicos en el elemento indicado
function poblarSelectEquiposJerarquico(selectEl) {
  if (!selectEl) return;
  const valorActual = selectEl.value;
  selectEl.innerHTML = '<option value="">-- Seleccionar equipo --</option>';

  const equiposDb = window.equiposDb;
  if (!equiposDb || (!equiposDb.equipos || !equiposDb.equipos.length)) {
    // Fallback plano
    (equiposDb.equiposGuardados || []).filter(e => e && e.equipo).forEach(e => {
      const opt = document.createElement('option');
      opt.value = opt.textContent = e.equipo;
      selectEl.appendChild(opt);
    });
  } else {
    const zonaMap = new Map();
    equiposDb.equipos.forEach(eq => {
      const zona    = eq.zona    || '';
      const familia = eq.familia || '';
      const nombre  = eq.nombre  || eq.equipo || '';
      if (!nombre) return;
      const key = zona + (familia ? ' — ' + familia : '');
      if (!zonaMap.has(key)) zonaMap.set(key, { ordenZona: parseFloat(eq.ordenZona || 0), ordenFam: parseFloat(eq.ordenFamilia || 0), equipos: [] });
      zonaMap.get(key).equipos.push({ nombre, orden: parseFloat(eq.ordenEquipo || 0) });
    });

    const grupos = [...zonaMap.entries()].sort((a,b) => a[1].ordenZona - b[1].ordenZona || a[1].ordenFam - b[1].ordenFam || a[0].localeCompare(b[0]));
    grupos.forEach(([label, data]) => {
      const og = document.createElement('optgroup');
      og.label = label;
      data.equipos.sort((a,b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre)).forEach(eq => {
        const opt = document.createElement('option');
        opt.value = opt.textContent = eq.nombre;
        og.appendChild(opt);
      });
      selectEl.appendChild(og);
    });
  }

  // Restaurar selección previa si sigue existiendo
  if (valorActual) selectEl.value = valorActual;
}

function setupAutocomplete() {
  actualizarDatalistEquipos();
  [
    'workOrderEquipo','equipoPeriodicidad','correctivoEquipo','equipoModificativo',
    'incidenciaEquipo','rutinaEquipo','preventivoEquipo'
  ].forEach(_activarEquipoInput);
}


/* =============================================================================
   SELECTOR JERÁRQUICO DE EQUIPOS (POPUP)
   Mantiene el input+datalist original intacto.
   El botón "🔍 Buscar" abre un popup guiado Zona → Familia → Equipo.
   Al seleccionar, rellena el input original y cierra el popup.
============================================================================= */

const equipoPicker = (() => {
  let _targetId = null;    // ID del input a rellenar
  let _paso     = 'zona';  // 'zona' | 'familia' | 'equipo'
  let _zona     = null;
  let _familia  = null;

  function _getEquipos() {
    const base = (window.equiposDb && window.equiposDb.equipos) ? [...window.equiposDb.equipos] : [];
    const guardados = (window.equiposDb && window.equiposDb.equiposGuardados || [])
      .filter(e => e && e.equipo)
      .map(e => ({ nombre: e.equipo, familia: e.familia || 'Sin familia', zona: e.zona || 'Sin zona', ordenFamilia: 0, ordenZona: 0, ordenEquipo: 0 }));

    // Fusionar: añadir de equiposGuardados solo los que no existan ya en base por nombre
    guardados.forEach(g => {
      if (!base.find(b => b.nombre === g.nombre)) base.push(g);
    });

    return base;
  }

  function _modal()       { return document.getElementById('equipoPickerModal');      }
  function _lista()       { return document.getElementById('equipoPickerLista');       }
  function _titulo()      { return document.getElementById('equipoPickerTitulo');      }
  function _breadcrumb()  { return document.getElementById('equipoPickerBreadcrumb'); }
  function _btnAtras()    { return document.getElementById('equipoPickerAtras');       }

  function _renderItems(items) {
    const lista = _lista();
    lista.innerHTML = '';
    items.forEach(item => {
      const btn = document.createElement('button');
      btn.className = 'button';
      btn.style.cssText = 'text-align:left;width:100%;padding:10px 14px;font-size:0.9rem';
      btn.textContent = item.label;
      btn.onclick = () => item.action();
      lista.appendChild(btn);
    });
  }

  
  function _showZonasDeFamilia(familia) {
    _paso = 'zona'; _familia = familia;
    _titulo().textContent = 'Seleccionar zona';
    _breadcrumb().textContent = familia;
    _btnAtras().style.display = '';

    const zonas = new Map();
    _getEquipos().filter(eq => eq && eq.familia === familia).forEach(eq => {
      if (eq.zona && !zonas.has(eq.zona))
        zonas.set(eq.zona, parseFloat(eq.ordenZona || 0));
    });

    const items = [...zonas.entries()]
      .sort((a,b) => a[1]-b[1] || a[0].localeCompare(b[0], undefined, { numeric: true, sensitivity: 'base' }))
      .map(([zona]) => ({ label: '📍 ' + zona, action: () => _showEquipos(zona, familia) }));

    _renderItems(items);
  }

  function _showFamilias(zona) {
    _paso = 'familia'; _zona = zona || null;
    _titulo().textContent = 'Seleccionar familia';
    _breadcrumb().textContent = '';
    _btnAtras().style.display = 'none';  // first step, no back

    const familias = new Map();
    const equipos = zona
      ? _getEquipos().filter(eq => eq && eq.zona === zona)
      : _getEquipos();
    equipos.forEach(eq => {
      if (eq && eq.familia && !familias.has(eq.familia))
        familias.set(eq.familia, parseFloat(eq.ordenFamilia || 0));
    });

    const items = [...familias.entries()]
      .sort((a,b) => a[1]-b[1] || a[0].localeCompare(b[0], undefined, { numeric: true, sensitivity: 'base' }))
      .map(([familia]) => ({ label: '📂 ' + familia, action: () => _showZonasDeFamilia(familia) }));

    _renderItems(items);
  }

  function _showEquipos(zona, familia) {
    _paso = 'equipo'; _familia = familia;
    _titulo().textContent = 'Seleccionar equipo';
    _breadcrumb().textContent = zona + ' › ' + familia;
    _btnAtras().style.display = '';

    const equipos = _getEquipos()
      .filter(eq => eq && eq.zona === zona && eq.familia === familia)
      .sort((a,b) => parseFloat(a.ordenEquipo||0)-parseFloat(b.ordenEquipo||0) || (a.nombre||'').localeCompare(b.nombre||''));

    const items = equipos.map(eq => ({
      label: '⚙️ ' + (eq.nombre || eq.equipo || ''),
      action: () => _seleccionar(eq.nombre || eq.equipo || '')
    }));

    _renderItems(items);
  }

  function _seleccionar(nombre) {
    const input = document.getElementById(_targetId);
    if (input) {
      input.value = nombre;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
    cerrar();
  }

  function abrir(targetId) {
    _targetId = targetId;
    const modal = _modal();
    modal.style.display = 'flex';
    _showFamilias();
  }

  function cerrar() {
    _modal().style.display = 'none';
  }

  function atras() {
    if (_paso === 'equipo') _showZonasDeFamilia(_familia);
    else if (_paso === 'zona') _showFamilias();
  }

  return { abrir, cerrar, atras };
})();

window.equipoPicker = equipoPicker;

/* =============================================================================
   GESTIÓN DE INSTALACIONES
   - Lista en Firebase: instalaciones/{id}/meta { nombre, creadaEn }
   - Selección activa en localStorage('instalacionActiva')
   - Cualquier usuario puede cambiar de instalación
============================================================================= */

// Carga la lista de instalaciones desde Firebase y pinta el selector
// ── Sesión de instalación ────────────────────────────────────────────────────
// Sesión de instalación persistente en localStorage (admin nunca necesita PIN)
function _sesionActiva(instId) {
  const user = auth.currentUser;
  // Admin autenticado: acceso libre a cualquier instalación sin PIN
  const rol = localStorage.getItem('usuarioRol');
  if (user && !user.isAnonymous && rol === 'admin') return true;
  // Cualquier usuario con sesión iniciada (el acceso real lo controlan las reglas de Firebase)
  return !!(localStorage.getItem('usuarioUid') || (user && !user.isAnonymous));
}
function _guardarSesion(instId) {
  localStorage.setItem('sesion_pin_' + instId, 'ok');
}
function cerrarSesion() {
  const id = localStorage.getItem('instalacionActiva');
  // NO borramos sesion_pin_* al cerrar sesión normal — el PIN sigue válido en el dispositivo
  localStorage.removeItem('instalacionActiva');
  localStorage.removeItem(LS_KEY_APP);
  localStorage.removeItem(LS_KEY_EQUIPOS);
  localStorage.removeItem('usuarioUid');
  localStorage.removeItem('usuarioRol');
  localStorage.removeItem('usuarioNombre');
  localStorage.removeItem('usuarioEmail');
  window.location.reload();
}

// Índice ligero de instalaciones: instalacionesMeta/{id} = {nombre, creadaEn}.
// Evita descargar las instalaciones enteras solo para listar nombres. Si el índice no
// existe todavía (o las reglas aún no están publicadas) lee instalaciones una vez y, si
// el usuario es admin, crea el índice. Para reconstruirlo: borrar el nodo instalacionesMeta.
async function _instalacionesMeta() {
  try {
    const s = await realDb.ref('instalacionesMeta').once('value');
    const v = s.val();
    if (v && Object.keys(v).length) return v;
  } catch (e) { console.warn('instalacionesMeta:', e.message); }
  const snap = await realDb.ref('instalaciones').once('value');
  const data = snap.val() || {};
  const out = {};
  Object.keys(data).forEach(k => {
    if (data[k] && data[k].meta) out[k] = { nombre: data[k].meta.nombre || k, creadaEn: data[k].meta.creadaEn || '' };
  });
  if (localStorage.getItem('usuarioRol') === 'admin' && Object.keys(out).length) {
    Object.keys(out).forEach(k => {
      realDb.ref('instalacionesMeta/' + k).set(out[k]).catch(e => console.warn('Índice instalaciones:', e.message));
    });
  }
  return out;
}

async function cargarInstalaciones() {
  const contenedor = document.getElementById('listaInstalaciones');
  const enterBtn   = document.getElementById('enterBtn');
  if (!contenedor) return;

  try {
    const _idx = await _instalacionesMeta();
    const data = {};
    Object.keys(_idx).forEach(k => { data[k] = { meta: _idx[k] }; });
    let ids   = Object.keys(data).filter(k => data[k] && data[k].meta);

    if (!ids.length) {
      contenedor.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem">Sin instalaciones configuradas.<br>Acceso directo disponible.</p>';
      if (enterBtn) enterBtn.disabled = false;  // allow direct entry
      return;
    }

    ids.sort((a,b) => (data[a].meta.creadaEn || '').localeCompare(data[b].meta.creadaEn || ''));

    // Fase 3: filtrar instalaciones por usuario autenticado
    const _userAuth = auth.currentUser;
    if (_userAuth && !_userAuth.isAnonymous) {
      const _perfilSnap = await realDb.ref('usuarios/' + _userAuth.uid).once('value');
      const _perfil = _perfilSnap.val();
      if (_perfil && _perfil.rol !== 'admin') {
        const asignadas = Array.isArray(_perfil.instalaciones) ? _perfil.instalaciones
                        : Array.isArray(_perfil.Instalaciones) ? _perfil.Instalaciones
                        : [];
        ids = ids.filter(id => asignadas.includes(id));
        if (!ids.length) {
          contenedor.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem">Sin instalaciones asignadas.<br>Contacta con el administrador.</p>';
          return;
        }
      }
    }

    // Solo las 3 listas necesarias para el aviso de «trabajo pendiente» (sin stock, equipos, historial...)
    const _lista = v => !v ? [] : (Array.isArray(v) ? v : Object.values(v));
    await Promise.all(ids.map(async id => {
      try {
        const [m, a, t] = await Promise.all(['mantenimientosPeriodicos', 'workOrdersAverias', 'workOrdersTareas']
          .map(n => realDb.ref(`instalaciones/${id}/${n}`).once('value')));
        data[id].mantenimientosPeriodicos = _lista(m.val());
        data[id].workOrdersAverias = _lista(a.val());
        data[id].workOrdersTareas  = _lista(t.val());
      } catch (e) { console.warn('Pendientes de', id, e.message); }
    }));

    contenedor.innerHTML = '';
    const activa = localStorage.getItem('instalacionActiva') || '';

    // Ocultar formulario login y mostrar panel instalaciones
    const panelBot  = document.getElementById('panelBotonesAcceso');
    const panelLogin = document.getElementById('loginEmailPanel');
    const panelInst = document.getElementById('panelInstalaciones');
    const nombreEl  = document.getElementById('loginUsuarioNombre');
    if (panelBot)   panelBot.style.display   = 'none';
    if (panelLogin) panelLogin.style.display  = 'none';
    if (panelInst)  panelInst.style.display   = 'flex';
    if (nombreEl) {
      const n = localStorage.getItem('usuarioNombre') || '';
      if (n) nombreEl.textContent = '✓ ' + n;

      // Mostrar botón admin y botones protegidos solo si rol admin
    const esAdmin = localStorage.getItem('usuarioRol') === 'admin';
    const adminBtn = document.getElementById('adminBtn');
    const workOrderBtn = document.getElementById('workOrderBtn');
    const equiposBtn = document.getElementById('equiposBtn');
    if (adminBtn)      adminBtn.style.display      = esAdmin ? '' : 'none';
    if (workOrderBtn)  workOrderBtn.style.display   = esAdmin ? '' : 'none';
    if (equiposBtn)    equiposBtn.style.display      = (esAdmin || puede('equipos')) ? '' : 'none';
    document.body.classList.toggle('sin-gestion-almacen', !puede('almacen'));
    const cerrarBtn = document.getElementById('cerrarSesionBtn');
    if (cerrarBtn) cerrarBtn.style.display = '';
    actualizarBadgeNotificaciones();
    }

    ids.forEach(id => {
      const nombre   = data[id].meta.nombre || id;
      const sesionOk = _sesionActiva(id);
      const esActiva = id === activa && sesionOk;
      const pendiente = _instalacionTienePendientes(data[id]);
      const card     = document.createElement('div');
      card.className = 'inst-card' + (esActiva ? ' inst-card--activa' : '');
      card.innerHTML = `
        <div class="inst-card__icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" width="28" height="28">
            <rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/>
            <line x1="12" y1="12" x2="12" y2="16"/><line x1="10" y1="14" x2="14" y2="14"/>
          </svg>
        </div>
        <div class="inst-card__info">
          <span class="inst-card__nombre" style="${pendiente ? 'color:var(--red)' : ''}">${pendiente ? '⚠️ ' : ''}${_h(nombre)}</span>
          <span class="inst-card__estado">${esActiva ? '✓ Sesión activa' : 'Pulsa para acceder'}${pendiente ? ' · Trabajo pendiente' : ''}</span>
        </div>
        <div class="inst-card__arrow">›</div>`;
      card.onclick = () => seleccionarInstalacion(id, data[id].meta);
      contenedor.appendChild(card);
    });

    // Si hay sesión activa válida, habilitar Entrar
    if (activa && ids.includes(activa) && _sesionActiva(activa)) {
      if (enterBtn) enterBtn.disabled = false;
      _actualizarTituloInstalacion(data[activa].meta.nombre || activa);
    } else {
      if (enterBtn) enterBtn.disabled = true;
    }

  } catch(e) {
    console.error('cargarInstalaciones error:', e);
    contenedor.innerHTML = '<p style="color:var(--red)">Error al cargar instalaciones</p>';
  }
}

async function seleccionarInstalacion(id, meta) {
  const nombre = meta.nombre || id;

  // Cerrar sesión de la instalación anterior (si es distinta)
  const anterior = localStorage.getItem('instalacionActiva');
  if (anterior && anterior !== id) {
    sessionStorage.removeItem('sesion_' + anterior);
  }

  // Si ya hay sesión activa para esta instalación, solo seleccionarla
  if (_sesionActiva(id)) {
    localStorage.setItem('instalacionActiva', id);
    window.location.reload();
    return;
  }

  // Sin contraseña de instalación: el acceso lo controlan la cuenta y las reglas de Firebase
  _guardarSesion(id);
  localStorage.setItem('instalacionActiva', id);
  window.location.reload();
}

async function crearInstalacion() {
  // Solo admin puede crear instalaciones
  if (!(await verificarPin())) { alert('Solo los administradores pueden crear instalaciones'); return; }

  const input  = document.getElementById('nuevaInstalacionNombre');
  const nombre = (input ? input.value : '').trim();
  if (!nombre) { alert('Escribe un nombre para la instalación'); return; }


  const id = nombre.toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '-')
    .replace(/-+/g, '-').replace(/^-|-$/g, '');

  if (!id) { alert('Nombre no válido'); return; }

  try {
    const snap = await realDb.ref(`instalaciones/${id}/meta`).once('value');
    if (snap.val()) { alert('Ya existe una instalación con ese nombre'); return; }

    const _creadaEn = new Date().toISOString();
    await realDb.ref(`instalaciones/${id}/meta`).set({
      nombre,
      creadaEn: _creadaEn
    });
    try { await realDb.ref(`instalacionesMeta/${id}`).set({ nombre, creadaEn: _creadaEn }); }
    catch (e) { console.warn('No se pudo actualizar el índice de instalaciones:', e.message); }

    if (input) input.value = '';
    alert(`Instalación "${nombre}" creada correctamente`);
    // Recargar lista si estamos en adminScreen
    const adminLista = document.getElementById('listaInstalacionesAdmin');
    if (adminLista) cargarInstalacionesAdmin();
  } catch(e) {
    alert('Error al crear instalación: ' + e.message);
  }
}

// Lista de instalaciones para pantalla admin
async function cargarInstalacionesAdmin() {
  const contenedor = document.getElementById('listaInstalacionesAdmin');
  if (!contenedor) return;
  try {
    const _idx = await _instalacionesMeta();
    const data = {};
    Object.keys(_idx).forEach(k => { data[k] = { meta: _idx[k] }; });
    let ids   = Object.keys(data).filter(k => data[k] && data[k].meta);
    if (!ids.length) { contenedor.innerHTML = '<p style="color:var(--text-muted)">Sin instalaciones</p>'; return; }
    ids.sort((a,b) => (data[a].meta.creadaEn||'').localeCompare(data[b].meta.creadaEn||''));
    contenedor.innerHTML = ids.map(id =>
      `<div style="padding:8px 0;border-bottom:1px solid var(--border)">
        <strong>${_h(data[id].meta.nombre || id)}</strong>
        <span style="font-size:0.75rem;color:var(--text-muted);margin-left:8px">${id}</span>
      </div>`
    ).join('');
  } catch(e) { contenedor.innerHTML = '<p style="color:var(--red)">Error</p>'; }
}

function _actualizarTituloInstalacion(nombre) {
  const titulo = document.getElementById('mainTitleInstalacion');
  if (titulo) titulo.textContent = nombre || 'EDAR';
  // También actualizar título de menú si existe
  const menuTitle = document.querySelector('#menuScreen .title');
  if (menuTitle) menuTitle.textContent = nombre || 'Menú';
}

window.cargarInstalaciones       = cargarInstalaciones;
window.seleccionarInstalacion    = seleccionarInstalacion;
window.crearInstalacion          = crearInstalacion;
window.cargarInstalacionesAdmin  = cargarInstalacionesAdmin;
window.cerrarSesion              = cerrarSesion;

// ── Fase 4: gestión de usuarios desde panel admin ────────────────────────────

async function cargarUsuariosAdmin() {
  const contenedor = document.getElementById('listaUsuariosAdmin');
  if (!contenedor) return;
  contenedor.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem">Cargando...</p>';
  try {
    const [snapUsuarios, _idx] = await Promise.all([
      realDb.ref('usuarios').once('value'),
      _instalacionesMeta()
    ]);
    const usuarios     = snapUsuarios.val() || {};
    const instalaciones = {};
    Object.keys(_idx).forEach(k => { instalaciones[k] = { meta: _idx[k] }; });
    const instIds      = Object.keys(instalaciones).filter(k => instalaciones[k] && instalaciones[k].meta);

    if (!Object.keys(usuarios).length) {
      contenedor.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem">Sin usuarios registrados</p>';
      return;
    }

    contenedor.innerHTML = '';
    Object.entries(usuarios).forEach(([uid, u]) => {
      const div = document.createElement('div');
      div.style.cssText = 'padding:10px 0;border-bottom:1px solid var(--border)';
      const estadoColor = u.estado === 'activo' ? 'var(--green)' : u.estado === 'pendiente' ? 'orange' : 'var(--red)';
      const instOpts = instIds.map(id =>
        `<option value="${id}" ${(u.instalaciones||[]).includes(id) ? 'selected' : ''}>${_h(instalaciones[id].meta.nombre || id)}</option>`
      ).join('');
      div.innerHTML = `
        <strong>${_h(u.nombre || u.email)}</strong>
        <span style="font-size:0.75rem;color:${estadoColor};margin-left:8px">${u.estado || 'pendiente'}</span>
        <span style="font-size:0.75rem;color:var(--text-muted);margin-left:8px">${u.rol || 'operario'}</span>
        <p style="font-size:0.78rem;color:var(--text-muted);margin:2px 0">${_h(u.email) || ''}</p>
        <div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:6px">
          <button class="button" style="font-size:0.78rem;padding:4px 10px" onclick="cambiarEstadoUsuario('${uid}','activo')">✓ Activar</button>
          <button class="button back-button" style="font-size:0.78rem;padding:4px 10px" onclick="cambiarEstadoUsuario('${uid}','bloqueado')">✗ Bloquear</button>
          <select style="font-size:0.78rem;padding:4px 6px" aria-label="Rol" onchange="cambiarRolUsuario('${uid}', this.value)">
            <option value="operario" ${(u.rol || 'operario') === 'operario' ? 'selected' : ''}>Operario</option>
            <option value="encargado" ${u.rol === 'encargado' ? 'selected' : ''}>Encargado</option>
            <option value="admin" ${u.rol === 'admin' ? 'selected' : ''}>Administrador</option>
          </select>
        </div>
        <div style="margin-top:6px">
          ${_htmlPermisosUsuario(uid, u)}
          <label style="font-size:0.78rem">Instalaciones autorizadas:</label>
          <select id="instSelect-${uid}" multiple style="width:100%;margin-top:4px;height:${Math.min(instIds.length,4)*28}px;background:var(--bg-input,#1e1e1e);color:var(--text);border:1px solid var(--border);border-radius:6px">
            ${instOpts}
          </select>
          <button class="button" style="font-size:0.78rem;padding:4px 10px;margin-top:4px" onclick="guardarInstalacionesUsuario('${uid}')">💾 Guardar instalaciones</button>
        </div>`;
      contenedor.appendChild(div);
    });
  } catch(e) {
    contenedor.innerHTML = '<p style="color:var(--red)">Error al cargar usuarios: ' + e.message + '</p>';
  }
}

// Casillas de permisos extra por usuario (un operario con permiso 'almacen' o 'equipos' accede como un encargado a esa parte)
function _htmlPermisosUsuario(uid, u) {
  const rol = u.rol || 'operario';
  const estilo = 'font-size:0.78rem;margin-bottom:8px';
  if (rol === 'admin') return `<p style="${estilo};color:var(--text-muted)">Permisos: acceso total</p>`;
  if (rol === 'encargado') return `<p style="${estilo};color:var(--text-muted)">Permisos: Almacén y Equipos e inventario incluidos en el rol</p>`;
  const p = u.permisos || {};
  const caja = (clave, texto) => `<label style="display:inline-flex;align-items:center;gap:4px;margin-right:12px"><input type="checkbox" ${p[clave] === true ? 'checked' : ''} onchange="cambiarPermisoUsuario('${uid}','${clave}',this.checked)"> ${texto}</label>`;
  return `<div style="${estilo}">Permisos extra: ${caja('almacen', 'Almacén (gestión total)')}${caja('equipos', 'Equipos e inventario')}</div>`;
}

async function cambiarPermisoUsuario(uid, clave, activo) {
  if (!['almacen', 'equipos'].includes(clave)) return;
  try {
    const r = realDb.ref('usuarios/' + uid + '/permisos/' + clave);
    if (activo) await r.set(true); else await r.remove();
  } catch (e) { alert('No se pudo guardar el permiso: ' + e.message); cargarUsuariosAdmin(); }
}
window.cambiarPermisoUsuario = cambiarPermisoUsuario;

async function cambiarEstadoUsuario(uid, estado) {
  await realDb.ref('usuarios/' + uid + '/estado').set(estado);
  cargarUsuariosAdmin();
}

async function cambiarRolUsuario(uid, rol) {
  if (!['operario', 'encargado', 'admin'].includes(rol)) return;
  await realDb.ref('usuarios/' + uid + '/rol').set(rol);
  cargarUsuariosAdmin();
}

async function guardarInstalacionesUsuario(uid) {
  const select = document.getElementById('instSelect-' + uid);
  if (!select) return;
  const seleccionadas = Array.from(select.selectedOptions).map(o => o.value);
  try {
    await realDb.ref('usuarios/' + uid + '/instalaciones').set(seleccionadas);
    alert('Instalaciones guardadas');
  } catch(e) {
    alert('Error al guardar instalaciones: ' + e.message);
  }
}

window.cargarUsuariosAdmin        = cargarUsuariosAdmin;
window.cambiarEstadoUsuario       = cambiarEstadoUsuario;
window.cambiarRolUsuario          = cambiarRolUsuario;
window.guardarInstalacionesUsuario = guardarInstalacionesUsuario;

/* =============================================================================
   NOTIFICACIONES — avisos del admin a los usuarios
============================================================================= */

function _notifEsParaMi(notif, uid) {
  if (!notif || !notif.destinatarios) return false;
  return notif.destinatarios.includes('todos') || notif.destinatarios.includes(uid);
}

async function _obtenerNotificacionesUsuario() {
  const uid = localStorage.getItem('usuarioUid');
  if (!uid) return [];
  const snap = await realDb.ref('notificaciones').orderByChild('fecha').limitToLast(80).once('value');
  const data = snap.val() || {};
  return Object.entries(data)
    .filter(([id, n]) => _notifEsParaMi(n, uid) && !(n.eliminadoPor && n.eliminadoPor[uid]) && (!n.programada || (n.fecha || '') <= new Date().toISOString()))
    .map(([id, n]) => ({ id, ...n }))
    .sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
}

async function _obtenerAvisosVencidosUsuario() {
  const uid = localStorage.getItem('usuarioUid');
  if (!uid) return [];
  try {
    const uSnap = await realDb.ref(`usuarios/${uid}/instalaciones`).once('value');
    const instIds = uSnap.val() || [];
    if (!instIds.length) return [];
    const ahora = new Date(); ahora.setHours(0,0,0,0);
    const hoyISO = `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}-${String(ahora.getDate()).padStart(2, '0')}`;
    const venceHoy = m => { try { return calcularProximaFecha(m).toISOString().slice(0, 10) <= hoyISO; } catch (e) { return false; } };
    const avisos = [];
    await Promise.all(instIds.map(async (instId) => {
      const leer = p => realDb.ref(`instalaciones/${instId}/${p}`).once('value').then(s => s.val());
      const dato = k => (instId === INST() && (db[k] || []).length) ? db[k] : leer(k);
      const [nom, mp, wt, wa] = await Promise.all([leer('meta/nombre'), dato('mantenimientosPeriodicos'), dato('workOrdersTareas'), dato('workOrdersAverias')]);
      const inst = { meta: { nombre: nom }, mantenimientosPeriodicos: mp, workOrdersTareas: wt, workOrdersAverias: wa };
      if (!nom && !mp && !wt && !wa) return;
      const nombreInst = (inst.meta && inst.meta.nombre) || instId;
      const mants   = (inst.mantenimientosPeriodicos || []).filter(Boolean);
      const tareas  = (inst.workOrdersTareas  || []).filter(Boolean);
      const averias = (inst.workOrdersAverias || []).filter(Boolean);

      mants.forEach(m => {
        if (_getAsignadosUids(m).includes(uid) && (esMantenimientoVencido(m) || venceHoy(m))) {
          avisos.push({ titulo: [m.equipo, m.accion].filter(Boolean).join(' — '), instalacion: nombreInst, tipo: 'mantenimiento', personas: parseInt(m.personasNecesarias, 10) || 1 });
        }
      });
      [...tareas, ...averias].forEach(t => {
        const abierto = !t.estado || t.estado === 'pendiente' || t.estado === 'en_curso';
        if (abierto && _getAsignadosUids(t).includes(uid) && t.fechaProgramada && String(t.fechaProgramada).slice(0, 10) <= hoyISO) {
          avisos.push({ titulo: [t.equipo, t.accion || t.descripcion].filter(Boolean).join(' — '), instalacion: nombreInst, tipo: t.tipo === 'averia' ? 'averia' : 'tarea', prioridad: prioridadKey(t.prioridad), personas: parseInt(t.personasNecesarias, 10) || 1 });
        }
      });
    }));
    return avisos.sort((a, b) => PRIORIDADES[prioridadKey(a.prioridad)].orden - PRIORIDADES[prioridadKey(b.prioridad)].orden);
  } catch(e) { console.warn('_obtenerAvisosVencidosUsuario error:', e); return []; }
}

function _formatFechaNotif(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return iso;
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' ' +
         d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
}

async function actualizarBadgeNotificaciones() {
  const badge = document.getElementById('notifBadge');
  const bell  = document.getElementById('notifBellBtn');
  if (!badge || !bell) return;
  try {
    const uid = localStorage.getItem('usuarioUid');
    if (!uid) { badge.style.display = 'none'; bell.classList.remove('notif-bell--activa'); return; }
    const [lista, avisos] = await Promise.all([_obtenerNotificacionesUsuario(), _obtenerAvisosVencidosUsuario()]);
    const noLeidas = lista.filter(n => !(n.leidoPor && n.leidoPor[uid])).length;
    const total = noLeidas + avisos.length;
    if (total > 0) {
      badge.textContent = total > 99 ? '99+' : total;
      badge.style.display = '';
      bell.classList.add('notif-bell--activa');
    } else {
      badge.style.display = 'none';
      bell.classList.remove('notif-bell--activa');
    }
  } catch(e) { console.error('actualizarBadgeNotificaciones error:', e); }
}

async function abrirNotificaciones() {
  const modal = document.getElementById('notifModal');
  const lista = document.getElementById('notifModalLista');
  if (!modal || !lista) return;
  modal.style.display = 'flex';
  lista.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem">Cargando...</p>';
  const uid = localStorage.getItem('usuarioUid');
  const [notifs, avisos] = await Promise.all([_obtenerNotificacionesUsuario(), _obtenerAvisosVencidosUsuario()]);

  let html = '<p style="font-weight:700;margin:0 0 6px">📢 Notificaciones</p>';
  if (!notifs.length) {
    html += '<p style="color:var(--text-muted);font-size:0.85rem;margin:0 0 14px">No tienes notificaciones.</p>';
  } else {
    html += notifs.map(n => {
      const leida = !!(n.leidoPor && n.leidoPor[uid]);
      return `<div class="notif-item${leida ? '' : ' notif-item--noleida'}">
        <p class="notif-item__fecha">${_formatFechaNotif(n.fecha)} · ${_h(n.autor) || 'Administración'}</p>
        <p class="notif-item__mensaje">${_h(n.mensaje)}</p>
        <div class="notif-item__acciones">
          ${leida ? `<button class="button back-button" style="font-size:0.75rem;padding:4px 10px" onclick="eliminarNotificacionUsuario('${n.id}')">🗑️ Eliminar</button>`
                  : `<button class="button" style="font-size:0.75rem;padding:4px 10px" onclick="marcarNotificacionLeida('${n.id}')">✓ Marcar como leída</button>`}
        </div>
      </div>`;
    }).join('') + '<div style="margin-bottom:14px"></div>';
  }

  html += '<p style="font-weight:700;margin:0 0 6px">⚠️ Trabajos de hoy y vencidos</p>';
  if (!avisos.length) {
    html += '<p style="color:var(--text-muted);font-size:0.85rem">No tienes trabajos para hoy ni vencidos.</p>';
  } else {
    html += avisos.map(a => `
      <div class="notif-item notif-item--noleida">
        <p class="notif-item__mensaje">Tienes ${a.tipo === 'mantenimiento' ? 'un mantenimiento' : a.tipo === 'averia' ? 'una avería' : 'un trabajo'} asignado en <strong>${_h(a.instalacion)}</strong>${a.titulo ? ' — ' + _h(a.titulo) : ''}${a.personas ? ' · ' + (a.personas === 1 ? '👤 En solitario' : '👥 ' + a.personas + ' personas') : ''}${a.prioridad ? ' ' + prioridadBadgeHtml(a.prioridad) : ''}</p>
      </div>`).join('');
  }

  lista.innerHTML = html;
}

function cerrarNotificaciones() {
  const modal = document.getElementById('notifModal');
  if (modal) modal.style.display = 'none';
}

async function marcarNotificacionLeida(id) {
  const uid = localStorage.getItem('usuarioUid');
  if (!uid) return;
  try {
    await realDb.ref(`notificaciones/${id}/leidoPor/${uid}`).set(true);
    await abrirNotificaciones();
    await actualizarBadgeNotificaciones();
  } catch(e) { alert('Error al marcar como leída: ' + e.message); }
}

async function eliminarNotificacionUsuario(id) {
  const uid = localStorage.getItem('usuarioUid');
  if (!uid) return;
  try {
    await realDb.ref(`notificaciones/${id}/eliminadoPor/${uid}`).set(true);
    await abrirNotificaciones();
    await actualizarBadgeNotificaciones();
  } catch(e) { alert('Error al eliminar: ' + e.message); }
}

async function cargarDestinatariosNotifAdmin() {
  await _cargarOperariosCheckboxes('notifAdminDestinatarios', []);
}

function _notifCampoProgramada() {
  let el = document.getElementById('notifAdminProgramada');
  if (el) return el;
  const m = document.getElementById('notifAdminMensaje'); if (!m) return null;
  const w = document.createElement('div'); w.style.margin = '8px 0';
  w.innerHTML = '<label style="font-size:0.85rem">⏰ Publicar el día/hora (vacío = enviar ahora)<br><input type="datetime-local" id="notifAdminProgramada" style="margin-top:4px"></label>';
  m.insertAdjacentElement('afterend', w);
  return document.getElementById('notifAdminProgramada');
}
async function enviarNotificacionAdmin() {
  const progEl = _notifCampoProgramada();
  const mensajeEl = document.getElementById('notifAdminMensaje');
  const todosEl   = document.getElementById('notifAdminTodos');
  const mensaje   = (mensajeEl ? mensajeEl.value : '').trim();
  if (!mensaje) { alert('Escribe un mensaje'); return; }

  let destinatarios;
  if (todosEl && todosEl.checked) {
    destinatarios = ['todos'];
  } else {
    destinatarios = Array.from(document.querySelectorAll('#notifAdminDestinatarios input[type="checkbox"]:checked')).map(c => c.value);
    if (!destinatarios.length) { alert('Selecciona al menos un destinatario, o marca "Todos"'); return; }
  }

  try {
    const prog = progEl && progEl.value ? new Date(progEl.value) : null;
    if (prog && isNaN(prog)) { alert('La fecha programada no es válida'); return; }
    const esProg = !!prog && prog.getTime() > Date.now();
    await realDb.ref('notificaciones').push({
      mensaje,
      fecha: esProg ? prog.toISOString() : new Date().toISOString(),
      programada: esProg,
      autor: localStorage.getItem('usuarioNombre') || 'Administración',
      destinatarios
    });
    if (progEl) progEl.value = '';
    if (mensajeEl) mensajeEl.value = '';
    if (todosEl) todosEl.checked = false;
    document.querySelectorAll('#notifAdminDestinatarios input[type="checkbox"]').forEach(c => c.checked = false);
    alert('Notificación enviada');
    cargarNotificacionesAdmin();
  } catch(e) {
    alert('Error al enviar la notificación: ' + e.message);
  }
}

async function cargarNotificacionesAdmin() {
  _notifCampoProgramada();
  const contenedor = document.getElementById('notifAdminLista');
  if (!contenedor) return;
  contenedor.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem">Cargando...</p>';
  try {
    const snap = await realDb.ref('notificaciones').once('value');
    const data = snap.val() || {};
    const ids = Object.keys(data).sort((a,b) => (data[b].fecha||'').localeCompare(data[a].fecha||''));
    if (!ids.length) {
      contenedor.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem">No hay notificaciones enviadas</p>';
      return;
    }
    contenedor.innerHTML = ids.map(id => {
      const n = data[id];
      const dest = (n.destinatarios||[]).includes('todos') ? 'Todos los usuarios' : `${(n.destinatarios||[]).length} usuario(s)`;
      const leidas = Object.keys(n.leidoPor || {}).length;
      return `
        <div style="padding:8px 0;border-bottom:1px solid var(--border)">
          <p style="font-size:0.78rem;color:var(--text-muted);margin:0">${n.programada && (n.fecha || '') > new Date().toISOString() ? '⏰ Programada para ' : ''}${_formatFechaNotif(n.fecha)} · ${dest} · ${leidas} leída(s)</p>
          <p style="margin:4px 0">${_h(n.mensaje)}</p>
          <button class="button back-button" style="font-size:0.75rem;padding:4px 10px;color:var(--red)" onclick="eliminarNotificacionGlobal('${id}')">🗑️ Eliminar para todos</button>
        </div>`;
    }).join('');
  } catch(e) {
    contenedor.innerHTML = '<p style="color:var(--red)">Error al cargar notificaciones</p>';
  }
}

async function eliminarNotificacionGlobal(id) {
  if (!confirm('¿Eliminar esta notificación para todos los usuarios?')) return;
  try {
    await realDb.ref('notificaciones/' + id).remove();
    cargarNotificacionesAdmin();
  } catch(e) {
    alert('Error al eliminar: ' + e.message);
  }
}

async function _archivarHistorialTrabajo(entry) {
  try {
    await realDb.ref(`instalaciones/${INST()}/historialTrabajos`).push({
      origen:        entry.origen || 'desconocido',
      equipo:        entry.equipo || '',
      descripcion:   entry.descripcion || '',
      fecha:         entry.fecha || '',
      uid:           entry.uid || '',
      nombre:        entry.nombre || '',
      fechaRegistro: new Date().toISOString()
    });
  } catch(e) { console.warn('_archivarHistorialTrabajo error:', e); }
}

const ORIGEN_LABELS_HIST = {
  preventivo:     'Mantenimiento preventivo',
  tareaOperativa: 'Tarea operativa',
  correctivo:     'Correctivo',
  modificativo:   'Modificativo',
  parteTrabajo:   'Parte de trabajo',
  averiaAntigua:  'Avería (registro antiguo)',
  desconocido:    'Sin clasificar'
};

async function cargarSelectHistorialUsuarios() {
  const sel = document.getElementById('historialUsuarioSelect');
  if (!sel) return;
  const actual = sel.value;
  try {
    const snap = await realDb.ref('usuarios').once('value');
    const usuarios = snap.val() || {};
    sel.innerHTML = '<option value="">— Selecciona un usuario —</option>' +
      Object.entries(usuarios).map(([uid, u]) => `<option value="${uid}">${_h(u.nombre || u.email || uid)}</option>`).join('');
    if (actual) sel.value = actual;
  } catch(e) { console.warn('cargarSelectHistorialUsuarios error:', e); }
}

async function cargarHistorialUsuarioAdmin(uid) {
  const resumen = document.getElementById('historialUsuarioResumen');
  const detalle = document.getElementById('historialUsuarioDetalle');
  if (!resumen || !detalle) return;
  if (!uid) { resumen.innerHTML = ''; detalle.innerHTML = ''; return; }
  resumen.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem">Cargando...</p>';
  detalle.innerHTML = '';
  try {
    const instSnap = await realDb.ref(`usuarios/${uid}/instalaciones`).once('value');
    const instIds = instSnap.val() || [];
    if (!instIds.length) {
      resumen.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem">Este usuario no tiene instalaciones asignadas.</p>';
      return;
    }
    const registros = [];
    await Promise.all(instIds.map(async (instId) => {
      const [histSnap, nombreSnap] = await Promise.all([
        realDb.ref(`instalaciones/${instId}/historialTrabajos`).orderByChild('uid').equalTo(uid).once('value'),
        realDb.ref(`instalaciones/${instId}/meta/nombre`).once('value')
      ]);
      const nombreInst = nombreSnap.val() || instId;
      const data = histSnap.val() || {};
      Object.values(data).forEach(r => registros.push({ ...r, instalacion: nombreInst }));
    }));
    registros.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));

    const conteo = {};
    registros.forEach(r => { conteo[r.origen] = (conteo[r.origen] || 0) + 1; });

    resumen.innerHTML = Object.entries(conteo).map(([origen, n]) => `
      <span style="display:inline-block;background:var(--bg-card);border:1px solid var(--border);border-radius:8px;padding:6px 12px;margin:0 6px 6px 0;font-size:0.85rem">
        <strong>${n}</strong> ${ORIGEN_LABELS_HIST[origen] || origen}
      </span>`).join('') || '<p style="color:var(--text-muted);font-size:0.85rem">Sin registros todavía.</p>';

    detalle.innerHTML = registros.map(r => `
      <div style="padding:6px 0;border-bottom:1px solid var(--border);font-size:0.85rem">
        <strong>${r.fecha || '(sin fecha)'}</strong> · ${ORIGEN_LABELS_HIST[r.origen] || r.origen} · ${_h(r.instalacion)}<br>
        <span style="color:var(--text-muted)">${_h([r.equipo, r.descripcion].filter(Boolean).join(' — '))}</span>
      </div>`).join('');
  } catch(e) {
    resumen.innerHTML = '<p style="color:var(--red)">Error al cargar el historial</p>';
    console.warn('cargarHistorialUsuarioAdmin error:', e);
  }
}

window.cargarSelectHistorialUsuarios = cargarSelectHistorialUsuarios;
window.cargarHistorialUsuarioAdmin   = cargarHistorialUsuarioAdmin;

window._archivarHistorialTrabajo = _archivarHistorialTrabajo;
window.actualizarBadgeNotificaciones   = actualizarBadgeNotificaciones;
window.abrirNotificaciones             = abrirNotificaciones;
window.cerrarNotificaciones            = cerrarNotificaciones;
window.marcarNotificacionLeida         = marcarNotificacionLeida;
window.eliminarNotificacionUsuario     = eliminarNotificacionUsuario;
window.cargarDestinatariosNotifAdmin   = cargarDestinatariosNotifAdmin;
window.enviarNotificacionAdmin         = enviarNotificacionAdmin;
window.cargarNotificacionesAdmin       = cargarNotificacionesAdmin;
window.eliminarNotificacionGlobal      = eliminarNotificacionGlobal;

/* =============================================================================
   15. FOTO
============================================================================= */

const LIMITE_FOTOS_MB = 300; // aviso al admin al superar este espacio (el gratuito es 1024 MB)
const _fotoCache = {};

function _comprimirImagen(src, max = 1280, q = 0.65) {
  return new Promise((ok, ko) => {
    const img = new Image();
    img.onload = () => {
      let m = max, cal = q, out;
      for (let i = 0; i < 6; i++) {
        const k = Math.min(1, m / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        out = c.toDataURL('image/jpeg', cal);
        if (out.length < 380000) break;                 // las reglas rechazan más de 400000 caracteres
        m = Math.round(m * 0.8); cal = Math.max(0.4, cal - 0.05);
      }
      ok(out);
    };
    img.onerror = () => ko(new Error('No se pudo leer la imagen'));
    img.src = src;
  });
}

async function _guardarFoto(data) {
  const id = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  await realDb.ref(`fotos/${INST()}/${id}`).set(data);
  await realDb.ref(`fotosIdx/${INST()}/${id}`).set({ t: new Date().toISOString(), b: data.length });
  return id;
}

async function verFotoParte(id) {
  try {
    if (!_fotoCache[id]) {
      let s = await realDb.ref(`fotos/${INST()}/${id}`).once('value');
      if (!s.val()) s = await realDb.ref(`instalaciones/${INST()}/fotos/${id}`).once('value');
      _fotoCache[id] = s.val();
    }
    if (!_fotoCache[id]) { alert('La foto ya no está disponible (se eliminó por antigüedad).'); return; }
    showPhotoModal(_fotoCache[id]);
  } catch (e) { alert('No se pudo cargar la foto: ' + e.message); }
}

function _fotoHtml(order) {
  if (order.fotoId) return `<div class="work-order-photos"><button type="button" class="button" onclick="verFotoParte('${order.fotoId}')">📷 Ver foto</button></div>`;
  if (order.photo) return `<div class="work-order-photos"><img src="${order.photo}" class="work-order-photo" onclick="showPhotoModal(this.src)" alt="Foto"></div>`;
  return '';
}

async function _fotosMantenimiento() {
  try {
    if (INST() === 'default' || !(await verificarPin())) return;
    const base = `instalaciones/${INST()}`;
    const listas = [['workOrdersAverias', 'workOrdersAverias'], ['workOrdersTareas', 'workOrdersTareas'], ['workOrders', 'workOrders']];
    const pesadas = listas.reduce((n, [, k]) => n + (db[k] || []).filter(o => o && o.photo).length, 0);
    if (pesadas && confirm(`Hay ${pesadas} foto(s) antiguas sin optimizar. ¿Optimizarlas ahora? Reduce el espacio y los datos que descargan los móviles.`)) {
      for (const [nodo, k] of listas) {
        const arr = (db[k] || []).filter(Boolean);
        if (!arr.some(o => o.photo)) continue;
        for (const o of arr) {
          if (!o.photo) continue;
          const small = await _comprimirImagen(o.photo);
          o.fotoId = await _guardarFoto(small);
          delete o.photo;
        }
        db[k] = arr;
        await realDb.ref(`${base}/${nodo}`).set(arr);
      }
      localStorage.setItem(LS_KEY_APP, JSON.stringify(db));
      alert('Fotos antiguas optimizadas.');
    }
    const s = await realDb.ref(`fotosIdx/${INST()}`).once('value');
    const idx = s.val() || {};
    const mb = Object.values(idx).reduce((n, x) => n + (x.b || 0), 0) / 1048576;
    if (mb > LIMITE_FOTOS_MB && confirm(`Las fotos ocupan ${mb.toFixed(0)} MB (objetivo: menos de ${LIMITE_FOTOS_MB} MB para no tener que pagar). ¿Borrar las de más de 12 meses?`)) {
      const lim = new Date(); lim.setMonth(lim.getMonth() - 12);
      const viejos = Object.keys(idx).filter(id => (idx[id].t || '') < lim.toISOString());
      const updF = {}, updI = {}; viejos.forEach(id => { updF[id] = null; updI[id] = null; });
      if (viejos.length) { await realDb.ref(`fotos/${INST()}`).update(updF); await realDb.ref(`fotosIdx/${INST()}`).update(updI); }
      alert(`Se borraron ${viejos.length} foto(s) antiguas.`);
    }
  } catch (e) { console.warn('Mantenimiento de fotos:', e); }
}

async function capturePhoto() {
  const photoInput = document.getElementById('photoInput');
  photoInput.removeAttribute('capture');
  photoInput.accept = 'image/*';
  photoInput.value = '';
  photoInput.click();
}

async function handlePhotoUpload(event) {
  const file = event.target.files[0];
  if (!file) return;
  try {
    const preview = document.getElementById('photoPreview');
    const reader = new FileReader();
    reader.onload = async function(e) {
      try {
        const small = await _comprimirImagen(e.target.result);
        preview.innerHTML = `<img src="${small}" alt="Preview">`;
        preview.dataset.photoData = small;
      } catch (err) { alert('Error al procesar la foto: ' + err.message); }
    };
    reader.readAsDataURL(file);
  } catch (error) {
    console.error('Error handling photo:', error);
    alert('Error al procesar la foto: ' + error.message);
  }
}


/* =============================================================================
   16. INICIALIZACIÓN — listeners Firebase en tiempo real
============================================================================= */

function escucharMantenimientos() {
  realDb.ref(`instalaciones/${INST()}/mantenimientosPeriodicos`).on('value', (snapshot) => {
    const val = snapshot.val();
    const arrVal = val === null ? null : Array.isArray(val) ? val : Object.values(val);
    if (arrVal !== null) {
      db.mantenimientosPeriodicos = arrVal.filter(m => m && m.accion);
      if (document.getElementById('menuScreen')) {
        actualizarListaMantenimientos();
        checkPastDueMaintenances();
        updateNotificationIcons();
      }
    } else if (INST() !== 'default' && arrVal === null) {
      db.mantenimientosPeriodicos = [];
      reconstruirMantenimientos();
      localStorage.setItem(LS_KEY_APP, JSON.stringify(db));
      if (document.getElementById('menuScreen')) {
        actualizarListaMantenimientos();
        checkPastDueMaintenances();
        updateNotificationIcons();
      }
    }
  });
}

function _registrarListenersFirebase() {
  // equiposDb
  realDb.ref(`instalaciones/${INST()}/equiposDb`).on('value', (snapshot) => {
    const val = snapshot.val();
    if (val) { const _g = window.equiposDb && window.equiposDb.equiposGuardados; window.equiposDb = val; if (Array.isArray(_g)) window.equiposDb.equiposGuardados = _g; guardarEquiposDb(); }
  }, (e) => console.warn('Firebase equipos DB sync error:', e));

  // workOrders
  realDb.ref(`instalaciones/${INST()}/workOrders`).on('value', (snapshot) => {
    const val = snapshot.val();
    if (val !== null) {
      db.workOrders = Array.isArray(val) ? val.filter(wo => wo !== null && wo !== undefined) : [];
    } else if (INST() !== 'default') {
      db.workOrders = [];
    }
    localStorage.setItem(LS_KEY_APP, JSON.stringify(db));
    checkPendingWorkOrders();
    updateNotificationIcons();
    const popup = document.querySelector('.notification-popup');
    if (popup && popup.dataset.popup === 'Partes de Trabajo Pendientes') {
      if (!db.workOrders.some(wo => wo && wo.estado === 'pendiente')) popup.remove();
      else showPendingWorkOrders();
    }
  }, (e) => console.warn('Firebase work orders sync error:', e));

  // workOrdersAverias
  realDb.ref(`instalaciones/${INST()}/workOrdersAverias`).on('value', (snapshot) => {
    const val = snapshot.val();
    if (val !== null) {
      db.workOrdersAverias = Array.isArray(val) ? val.filter(wo => wo !== null && wo !== undefined) : [];
    } else if (INST() !== 'default') {
      db.workOrdersAverias = []; // instalacion existe pero sin datos propios → limpiar
    }
    localStorage.setItem(LS_KEY_APP, JSON.stringify(db));
    checkPendingAverias();
    updateNotificationIcons();
  }, (e) => console.warn('Firebase workOrdersAverias sync error:', e));

  // workOrdersTareas
  realDb.ref(`instalaciones/${INST()}/workOrdersTareas`).on('value', (snapshot) => {
    const val = snapshot.val();
    if (val !== null) {
      db.workOrdersTareas = Array.isArray(val) ? val.filter(wo => wo !== null && wo !== undefined) : [];
    } else if (INST() !== 'default') {
      db.workOrdersTareas = []; // instalacion existe pero sin datos propios → limpiar
    }
    localStorage.setItem(LS_KEY_APP, JSON.stringify(db));
    checkPendingTareas();
    updateNotificationIcons();
  }, (e) => console.warn('Firebase workOrdersTareas sync error:', e));

  // (Eliminado: listener sobre instalaciones/${INST()} entero. Los mantenimientos ya los
  //  escucha escucharMantenimientos() y escuchar el nodo completo descargaba todo en cada cambio.)
  if (INST() === 'default') return; // no listener sin instalación

  // stock
  realDb.ref(`instalaciones/${INST()}/stock`).on('value', (snapshot) => {
    _aplicarStockFirebase(snapshot.val());
    if (![...document.querySelectorAll('#listaEquiposGuardados .edit-form')].some(f => getComputedStyle(f).display !== 'none')) actualizarListaEquipos();
    actualizarDatalistEquipos();
  }, (error) => {
    if (error.code === 'PERMISSION_DENIED') {
      console.warn('Permission denied for stock updates, using local data');
    } else {
      console.error('Error syncing stock data:', error);
    }
  });

  escucharMantenimientos();
  setTimeout(_fotosMantenimiento, 4000);
}


/* =============================================================================
   17. ARRANQUE — DOMContentLoaded
============================================================================= */

function reconstruirMantenimientos() {
  if (
    (db.preventivosEquipos && db.preventivosEquipos.length) ||
    (db.trabajosPeriodicos && db.trabajosPeriodicos.length)
  ) {
    return;
  }
  db.preventivosEquipos = [];
  db.trabajosPeriodicos = [];
  (db.mantenimientosPeriodicos || []).forEach(m => {
    if (!m) return;
    const esPreventivo = m.equipo && m.equipo.trim() !== '';
    if (esPreventivo) {
      db.preventivosEquipos.push(m);
    } else {
      db.trabajosPeriodicos.push(m);
    }
  });
  db.tareasProgramadas = db.trabajosPeriodicos;
}

/* =============================================================================
   VISUALIZACIÓN SEPARADA — función auxiliar nueva, no sustituye a la actual
============================================================================= */

function renderMantenimientosSeparados(container) {
  container.innerHTML = '';

  // Preventivos agrupados por equipo
  const agrupados = {};
  (db.preventivosEquipos || []).forEach(m => {
    const eq = m.equipo || 'Sin equipo';
    if (!agrupados[eq]) agrupados[eq] = [];
    agrupados[eq].push(m);
  });
  Object.keys(agrupados).sort().forEach(eq => {
    const h = document.createElement('h3');
    h.className = 'eq-zona-header';
    h.textContent = eq;
    container.appendChild(h);
    agrupados[eq]
      .slice()
      .sort((a, b) => calcularProximaFecha(a) - calcularProximaFecha(b))
      .forEach(m => {
        const nextDate = calcularProximaFecha(m);
        const vencido  = esMantenimientoVencido(m);
        const div = document.createElement('div');
        div.className = 'pending-record' + (vencido ? ' overdue' : '');
        div.innerHTML = `<strong>${_h(m.accion)}</strong> · c/${m.periodicidad}d · <span style="color:${vencido ? 'var(--red)' : 'var(--green)'}">${vencido ? '⚠ vencido' : nextDate.toLocaleDateString()}</span>`;
        container.appendChild(div);
      });
  });

  // Tareas operativas
  if (db.tareasProgramadas && db.tareasProgramadas.length) {
    const ht = document.createElement('h3');
    ht.className = 'eq-zona-header';
    ht.style.color = 'var(--amber)';
    ht.textContent = 'Tareas Operativas';
    container.appendChild(ht);
    (db.tareasProgramadas || [])
      .slice()
      .sort((a, b) => calcularProximaFecha(a) - calcularProximaFecha(b))
      .forEach(m => {
        const vencido = esMantenimientoVencido(m);
        const div = document.createElement('div');
        div.className = 'pending-record' + (vencido ? ' overdue' : '');
        div.innerHTML = `<strong>${_h(m.accion) || 'Tarea'}</strong> · c/${m.periodicidad}d`;
        container.appendChild(div);
      });
  }
}

async function finalizarParte(id) {
  const parte = db.workOrders.find(p => p.id === id)
             || (db.workOrdersAverias || []).find(p => p.id === id)
             || (db.workOrdersTareas  || []).find(p => p.id === id);
  if (!parte) return;
  const _prev = { estado: parte.estado, fechaFin: parte.fechaFin, cerradoPorUid: parte.cerradoPorUid,
                  cerradoPorNombre: parte.cerradoPorNombre, cerradoPorEmail: parte.cerradoPorEmail };
  parte.estado          = 'finalizado';
  parte.fechaFin        = new Date().toISOString();
  parte.cerradoPorUid    = _sesionAutor().uid;
  parte.cerradoPorNombre = _sesionAutor().nombre;
  parte.cerradoPorEmail  = _sesionAutor().email;
  const { ref } = _getOrderArray(id);
  const arr = ref.includes('Averias') ? db.workOrdersAverias
            : ref.includes('Tareas')  ? db.workOrdersTareas
            :                           db.workOrders;
  try {
    await realDb.ref(ref).set(arr);
  } catch (e) {
    console.error('finalizarParte error:', e);
    Object.keys(_prev).forEach(k => { if (_prev[k] === undefined) delete parte[k]; else parte[k] = _prev[k]; });
    alert('No se pudo finalizar el parte (Firebase no lo ha guardado): ' + e.message + '\nNo se ha exportado nada. Inténtalo de nuevo.');
    return;
  }
  localStorage.setItem(LS_KEY_APP, JSON.stringify(db));
  if (parte.equipo) {
    try {
      await _guardarHistorialEquipo(parte.equipo, {
        fecha:       _hoyISO(),
        descripcion: parte.descripcion || '',
        tipo:        parte.tipo || 'parte'
      });
    } catch(e) { console.warn('historial finalizarParte error:', e); }
  }
  // Exportar a GitHub al finalizar (con cola: si falla, queda pendiente y se reintenta)
  try {
    const colaItem = _entradaColaParte({ ...parte });
    await realDb.ref(`${_colaExportPath()}/${colaItem.clave}`).set(colaItem.entrada);
    await _procesarColaExportaciones();
  } catch (e) {
    console.warn('finalizarParte cola error, se exporta directamente:', e);
    try {
      await exportarWorkOrderToExcel({ ...parte });
    } catch (e2) {
      console.warn('finalizarParte export error:', e2);
    }
  }
}

async function guardarCorrectivo() {
  const equipo      = document.getElementById('correctivoEquipo').value;
  const fecha       = document.getElementById('fechaCorrectivo').value;
  const averia      = document.getElementById('averiaCorrectivo').value;
  const causa       = document.getElementById('causaCorrectivo').value;
  const fechaFin    = document.getElementById('fechaFinCorrectivo').value;
  const descripcion = document.getElementById('descripcionCorrectivo').value;
  if (!equipo || !fecha || !descripcion) { alert('Complete al menos equipo, fecha y descripción'); return; }
  const parte = {
    id: Date.now(), equipo, fecha, fechaProgramada: fecha,
    fechaCreacion: new Date().toISOString(), fechaInicio: new Date().toISOString(),
    fechaFin: null, averia, causa, fechaFinPrevista: fechaFin,
    descripcion, estado: 'en_curso', tipo: 'averia', origen: 'correctivo', spareParts: [],
        prioridad: prioridadKey((document.getElementById('prioridadCorrectivo') || {}).value),
    creadoPorUid: _sesionAutor().uid, creadoPorNombre: _sesionAutor().nombre, creadoPorEmail: _sesionAutor().email
  };
  if (!db.workOrdersAverias) db.workOrdersAverias = [];
  db.workOrdersAverias.push(parte);
  let _est;
  try {
    _est = await _escribirConAviso(realDb.ref(`instalaciones/${INST()}/workOrdersAverias`), db.workOrdersAverias);
  } catch (e) {
    console.error('Parte no guardado:', e);
    db.workOrdersAverias = db.workOrdersAverias.filter(p => p !== parte);
    alert('No se pudo guardar en Firebase: ' + e.message + '\nNo se ha guardado nada; los datos siguen en el formulario. Inténtalo de nuevo.');
    return;
  }
  localStorage.setItem(LS_KEY_APP, JSON.stringify(db));
  ['correctivoEquipo','fechaCorrectivo','averiaCorrectivo','causaCorrectivo','fechaFinCorrectivo','descripcionCorrectivo','prioridadCorrectivo'].forEach(id=>{const el=document.getElementById(id);if(el)el.value='';})
  updateNotificationIcons();
  alert(_est === 'ok' ? 'Correctivo guardado en curso' : 'Correctivo guardado en este dispositivo, pero aún no se ha enviado a Firebase (sin conexión). No cierres la app hasta recuperar la conexión.');
}

async function guardarModificativo() {
  const equipo      = document.getElementById('equipoModificativo').value;
  const fecha       = document.getElementById('fechaModificativo').value;
  const averia      = document.getElementById('averiaModificativo').value;
  const causa       = document.getElementById('causaModificativo').value;
  const fechaFin    = document.getElementById('fechaFinModificativo').value;
  const descripcion = document.getElementById('descripcionModificativo').value;
  if (!equipo || !fecha || !descripcion) { alert('Complete al menos equipo, fecha y descripción'); return; }
  const parte = {
    id: Date.now(), equipo, fecha, fechaProgramada: fecha,
    fechaCreacion: new Date().toISOString(), fechaInicio: new Date().toISOString(),
    fechaFin: null, averia, causa, fechaFinPrevista: fechaFin,
    descripcion, estado: 'en_curso', tipo: 'averia', origen: 'modificativo', spareParts: [],
        prioridad: prioridadKey((document.getElementById('prioridadModificativo') || {}).value),
    creadoPorUid: _sesionAutor().uid, creadoPorNombre: _sesionAutor().nombre, creadoPorEmail: _sesionAutor().email
  };
  if (!db.workOrdersAverias) db.workOrdersAverias = [];
  db.workOrdersAverias.push(parte);
  let _est;
  try {
    _est = await _escribirConAviso(realDb.ref(`instalaciones/${INST()}/workOrdersAverias`), db.workOrdersAverias);
  } catch (e) {
    console.error('Parte no guardado:', e);
    db.workOrdersAverias = db.workOrdersAverias.filter(p => p !== parte);
    alert('No se pudo guardar en Firebase: ' + e.message + '\nNo se ha guardado nada; los datos siguen en el formulario. Inténtalo de nuevo.');
    return;
  }
  localStorage.setItem(LS_KEY_APP, JSON.stringify(db));
  ['equipoModificativo','fechaModificativo','averiaModificativo','causaModificativo','fechaFinModificativo','descripcionModificativo','prioridadModificativo'].forEach(id=>{const el=document.getElementById(id);if(el)el.value='';})
  updateNotificationIcons();
  alert(_est === 'ok' ? 'Modificativo guardado en curso' : 'Modificativo guardado en este dispositivo, pero aún no se ha enviado a Firebase (sin conexión). No cierres la app hasta recuperar la conexión.');
}

/* =============================================================================
   EXPORTACIÓN CENTRALIZADA
============================================================================= */

function exportarCSV(datos, nombreArchivo, columnas) {
  if (!datos || !datos.length) { alert('No hay datos para exportar'); return; }
  const escape = v => '"' + (v ?? '').toString().replace(/"/g, '""') + '"';
  const csv = [columnas.join(','), ...datos.map(item => columnas.map(c => escape(item[c])).join(','))].join('\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' }));
  link.download = nombreArchivo;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function exportarAveriasCSV() {
  exportarCSV(
    db.workOrdersAverias || [],
    'averias.csv',
    ['fecha', 'equipo', 'descripcion', 'operario', 'estado', 'fechaEjecucion']
  );
}

function exportarTareasOperativasCSV() {
  exportarCSV(
    db.workOrdersTareas || [],
    'tareas_operativas.csv',
    ['fecha', 'equipo', 'descripcion', 'operario', 'estado', 'material']
  );
}

function exportarMantenimientosCSV() {
  exportarCSV(
    db.mantenimientosPeriodicos || [],
    'mantenimientos.csv',
    ['equipo', 'accion', 'periodicidad', 'fechaUltimaEjecucion', 'tipo', 'operario']
  );
}

async function importarMantenimientosCSV(file) {
  try {
    const text = await file.text();
    const lines = text.split('\n').map(l => l.trim()).filter(l => l);
    if (!lines.length) { alert('Archivo vacío'); return; }
    const limpiar = s => s.trim().replace(/^"+|"+$/g, '').trim();
    const headers = lines[0].split(',').map(h => limpiar(h).toLowerCase());
    const reqs = ['equipo','accion','periodicidad','tipo'];
    if (!reqs.every(r => headers.includes(r))) {
      alert('CSV inválido. Columnas requeridas: ' + reqs.join(', ')); return;
    }
    const nuevos = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',').map(c => limpiar(c));
      const row  = {};
      headers.forEach((h, idx) => row[h] = cols[idx] || '');
      if (!row.equipo || !row.accion || !row.periodicidad) continue;
      nuevos.push({
        id:                   'MANT-' + Date.now() + '-' + i,
        equipo:               row.equipo,
        accion:               row.accion,
        periodicidad:         parseInt(row.periodicidad, 10) || 30,
        tipo:                 row.tipo || 'preventivo',
        operario:             row.operario || '',
        fechaUltimaEjecucion: row.fechaultimaejecucion || '',
        fecha:                row.fecha || _hoyISO()
      });
    }
    if (!nuevos.length) { alert('No se encontraron filas válidas'); return; }
    db.mantenimientosPeriodicos = [...(db.mantenimientosPeriodicos || []), ...nuevos];
    let instDestino = INST();
    if (!instDestino || instDestino === 'default') {
      instDestino = prompt('¿A qué instalación importar? Escribe el ID exacto (ej: edar-torre-pacheco):');
      if (!instDestino) return;
    }
    await realDb.ref(`instalaciones/${instDestino}/mantenimientosPeriodicos`).set(db.mantenimientosPeriodicos);
    // Recargar desde Firebase para sincronizar memoria y listeners
    const snap = await realDb.ref(`instalaciones/${instDestino}/mantenimientosPeriodicos`).once('value');
    const val = snap.val();
    if (val && Array.isArray(val)) {
      db.mantenimientosPeriodicos = val.filter(m => m && m.accion);
    }
    actualizarListaMantenimientos();
    checkPastDueMaintenances();
    updateNotificationIcons();
    alert(`✓ ${nuevos.length} mantenimientos importados a "${instDestino}" correctamente`);
  } catch(e) {
    console.error('importarMantenimientosCSV error:', e);
    alert('Error al importar: ' + e.message);
  }
}
window.importarMantenimientosCSV = importarMantenimientosCSV;

/* =============================================================================
   EXPOSICIÓN GLOBAL — todas las funciones llamadas desde onclick/onchange
   inline en el HTML (estático y dinámico) deben estar en window para que
   el navegador las encuentre cuando el usuario interactúa con la UI.
   Esto también protege contra cualquier problema de scope si el entorno
   ejecuta el script en modo módulo o con alguna sandboxing no estándar.
============================================================================= */

// Llamadas desde HTML estático (atributos onclick en index.html)
window.showPendingMaintenances       = showPendingMaintenances;
window.showPendingWorkOrders         = showPendingWorkOrders;
window.showStockAlerts               = showStockAlerts;
window.closePopup                    = closePopup;
window.showPhotoModal                = showPhotoModal;
window.capturePhoto                  = capturePhoto;
window.handlePhotoUpload             = handlePhotoUpload;
window.toggleListaMantenimientos     = toggleListaMantenimientos;
window.agregarMantenimientoPeriodico = agregarMantenimientoPeriodico;
window.exportarBackup                = exportarBackup;
window.exportarAveriasCSV            = exportarAveriasCSV;
window.exportarTareasOperativasCSV   = exportarTareasOperativasCSV;
window.exportarMantenimientosCSV     = exportarMantenimientosCSV;
window.exportarCSV                   = exportarCSV;
window.importarBackup                = importarBackup;
window.createWorkOrder               = createWorkOrder;
window.finalizarParte                = finalizarParte;
window.importarBibliotecaEquipos     = importarBibliotecaEquipos;
window.exportarBibliotecaEquipos     = exportarBibliotecaEquipos;
window.importarCSVEquipos            = importarCSVEquipos;
window.parseCSV                      = parseCSV;
window.autoBackupEquipos             = autoBackupEquipos;
window.restaurarBackupEquiposLocal   = restaurarBackupEquiposLocal;
window.guardarEquipo                 = guardarEquipo;
window.exportarIncidenciaGitHub      = exportarIncidenciaGitHub;
window.exportarIncidenciaLocal       = exportarIncidenciaLocal;
window.exportarRutinaGitHub          = exportarRutinaGitHub;
window.exportarPreventivoGitHub      = exportarPreventivoGitHub;
window.guardarCorrectivo             = guardarCorrectivo;
window.guardarModificativo           = guardarModificativo;
window.exportarCorrectivoGitHub      = exportarCorrectivoGitHub;
window.exportarModificativoGitHub    = exportarModificativoGitHub;

// Llamadas desde HTML dinámico (innerHTML generado en app.js)
window.editWorkOrder                 = editWorkOrder;
window.completeWorkOrder             = completeWorkOrder;
window.cancelWorkOrderEdit           = cancelWorkOrderEdit;
window.saveWorkOrderChanges          = saveWorkOrderChanges;
window.updateWorkOrderOperator       = updateWorkOrderOperator;
window.addSparePart                  = addSparePart;
window.editarMantenimiento           = editarMantenimiento;
window.eliminarMantenimiento         = eliminarMantenimiento;
window.guardarEdicionMantenimiento   = guardarEdicionMantenimiento;
window.updateMaintenanceOperator     = updateMaintenanceOperator;
window.completeMaintenance           = completeMaintenance;
window.editarEquipo                  = editarEquipo;
window.eliminarEquipo                = eliminarEquipo;
window.agregarNuevoRecambio          = agregarNuevoRecambio;
window.guardarEdicionEquipo          = guardarEdicionEquipo;

window.addEventListener('error', function(e) {
  if (e.target.tagName === 'IMG' || e.target.tagName === 'SCRIPT' || e.target.tagName === 'LINK') {
    console.warn('Failed to load resource:', e.target.src || e.target.href);
  }
}, true);

async function _decidirPantallaInicial() {
  try {
    const user = auth.currentUser;

    // Sin sesión Firebase real → loginScreen
    if (!user || user.isAnonymous) {
      if (user && user.isAnonymous) await auth.signOut().catch(() => {});
      showScreen('mainScreen');
      return;
    }

    // Verificar que el usuario sigue activo en Firebase
    let rol = localStorage.getItem('usuarioRol');
    try {
      const snap = await realDb.ref('usuarios/' + user.uid).once('value');
      const perfil = snap.val();
      if (!perfil || perfil.estado !== 'activo') {
        await auth.signOut();
        localStorage.removeItem('usuarioUid');
        localStorage.removeItem('usuarioRol');
        showScreen('mainScreen');
        return;
      }
      // Refrescar datos de perfil en localStorage
      localStorage.setItem('usuarioUid', user.uid);
      localStorage.setItem('usuarioRol', perfil.rol || 'operario');
      localStorage.setItem('usuarioPermisos', JSON.stringify(perfil.permisos || {}));
      localStorage.setItem('usuarioNombre', perfil.nombre || user.email);
      localStorage.setItem('usuarioEmail', user.email);
      rol = perfil.rol || 'operario';
    } catch(e) {
      console.warn('[Auth] Sin red, usando localStorage:', e);
      if (!localStorage.getItem('usuarioUid')) {
        showScreen('mainScreen');
        return;
      }
    }

    // ¿Hay instalación activa con sesión válida?
    const instActiva = localStorage.getItem('instalacionActiva');
    if (instActiva && instActiva !== 'default' && _sesionActiva(instActiva)) {
      // INST() se evalúa al cargar — si no coincide con instalacionActiva, recargar
      if (INST() !== instActiva) {
        window.location.reload();
        return;
      }
      _registrarListenersFirebase();
      showScreen('menuScreen');
      return;
    }

    // Sin instalación activa → selector con nombre usuario visible
    const nombreEl = document.getElementById('loginUsuarioNombre');
    const nombre = localStorage.getItem('usuarioNombre') || '';
    if (nombreEl && nombre) nombreEl.textContent = '✓ ' + nombre;
    const panelBot = document.getElementById('panelBotonesAcceso');
    const panelInst = document.getElementById('panelInstalaciones');
    if (panelBot) panelBot.style.display = 'none';
    if (panelInst) panelInst.style.display = 'flex';
    await cargarInstalaciones();
    showScreen('mainScreen');

  } catch(e) {
    console.error('[_decidirPantallaInicial] Error inesperado:', e);
    showScreen('mainScreen');
  }
}
window._decidirPantallaInicial = _decidirPantallaInicial;

document.addEventListener('DOMContentLoaded', async function() {

  try {
    await new Promise((resolve) => auth.onAuthStateChanged(() => resolve()));

    // --- Decisión de pantalla inicial ---
    await _decidirPantallaInicial();

    document.getElementById('enterBtn').addEventListener('click', async () => {
      const instActiva = localStorage.getItem('instalacionActiva');
    if (instActiva && instActiva !== 'default' && _sesionActiva(instActiva)) {
      // INST() se evalúa al cargar — si no coincide con instalacionActiva, recargar
      if (INST() !== instActiva) {
        window.location.reload();
        return;
      }
      _registrarListenersFirebase();
      showScreen('menuScreen');
      return;
    }
         alert('Selecciona una instalación');
    });
    const _exitBtn = document.getElementById('exitBtn');
    if (_exitBtn) _exitBtn.addEventListener('click', () => window.close());
    const _adminBtnEl = document.getElementById('adminBtn');
    if (_adminBtnEl) _adminBtnEl.addEventListener('click', () => authenticateAdmin());
    const menuAdminBtn = document.getElementById('menuAdminBtn');
    if (menuAdminBtn) menuAdminBtn.addEventListener('click', () => authenticateAdmin());
    const menuExitBtnEl = document.getElementById('menuExitBtn');
    if (menuExitBtnEl) menuExitBtnEl.addEventListener('click', () => volverAInstalaciones());

    // --- Menú de módulos ---
    document.getElementById('incidenciasBtn').addEventListener('click',  () => showScreen('incidenciasScreen'));
    document.getElementById('rutinariasBtn').addEventListener('click',   () => showScreen('rutinariasScreen'));
    document.getElementById('preventivoBtn').addEventListener('click',   () => showScreen('preventivoScreen'));
    document.getElementById('correctivoBtn').addEventListener('click',   () => showScreen('correctivoScreen'));
    document.getElementById('modificativoBtn').addEventListener('click', () => showScreen('modificativoScreen'));

    // --- Módulos protegidos por PIN ---
    document.getElementById('workOrderBtn').addEventListener('click', () => _autenticarYMostrar('workOrderScreen'));
    document.getElementById('equiposBtn').addEventListener('click',   () => _autenticarYMostrar('equiposScreen', 'equipos'));

    // --- Importar JSON de equipos ---
    document.getElementById('equiposJsonFileInput').addEventListener('change', async (e) => {
      if (e.target.files && e.target.files[0]) {
        try {
          await importarBibliotecaEquipos();
        } catch (err) {
          console.error('Error handling file:', err);
          alert('Error al procesar el archivo: ' + err.message);
        }
      }
    });

    // --- Icono de mantenimientos ---
    // iconos de mantenimiento conectados via onclick en HTML

    // --- Carga de datos ---
    await loadFromLocalStorage();

    // Mostrar nombre instalación activa en el título
    const _instActiva = localStorage.getItem('instalacionActiva');
    if (_instActiva) {
      try {
        const _metaSnap = await realDb.ref(`instalaciones/${_instActiva}/meta`).once('value');
        if (_metaSnap.val()) _actualizarTituloInstalacion(_metaSnap.val().nombre);
      } catch(_) {}
    }

    // --- Estado inicial de la UI ---
    checkPendingWorkOrders();
    updateAdminLists();

    // La lista de mantenimientos de Periodicidad se muestra siempre

    updateSelectors();

    const savedEquiposDb = localStorage.getItem(LS_KEY_EQUIPOS);
    if (savedEquiposDb) {
      window.equiposDb = JSON.parse(savedEquiposDb);
      actualizarListaEquipos();
    }

    updateStockIcon();
    actualizarDatalistEquipos();
    if (!localStorage.getItem('backup_equipos_auto')) autoBackupEquipos();
    updateNotificationIcons();
    checkPendingAverias();
    checkPendingTareas();

    // --- Intervalos periódicos ---
    verificarMantenimientosPeriodicos();
    setInterval(verificarMantenimientosPeriodicos, 60000);
    setInterval(checkPastDueMaintenances,          60000);
    setInterval(() => { if (!document.hidden) actualizarBadgeNotificaciones(); }, 180000);
    setInterval(updateStockIcon,                   30000);

    // --- Error en el logo de fondo ---
    document.querySelector('.background-logo').addEventListener('error', (e) => {
      console.error('Error loading background logo:', e);
      e.target.style.backgroundImage = 'none';
    });

  } catch (error) {
    console.error('Error during initialization:', error);
  }
});

function renderCentroOperativo() {
  const el = document.getElementById('centroOperativoResult');
  if (!el) return;

  const uid     = localStorage.getItem('usuarioUid')    || '';
  const nombre  = localStorage.getItem('usuarioNombre') || 'Usuario';
  const rol     = localStorage.getItem('usuarioRol')    || 'operario';
  const mants   = (db.mantenimientosPeriodicos || []).filter(Boolean);
  const averias = (db.workOrdersAverias  || []).filter(Boolean);
  const tareas  = (db.workOrdersTareas   || []).filter(Boolean);
  const todos   = [...averias, ...tareas];
  const ahora   = new Date(); ahora.setHours(0,0,0,0);
  const fin7    = new Date(ahora.getTime() + 7 * 86400000);

  // ── Cálculos planificación (reutiliza calcularProximaFecha) ──
  const items = mants.map(m => {
    const prox = calcularProximaFecha(m); prox.setHours(0,0,0,0);
    return { ...m, prox, diffDias: Math.round((prox - ahora) / 86400000) };
  });
  const nVencidos = items.filter(i => i.diffDias < 0).length;
  const nHoy      = items.filter(i => i.diffDias === 0).length;
  const nSemana   = items.filter(i => i.diffDias > 0 && i.prox <= fin7).length;

  // ── Actividad del usuario autenticado ──
  const misCreadosRaw  = todos.filter(w => w.creadoPorUid === uid);
  const misCompletados = todos.filter(w => w.cerradoPorUid === uid);

  // Últimas 5 acciones (creación o cierre) ordenadas por fecha desc
  const acciones = [
    ...misCreadosRaw.map(w => ({ fecha: w.fechaCreacion || w.fecha, tipo: 'Creó', equipo: w.equipo, desc: w.descripcion || w.averia || '' })),
    ...misCompletados.map(w => ({ fecha: w.fechaFin || w.fechaEjecucion || '', tipo: 'Completó', equipo: w.equipo, desc: w.descripcion || w.averia || '' }))
  ].filter(a => a.fecha).sort((a, b) => new Date(b.fecha) - new Date(a.fecha)).slice(0, 5);

  const fmt = f => f ? new Date(f).toLocaleDateString('es-ES') : '—';
  const sec = (title, html) =>
    `<div style="margin-bottom:12px;padding:10px;border:1px solid var(--border);border-radius:6px">
      <p style="font-weight:700;margin:0 0 8px">${title}</p>${html}</div>`;
  const badge = (label, n, color) =>
    `<div style="flex:1;min-width:80px;padding:8px;border-radius:6px;border:1px solid ${color};text-align:center;background:color-mix(in srgb,${color} 10%,transparent)">
      <div style="font-size:1.3rem;font-weight:700;color:${color}">${n}</div>
      <div style="font-size:0.75rem;color:var(--text)">${label}</div></div>`;

  // ── Accesos rápidos (preparado para futuras asignaciones) ──
  const acceso = (icon, label, screen, fn) =>
    `<button class="button" style="flex:1;min-width:100px" onclick="showScreen('${screen}')${fn ? `;${fn}()` : ''}">${icon} ${label}</button>`;

  el.innerHTML = [
    // Resumen rápido
    `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
      ${badge('Vencidos', nVencidos, 'var(--red)')}
      ${badge('Hoy',      nHoy,      '#f0a500')}
      ${badge('7 días',   nSemana,   'var(--green)')}
    </div>`,

    // Estado instalación
    sec('🏭 Estado de la instalación',
      items.filter(i => i.diffDias < 0).slice(0, 5).map(i =>
        `<p style="font-size:0.83rem;margin:3px 0;color:var(--red)"><strong>${_h(i.equipo)}</strong> — ${_h(i.accion)} (${Math.abs(i.diffDias)}d retraso)</p>`
      ).join('') +
      (nVencidos === 0 ? '<p class="txt-secondary-sm">Sin vencidos ✅</p>' : '') +
      (nVencidos > 5 ? `<p style="font-size:0.78rem;color:var(--text-muted)">...y ${nVencidos - 5} más. Ver Planificación.</p>` : '')
    ),

    // Actividad del usuario
    sec(`👤 Mi actividad — ${_h(nombre)}`,
      `<p style="font-size:0.8rem;color:var(--text);margin:0 0 6px">
        Creados: <strong>${misCreadosRaw.length}</strong> &nbsp;·&nbsp; Completados: <strong>${misCompletados.length}</strong>
      </p>` +
      (acciones.length
        ? acciones.map(a =>
            `<p style="font-size:0.82rem;margin:3px 0"><span class="opacity-muted">${fmt(a.fecha)}</span> · <strong>${a.tipo}</strong> ${_h(a.equipo) || ''} — ${a.desc.slice(0,50)}${a.desc.length>50?'…':''}</p>`
          ).join('')
        : '<p class="txt-secondary-sm">Sin actividad registrada todavía</p>')
    ),

    // Accesos rápidos
    sec('⚡ Accesos rápidos',
      `<div style="display:flex;gap:8px;flex-wrap:wrap">
        ${acceso('📅','Planificación','planificacionScreen','renderPlanificacion')}
        ${rol === 'admin' ? acceso('🔥','Auditoría','adminAuditoriaScreen','renderAuditoriaActivos') : ''}
      </div>`)
  ].join('');

  // ── Vista admin: todas las tareas vencidas y su asignación ──
  if (rol === 'admin') {
    const mantsVencidos  = items.filter(i => i.diffDias < 0);
    const tareasVencidas = todos.filter(t => t && (!t.estado || t.estado === 'pendiente' || t.estado === 'en_curso') && t.fechaProgramada && new Date(t.fechaProgramada) < ahora);
    const todasVenc = [
      ...mantsVencidos.map(m => ({ ...m, _tipo: 'periodico' })),
      ...tareasVencidas.map(t => ({ ...t, _tipo: 'tarea' }))
    ];
    const cuerpoVenc = !todasVenc.length
      ? '<p class="txt-secondary-sm">No hay tareas vencidas ✅</p>'
      : todasVenc.map(t => {
          const etiqueta = [t.equipo, t.accion || t.descripcion].filter(Boolean).join(' — ');
          const asignado = _getAsignadosNombres(t).join(', ') || t.asignadoAExterno || '<span class="opacity-muted">Sin asignar</span>';
          return '<div style="margin-bottom:8px;padding:6px 8px;border-radius:5px;border:1px solid var(--red)">'
            + '<p style="font-size:0.83rem;font-weight:600;margin:0 0 3px">⚠ ' + etiqueta + (t._tipo === 'periodico' ? '' : prioridadBadgeHtml(t.prioridad)) + '</p>'
            + '<p style="font-size:0.78rem;margin:0">Asignado a: ' + asignado + '</p>'
            + '</div>';
        }).join('');
    el.innerHTML += sec('🔥 Tareas vencidas (todas, vista admin)', cuerpoVenc);
  }

  const misMants  = mants.filter(m => _getAsignadosUids(m).includes(uid));
  const misTareas = todos.filter(t => _getAsignadosUids(t).includes(uid) && (!t.estado || t.estado === 'pendiente' || t.estado === 'en_curso'));
  const todasAsig = [
    ...misMants.map(m => ({ ...m, _tipo: 'periodico' })),
    ...misTareas.map(t => ({ ...t, _tipo: 'tarea' }))
  ];
  const cuerpoAsig = !todasAsig.length
    ? '<p class="txt-secondary-sm">No tienes tareas asignadas pendientes ✅</p>'
    : todasAsig.map(t => {
        const etiqueta = [t.equipo, t.accion || t.descripcion].filter(Boolean).join(' — ');
        const venc = t._tipo === 'periodico' ? esMantenimientoVencido(t) : !!(t.fechaProgramada && new Date(t.fechaProgramada) < ahora);
        const otrosNombres = _getAsignadosNombres(t).filter(n => n !== nombre);
        const partesJunto = t.asignadoAExterno ? [...otrosNombres, t.asignadoAExterno] : otrosNombres;
        const htmlJunto = partesJunto.length ? '<p style="font-size:0.78rem;opacity:0.7;margin:0 0 4px">Junto a: ' + partesJunto.join(', ') + '</p>' : '';
        return '<div style="margin-bottom:10px;padding:8px;border-radius:5px;border:1px solid ' + (venc ? 'var(--red)' : 'var(--border)') + '">'
          + '<p style="font-size:0.85rem;font-weight:600;margin:0 0 4px">' + (venc ? '⚠ ' : '') + etiqueta + (t._tipo === 'periodico' ? '' : prioridadBadgeHtml(t.prioridad)) + '</p>'
          + htmlJunto
          + '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">'
          + '<input type="date" id="conf-fecha-' + t.id + '" style="font-size:0.8rem;flex:1" value="' + _hoyISO() + '">'
          + '<input type="text" id="conf-obs-' + t.id + '" style="font-size:0.8rem;flex:2" placeholder="Observaciones...">'
          + '<button class="button button--sm" onclick="confirmarTareaRealizada(\'' + t.id + '\',\'' + t._tipo + '\')">✅ Confirmar</button>'
          + '</div></div>';
      }).join('');
  el.innerHTML += sec('📋 Mis tareas asignadas', cuerpoAsig);

  // ── Aviso temprano: próximas a vencer (5 días) ──
  const fin5 = new Date(ahora.getTime() + 5 * 86400000);
  const baseM = rol === 'admin' ? mants : misMants;
  const baseT = rol === 'admin' ? todos.filter(t => !t.estado || t.estado === 'pendiente' || t.estado === 'en_curso') : misTareas;
  const proximasMants = baseM.filter(m => {
    const prox = calcularProximaFecha(m); prox.setHours(0,0,0,0);
    return prox > ahora && prox <= fin5;
  });
  const proximasTareas = baseT.filter(t => {
    if (!t.fechaProgramada) return false;
    const f = new Date(t.fechaProgramada); f.setHours(0,0,0,0);
    return f > ahora && f <= fin5;
  });
  const proximas = [
    ...proximasMants.map(m => ({ ...m, _tipo: 'periodico' })),
    ...proximasTareas.map(t => ({ ...t, _tipo: 'tarea' }))
  ];
  if (proximas.length) {
    const cuerpoProx = proximas.map(t => {
      const etiqueta = [t.equipo, t.accion || t.descripcion].filter(Boolean).join(' — ');
      const fechaRef = t._tipo === 'periodico' ? calcularProximaFecha(t) : new Date(t.fechaProgramada);
      const asignado = rol === 'admin' ? (_getAsignadosNombres(t).join(', ') || t.asignadoAExterno || 'Sin asignar') : '';
      return '<div style="margin-bottom:8px;padding:6px 8px;border-radius:5px;border:1px solid orange;background:color-mix(in srgb,orange 8%,transparent)">'
        + '<p style="font-size:0.83rem;font-weight:600;margin:0 0 3px">🔔 ' + etiqueta + (t._tipo === 'periodico' ? '' : prioridadBadgeHtml(t.prioridad)) + '</p>'
        + '<p style="font-size:0.78rem;margin:0">Vence: ' + fechaRef.toLocaleDateString('es-ES') + (asignado ? ' · Asignado a: ' + asignado : '') + '</p>'
        + '</div>';
    }).join('');
    el.innerHTML += sec(rol === 'admin' ? '🔔 Próximas a vencer — todas (5 días)' : '🔔 Próximas a vencer (5 días)', cuerpoProx);
  }
}
window.renderCentroOperativo = renderCentroOperativo;

async function confirmarTareaRealizada(id, tipo) {
  const fecha = document.getElementById(`conf-fecha-${id}`)?.value;
  const obs   = document.getElementById(`conf-obs-${id}`)?.value || '';
  if (!fecha) { alert('Indica la fecha de ejecución.'); return; }
  const _item = tipo === 'periodico'
    ? db.mantenimientosPeriodicos.find(m => String(m.id) === String(id))
    : db.workOrdersTareas.find(t => String(t.id) === String(id));
  const _nombreItem = _item ? (_item.equipo || _item.accion || _item.descripcion || 'esta tarea') : 'esta tarea';
  if (!confirm(`¿Confirmar como realizado: "${_nombreItem}"?`)) return;
  const autor = {
    uid:    localStorage.getItem('usuarioUid')    || '',
    nombre: localStorage.getItem('usuarioNombre') || '',
    email:  localStorage.getItem('usuarioEmail')  || ''
  };
  try {
    if (tipo === 'periodico') {
      const idx = db.mantenimientosPeriodicos.findIndex(m => String(m.id) === String(id));
      if (idx === -1) { alert('Tarea no encontrada.'); return; }
      db.mantenimientosPeriodicos[idx].fechaUltimaEjecucion = fecha;
      db.mantenimientosPeriodicos[idx].ultimaObservacion    = obs;
      db.mantenimientosPeriodicos[idx].confirmadoPorUid     = autor.uid;
      db.mantenimientosPeriodicos[idx].confirmadoPorNombre  = autor.nombre;
      db.mantenimientosPeriodicos[idx].fechaConfirmacion    = new Date().toISOString();
      if (!db.mantenimientosPeriodicos[idx].historial) db.mantenimientosPeriodicos[idx].historial = [];
      db.mantenimientosPeriodicos[idx].historial.push({ fecha, obs, uid: autor.uid, nombre: autor.nombre });
      await realDb.ref(`instalaciones/${INST()}/mantenimientosPeriodicos`).set(db.mantenimientosPeriodicos);
      _archivarHistorialTrabajo({
        origen:      db.mantenimientosPeriodicos[idx].tipo === 'preventivo' ? 'preventivo' : 'tareaOperativa',
        equipo:      db.mantenimientosPeriodicos[idx].equipo,
        descripcion: db.mantenimientosPeriodicos[idx].accion || obs,
        fecha,
        uid:         autor.uid,
        nombre:      autor.nombre
      });
      if (HISTORIAL_PERIODICOS_EN_EQUIPO && db.mantenimientosPeriodicos[idx].equipo) await _guardarHistorialEquipo(db.mantenimientosPeriodicos[idx].equipo, {
        fecha, descripcion: db.mantenimientosPeriodicos[idx].accion || obs,
        tipo: db.mantenimientosPeriodicos[idx].tipo === 'preventivo' ? 'preventivo' : 'tarea'
      });
    } else {
      const idx = db.workOrdersTareas.findIndex(t => String(t.id) === String(id));
      if (idx === -1) { alert('Tarea no encontrada.'); return; }
      db.workOrdersTareas[idx].estado              = 'completado';
      db.workOrdersTareas[idx].fechaEjecucion      = fecha;
      db.workOrdersTareas[idx].observaciones       = obs;
      db.workOrdersTareas[idx].confirmadoPorUid    = autor.uid;
      db.workOrdersTareas[idx].confirmadoPorNombre = autor.nombre;
      db.workOrdersTareas[idx].fechaConfirmacion   = new Date().toISOString();
      await realDb.ref(`instalaciones/${INST()}/workOrdersTareas`).set(db.workOrdersTareas);
      _archivarHistorialTrabajo({
        origen:      'parteTrabajo',
        equipo:      db.workOrdersTareas[idx].equipo,
        descripcion: db.workOrdersTareas[idx].descripcion,
        fecha,
        uid:         autor.uid,
        nombre:      autor.nombre
      });
      if (db.workOrdersTareas[idx].equipo) await _guardarHistorialEquipo(db.workOrdersTareas[idx].equipo, {
        fecha, descripcion: db.workOrdersTareas[idx].descripcion, tipo: 'parte'
      });
    }
    await saveToLocalStorage();
    alert('✅ Tarea confirmada correctamente.');
    renderCentroOperativo();
  } catch(e) { alert('Error al confirmar: ' + e.message); }
}
window.confirmarTareaRealizada = confirmarTareaRealizada;

function renderPlanificacion() {
  const resEl = document.getElementById('planificacionResumen');
  const el    = document.getElementById('planificacionResult');
  if (!el || !resEl) return;

  const mants  = _filtrarPorRol((db.mantenimientosPeriodicos || []).filter(Boolean));
  const ahora  = new Date(); ahora.setHours(0,0,0,0);
  const fin7   = new Date(ahora.getTime() + 7  * 86400000);
  const fin30  = new Date(ahora.getTime() + 30 * 86400000);

  const fmt = d => d.toLocaleDateString('es-ES', { day:'2-digit', month:'2-digit', year:'numeric' });

  // Enriquecer con próxima fecha calculada
  const items = mants.map(m => {
    const prox = calcularProximaFecha(m);
    prox.setHours(0,0,0,0);
    const diffMs   = prox.getTime() - ahora.getTime();
    const diffDias = Math.round(diffMs / 86400000);
    // zona desde equiposDb si está disponible
    const eq = (window.equiposDb?.equiposGuardados || []).find(e => e && (e.equipo||'').trim().toLowerCase() === (m.equipo||'').trim().toLowerCase());
    return { ...m, prox, diffDias, zona: eq?.zona || '' };
  });

  const vencidos  = items.filter(i => i.diffDias < 0).sort((a,b) => a.diffDias - b.diffDias);
  const hoy       = items.filter(i => i.diffDias === 0);
  const prox7     = items.filter(i => i.diffDias > 0 && i.prox <= fin7).sort((a,b) => a.prox - b.prox);
  const prox30    = items.filter(i => i.diffDias > 0 && i.prox <= fin30).sort((a,b) => a.prox - b.prox);

  // Semáforo antigüedad vencidos
  const vAmbar  = vencidos.filter(i => Math.abs(i.diffDias) <= 7);
  const vNaranja= vencidos.filter(i => Math.abs(i.diffDias) > 7 && Math.abs(i.diffDias) <= 30);
  const vRojo   = vencidos.filter(i => Math.abs(i.diffDias) > 30);

  // Correctivos abiertos en memoria para cruce
  const correctivosAbiertos = (db.workOrdersAverias || []).filter(w => w && w.estado === 'en_curso');

  // Resumen semana actual
  const inicioSemana = new Date(ahora); inicioSemana.setDate(ahora.getDate() - ahora.getDay() + 1);
  const finSemana    = new Date(inicioSemana.getTime() + 6 * 86400000);
  const enSemana     = d => { const f = new Date(d); return f >= inicioSemana && f <= finSemana; };
  const mantCompletados = (db.mantenimientosPeriodicos || []).filter(m =>
    m && m.fechaUltimaEjecucion && enSemana(m.fechaUltimaEjecucion));
  const correctivosCerrados = (db.workOrdersAverias || []).filter(w =>
    w && w.estado === 'completado' && w.fechaEjecucion && enSemana(w.fechaEjecucion));
  const incidenciasResueltas = (db.workOrders || []).filter(w =>
    w && w.estado === 'completado' && w.fechaEjecucion && enSemana(w.fechaEjecucion));

  // Helpers
  const badge = (label, n, color) =>
    `<div style="padding:8px 14px;border-radius:6px;border:1px solid ${color};font-size:0.83rem;background:color-mix(in srgb,${color} 10%,transparent)">
      <strong style="color:${color}">${n}</strong> ${label}</div>`;

  const sec = (title, html) =>
    `<div class="panel-sec">
      <p style="font-weight:700;margin:0 0 8px">${title}</p>${html}</div>`;

  const filaSimple = i => {
    const asig = _getAsignadosNombres(i).length ? `<span style="font-size:0.78rem;opacity:0.7"> · 👤 ${_h(_getAsignadosNombres(i).join(', '))}</span>` : '';
    return `<p class="txt-secondary-sm"><strong>${_h(i.equipo)}</strong> — ${_h(i.accion)}${asig}</p>`;
  };

  const filaVencido = i => {
    const dias = Math.abs(i.diffDias);
    const icono = dias > 30 ? '🔴' : dias > 7 ? '🟠' : '🟡';
    const tieneCorrectivo = correctivosAbiertos.some(w =>
      (w.equipo||'').trim().toLowerCase() === (i.equipo||'').trim().toLowerCase());
    const avisoCorrectivo = tieneCorrectivo
      ? `<span style="font-size:0.75rem;color:#f0a500;margin-left:6px">⚠ Correctivo abierto</span>` : '';
    return `<p style="font-size:0.83rem;margin:4px 0;color:var(--text)">
      ${icono} <strong>${_h(i.equipo)}</strong> — ${_h(i.accion)}
      <span style="opacity:0.65;font-size:0.8rem">(${dias}d retraso)</span>${avisoCorrectivo}</p>`;
  };

  // Resumen superior con desglose vencidos
  const desglose = vencidos.length
    ? `<span style="font-size:0.78rem;opacity:0.8"> 🟡${vAmbar.length} 🟠${vNaranja.length} 🔴${vRojo.length}</span>` : '';
  resEl.innerHTML =
    `<div style="padding:8px 14px;border-radius:6px;border:1px solid var(--red);font-size:0.83rem;background:color-mix(in srgb,var(--red) 10%,transparent)">
      <strong style="color:var(--red)">${vencidos.length}</strong> Vencidos${desglose}</div>` +
    badge('Hoy',     hoy.length,    '#f0a500') +
    badge('7 días',  prox7.length,  'var(--green)') +
    badge('30 días', prox30.length, 'var(--text)');

  // Agrupar por fecha
  const agruparPorFecha = arr => {
    const map = {};
    arr.forEach(i => { const k = fmt(i.prox); if (!map[k]) map[k] = []; map[k].push(i); });
    return map;
  };
  const renderAgrupado = arr => {
    const grupos = agruparPorFecha(arr);
    if (!Object.keys(grupos).length) return '<p class="txt-secondary-sm">Sin tareas</p>';
    return Object.entries(grupos).map(([fecha, its]) =>
      `<p style="font-size:0.8rem;color:var(--text);margin:8px 0 2px;font-weight:600">${fecha}</p>` +
      its.map(filaSimple).join('')
    ).join('');
  };

  // Carga por zona
  const zonaMap = {};
  prox30.forEach(i => { if (!i.zona) return; zonaMap[i.zona] = (zonaMap[i.zona] || 0) + 1; });
  const zonaHtml = Object.keys(zonaMap).length
    ? Object.entries(zonaMap).sort((a,b) => b[1]-a[1]).map(([z,n]) =>
        `<p class="txt-secondary-sm">${z} <span style="opacity:0.5">········</span> <strong>${n}</strong> tarea(s)</p>`
      ).join('')
    : '<p class="txt-secondary-sm">Sin datos de zona disponibles</p>';

  el.innerHTML = [
    sec('🔴 Mantenimientos vencidos',
      vencidos.length ? vencidos.map(filaVencido).join('')
        : '<p class="txt-secondary-sm">Ninguno ✅</p>'),
    sec('🟡 Mantenimientos para hoy',
      hoy.length ? hoy.map(filaSimple).join('')
        : '<p class="txt-secondary-sm">Ninguno para hoy</p>'),
    sec('📅 Próximos 7 días', renderAgrupado(prox7)),
    sec('📆 Próximos 30 días', renderAgrupado(prox30)),
    sec('📋 Resumen semana actual',
      `<p class="txt-secondary-sm">✅ Mantenimientos completados: <strong>${mantCompletados.length}</strong></p>` +
      `<p class="txt-secondary-sm">🔧 Correctivos cerrados: <strong>${correctivosCerrados.length}</strong></p>` +
      `<p class="txt-secondary-sm">⚠️ Incidencias resueltas: <strong>${incidenciasResueltas.length}</strong></p>`),
    sec('📍 Carga por zona (30 días)', zonaHtml)
  ].join('');
}
window.renderPlanificacion = renderPlanificacion;

function exportarPlanificacionXLSX() {
  const mants = _filtrarPorRol((db.mantenimientosPeriodicos || []).filter(Boolean));
  const ahora = new Date(); ahora.setHours(0,0,0,0);

  const items = mants.map(m => {
    const prox = calcularProximaFecha(m); prox.setHours(0,0,0,0);
    const diffDias = Math.round((prox.getTime() - ahora.getTime()) / 86400000);
    const eq = (window.equiposDb?.equiposGuardados || []).find(e => e && (e.equipo||'').trim().toLowerCase() === (m.equipo||'').trim().toLowerCase());
    return { ...m, prox, diffDias, zona: eq?.zona || '' };
  }).sort((a, b) => a.prox - b.prox);

  if (!items.length) { alert('No hay mantenimientos periódicos para exportar.'); return; }

  const filas = items.map(i => ({
    'Equipo':          i.equipo || '',
    'Acción':          i.accion || '',
    'Zona':            i.zona || '',
    'Periodicidad (d)': i.periodicidad || '',
    'Próxima fecha':   i.prox.toLocaleDateString('es-ES'),
    'Estado':          i.diffDias < 0 ? 'Vencido' : i.diffDias === 0 ? 'Hoy' : 'Programado',
    'Días retraso':    i.diffDias < 0 ? Math.abs(i.diffDias) : 0,
    'Asignado a':      _getAsignadosNombres(i).join(', ') || i.asignadoAExterno || 'Sin asignar'
  }));

  const blob = crearExcelBlob(filas, 'Planificación');
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = `planificacion_${_hoyISO()}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
window.exportarPlanificacionXLSX = exportarPlanificacionXLSX;

/* ═══════════════════════════════════════════════════════════════════════════
   CUADRANTE LABORAL — turnos, fines de semana, festivos, puentes y horas
   · Motor (lógica pura): cuadranteGenerar / cuadranteProponerFestivos / cuadranteHoras
   · Pantalla propia (se monta sola; no depende de index.html ni styles.css)
   · Datos en Firebase a nivel de equipo:  cuadrante/config · cuadrante/indice · cuadrante/anios/{año}
   ═══════════════════════════════════════════════════════════════════════════ */
/* ═══════════ MOTOR DEL CUADRANTE (lógica pura, sin dependencias) ═══════════
   Genera la rejilla anual de turnos. Reglas:
   - Tarde: ciclo semanal (lunes-viernes) entre los PUESTOS de tarde.
   - Fin de semana: ciclo semanal (sábado+domingo) entre los PUESTOS de fin de semana.
   - Festivos nacionales/autonómicos: libres para todos salvo quien los trabaja (FT).
   - Festivos locales: FL para cada operario en sus fechas.
   El ciclo avanza por PUESTO (no por persona): si cambia la plantilla, se cambia
   quién ocupa el puesto sin romper la rotación. */
const CQ_MS = 86400000;
function cqIso(d) { return d.toISOString().slice(0, 10); }
function cqDate(s) { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); }
function cqLunes(d) { const x = new Date(d.getTime()); const wd = (x.getUTCDay() + 6) % 7; return new Date(x.getTime() - wd * CQ_MS); }

function cuadranteGenerar(cfg) {
  const { year, operarios, puestosFin, posFin0, puestosTarde, posTarde0 } = cfg;
  const festivos = new Set(cfg.festivos || []);
  const trabajados = cfg.festivosTrabajados || {};   // { 'YYYY-MM-DD': [ids] }
  const excl = cfg.excluidos || {};
  const locales = cfg.locales || {};                 // { id: ['YYYY-MM-DD', ...] }
  const manual = cfg.manual || {};                   // { id: { 'YYYY-MM-DD': 'COD' } }  correcciones
  const tardeSem = cfg.tardeSem || {};   // tarde semanal complementaria: { id: { dia: 0-4 } }
  const grid = {}; operarios.forEach(id => { grid[id] = {}; });

  const ini = new Date(Date.UTC(year, 0, 1)), fin = new Date(Date.UTC(year, 11, 31));
  const lunes0 = cqLunes(ini);
  let sabados = 0;                                   // sábados transcurridos en el año
  for (let t = ini.getTime(); t <= fin.getTime(); t += CQ_MS) {
    const d = new Date(t), iso = cqIso(d), wd = (d.getUTCDay() + 6) % 7;  // 0=lun … 6=dom
    const semana = Math.round((cqLunes(d).getTime() - lunes0.getTime()) / (7 * CQ_MS));
    const tarde = puestosTarde[(posTarde0 + semana) % puestosTarde.length];
    let finde = null;
    if (wd === 5) finde = puestosFin[(posFin0 + sabados) % puestosFin.length];
    if (wd === 6) finde = puestosFin[(posFin0 + sabados - 1 + puestosFin.length * 2) % puestosFin.length];
    const esFestivoGen = festivos.has(iso);
    operarios.forEach(id => {
      let c; const esFestivo = esFestivoGen && !(excl[id] || []).includes(iso);
      if (wd <= 4) {
        if (esFestivo) c = (trabajados[iso] || []).includes(id) ? 'FT' : 'L';
        else c = id === tarde ? 'T' : 'M';
      } else {
        if (id === finde) c = esFestivo ? 'FT' : (wd === 5 ? 'FS' : 'FD'); else c = 'L';
      }
      if ((locales[id] || []).includes(iso)) c = 'FL';
      if (manual[id] && manual[id][iso]) c = manual[id][iso];
      if (c === 'M' && wd <= 4 && tardeSem[id] && tardeSem[id].dia === wd) c = 'MT';   // mañana + tarde semanal complementaria
      grid[id][iso] = c;
    });
    if (wd === 5) sabados++;
  }
  // Estado para continuar el año siguiente
  const lunesSig = cqLunes(new Date(Date.UTC(year + 1, 0, 1)));
  const semSig = Math.round((lunesSig.getTime() - lunes0.getTime()) / (7 * CQ_MS));
  const posTardeSig = (posTarde0 + semSig) % puestosTarde.length;
  // primer sábado del año siguiente: si 1-ene es sábado, ese día; si no, el próximo
  const posFinSig = (posFin0 + sabados) % puestosFin.length;
  return { grid, estado: { posFin: posFinSig, posTarde: posTardeSig } };
}

// Horas anuales según los valores del convenio (como la hoja de cálculo)
function cuadranteHoras(gridOperario, p) {
  // p: { horasDia, horasSabado, horasDomingo, horasFT, horasFL, diasVacaciones }
  const cnt = {}; Object.values(gridOperario).forEach(c => { cnt[c] = (cnt[c] || 0) + 1; });
  const M = cnt.M || 0, T = cnt.T || 0, MT = cnt.MT || 0;
  const h = {
    M: (M + MT - p.diasVacaciones) * p.horasDia, T: T * p.horasDia, MT: MT * (p.horasTardeSem || 0),
    FS: (cnt.FS || 0) * p.horasSabado, FD: (cnt.FD || 0) * p.horasDomingo,
    FT: (cnt.FT || 0) * p.horasFT, FL: (cnt.FL || 0) * p.horasFL
  };
  h.total = Object.values(h).reduce((a, b) => a + b, 0);
  return { cnt, h };
}

/* ═══════════ PROPUESTA DE REPARTO DE FESTIVOS Y PUENTES (equitativa y con rotación entre años) ═══════════
   - Puente = racha de 3 o más días libres seguidos (festivos + fines de semana pegados). Pesa más cuanto más larga:
     cada festivo de una racha de N días pesa ×(1 + 0,25·(N−2)); una racha de 4 pesa más que una de 3.
   - Carga de cada operario = peso de los festivos trabajados (FT, incluidos los de su fin de semana) − peso de los
     festivos entre semana que le aplican. Cada festivo o bloque seguido se da a quien tiene menos carga, para igualar lo DISFRUTADO.
   - A igualdad, a quien menos veces lo ha trabajado (histórico por festivo y por puntos de puente, guardado en estado.histFest).
   - Si la racha incluye un fin de semana que ya trabaja alguien, se prefiere a esa persona (trabaja seguido y los demás descansan).
   - Un festivo que no aplica a alguien lo trabaja esa persona con normalidad: queda cubierto y no genera FT ni puente.
   estado.puentesCiclo = ids que ya hicieron puente en el ciclo vigente; se reinicia al completarse. */
function cuadranteProponerFestivos(cfg) {
  const { year, operarios, festivos, grid } = cfg;
  const excl = cfg.excluidos || {}, estado = cfg.estado || {};
  const aplica = (id, fs) => fs.every(f => !(excl[id] || []).includes(f));
  const cubierto = f => operarios.some(id => (excl[id] || []).includes(f));
  const puentesCiclo = new Set(estado.puentesCiclo || []);
  const hist = JSON.parse(JSON.stringify(estado.histFest || {}));
  const fest = [...festivos].sort(), esFest = new Set(fest), wdT = t => (new Date(t).getUTCDay() + 6) % 7, wdOf = iso => wdT(cqDate(iso).getTime()), pas = _cqPascua(year);
  const libre = t => wdT(t) >= 5 || esFest.has(cqIso(new Date(t)));
  const limites = f => { const t = cqDate(f).getTime(); let a = t, b = t; while (libre(a - CQ_MS)) a -= CQ_MS; while (libre(b + CQ_MS)) b += CQ_MS; return [a, b]; };
  const racha = f => { const [a, b] = limites(f); return Math.round((b - a) / CQ_MS) + 1; };
  const clave = iso => { const off = Math.round((cqDate(iso) - pas) / CQ_MS); return (off >= -3 && off <= 1) ? 'pascua' + (off >= 0 ? '+' : '') + off : iso.slice(5); };
  const BASE = { '01-01': 1.5, '12-25': 1.5, 'pascua-2': 1.5 };
  const peso = f => (BASE[clave(f)] || 1) * (1 + 0.25 * Math.max(0, racha(f) - 2));
  const rot = (k, id) => ((hist[k] || {})[id] || 0), ptsPuente = id => rot('_puentes', id);
  const entreSemana = fest.filter(f => wdOf(f) <= 4);
  const trabajados = {}, puentes = [], carga = {}, dias = {};
  operarios.forEach(id => {
    const ft = Object.keys(grid[id] || {}).filter(d => grid[id][d] === 'FT');
    dias[id] = ft.length;
    carga[id] = ft.reduce((a, d) => a + peso(d), 0) - entreSemana.filter(f => aplica(id, [f])).reduce((a, f) => a + peso(f), 0);
  });
  const LAM = { '01-01': 2, '12-25': 2, 'pascua-2': 2, 'pascua-3': 2, 'pascua+1': 1.5, '01-06': 1.5 };   // cuánto pesa haber trabajado ya ese festivo (rotación entre años)
  const puntos = (id, fs, pref, esPuente) => carga[id] + fs.reduce((s, f) => s + (LAM[clave(f)] || 0.75) * rot(clave(f), id), 0) + (id === pref ? -0.8 : 0) + (esPuente ? (puentesCiclo.has(id) ? 0.5 : 0) + 0.5 * ptsPuente(id) : 0);
  const elegir = (fs, pref, esPuente) => {
    let c = operarios.filter(id => aplica(id, fs)); if (!c.length) c = operarios.slice();
    if (esPuente) { let libres = c.filter(id => !puentesCiclo.has(id)); if (!libres.length) { puentesCiclo.clear(); libres = c; } c = libres; }
    return c.slice().sort((a, b) => puntos(a, fs, pref, esPuente) - puntos(b, fs, pref, esPuente) || operarios.indexOf(a) - operarios.indexOf(b))[0];
  };
  const dar = (id, fechas, L) => {
    fechas.forEach(f => { (trabajados[f] = trabajados[f] || []).push(id); carga[id] += peso(f); dias[id]++; });
    if (L >= 3) { puentesCiclo.add(id); puentes.push({ fechas, id, tipo: 'puente de ' + L + ' días', dias: L }); (hist._puentes = hist._puentes || {})[id] = ptsPuente(id) + (L - 2); }
  };

  const usados = new Set(entreSemana.filter(cubierto));
  const bloques = []; let act = [];
  entreSemana.forEach(f => { if (usados.has(f)) return; if (act.length && (cqDate(f) - cqDate(act[act.length - 1])) === CQ_MS) act.push(f); else { if (act.length) bloques.push(act); act = [f]; } });
  if (act.length) bloques.push(act);
  const items = bloques.map(fs => {
    const L = racha(fs[0]), [a, b] = limites(fs[0]); let pref = null;
    if (L >= 3) for (let t = a; t <= b && !pref; t += CQ_MS) if (wdT(t) >= 5) pref = operarios.find(o => ['FS', 'FD', 'FT'].includes((grid[o] || {})[cqIso(new Date(t))])) || null;
    return { fs, L, pref };
  });
  // Primero los más pesados (puentes largos y festivos señalados), luego el resto
  items.sort((x, y) => y.fs.reduce((s, f) => s + peso(f), 0) - x.fs.reduce((s, f) => s + peso(f), 0) || y.fs.length - x.fs.length || x.fs[0].localeCompare(y.fs[0]));
  items.forEach(it => { const id = elegir(it.fs, it.pref, it.L >= 3); dar(id, it.fs, it.L); it.fs.forEach(f => usados.add(f)); });
  // Histórico por festivo para rotar entre años (cuenta todos los FT del año, también los de fin de semana)
  const suma = (f, id) => { const k = clave(f); (hist[k] = hist[k] || {})[id] = rot(k, id) + 1; };
  operarios.forEach(id => Object.keys(grid[id] || {}).filter(d => grid[id][d] === 'FT').forEach(d => suma(d, id)));
  Object.keys(trabajados).forEach(f => trabajados[f].forEach(id => suma(f, id)));
  return { festivosTrabajados: trabajados, puentes, estado: { puentesCiclo: [...puentesCiclo], histFest: hist }, diasPorOperario: dias };
}


const CQ_BASE   = 'cuadrante';
const CQ_MESES  = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
const CQ_DIASEM = ['L','M','X','J','V','S','D'];
const CQ_CODIGOS = { M:'Mañana', T:'Tarde', MT:'Mañana + tarde', L:'Libre', FS:'Sábado', FD:'Domingo', FT:'Festivo trabajado', FL:'Festivo local' };
const CQ_HORAS_DEF = { horasDia:7.25, horasSabado:5, horasDomingo:5, horasFT:5, horasFL:0, diasVacaciones:23, convenio:1720 };
const CQ_HORAS_ETQ = { horasDia:'Horas día L-V (mañana/tarde)', horasSabado:'Horas sábado', horasDomingo:'Horas domingo', horasFT:'Horas festivo trabajado', horasFL:'Horas festivo local', diasVacaciones:'Días de vacaciones a descontar', convenio:'Horas del convenio' };
let _cq = { usuarios: [], cacheMenu: null, config: null, indice: [], pub: {}, docs: {}, anio: null, mes: 0, filtro: '', borrador: null, cfgEdit: null, festivosEdit: [], excl: {}, tab: 'consulta', montado: false };

function _cqEsc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c])); }
function _cqEsAdmin() { return localStorage.getItem('usuarioRol') === 'admin'; }
function _cqSlug(n) { return String(n).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || ('op' + Date.now()); }
function _cqRef(sub) { return realDb.ref(CQ_BASE + (sub ? '/' + sub : '')); }
function _cqAnioBisiesto(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }
function _cqPascua(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(y, mes - 1, dia));
}
function _cqMsg(texto, ok) {
  const el = document.getElementById('cqMensaje'); if (!el) return;
  el.textContent = texto || ''; el.className = 'cq-mensaje' + (texto ? (ok === 'aviso' ? ' cq-aviso' : ok ? ' cq-ok' : ' cq-error') : '');
}
function _cqErrorLegible(e) {
  if (e && e.code === 'PERMISSION_DENIED') return 'Firebase no permite acceder a «cuadrante». En las reglas de Realtime Database añade: "cuadrante": { ".read": "auth != null", ".write": "auth != null" }';
  return (e && e.message) || String(e);
}

/* ── Datos de arranque (deducidos de tus cuadrantes 2025 y 2026) ── */
function _cqConfigSemilla2026() {
  const nombres = ['Soto', 'Juanma/Alex', 'Alejandro N', 'Alejandro PL', 'Chema', 'Fran'];
  const id = n => _cqSlug(n);
  return {
    operarios: nombres.map(n => ({ id: id(n), nombre: n, uid: '' })),
    puestosFin: nombres.map(id),
    puestosTarde: ['Fran', 'Soto', 'Juanma/Alex', 'Chema'].map(id),
    horas: { ...CQ_HORAS_DEF },
    semilla: { desdeAnio: 2027, finId: id('Chema'), tardeId: id('Chema'), puentesCiclo: ['Soto', 'Fran', 'Alejandro PL'].map(id) }
  };
}
/* Perfil de cada operario («calendario a la carta»): fines de semana, festivos, jornada y tarde semanal */
function _cqPerfil(o) {
  const lv = !!o.lv, h = parseFloat(String(o.horasDia).replace(',', '.')), th = parseFloat(String(o.tardeHoras).replace(',', '.'));
  const td = (o.tardeDia === '' || o.tardeDia == null) ? null : Number(o.tardeDia);
  return { finde: o.finde !== false && !lv, fest: o.fest !== false && !lv, horasDia: h > 0 ? h : null, tardeDia: (td >= 0 && td <= 4) ? td : null, tardeHoras: th > 0 ? th : 0 };
}
function _cqParamsOp(p, o) { const f = _cqPerfil(o || {}); return Object.assign({}, p, { horasDia: f.horasDia || p.horasDia, horasTardeSem: f.tardeHoras }); }
function _cqConfigVacia() { return { operarios: [], puestosFin: [], puestosTarde: [], horas: { ...CQ_HORAS_DEF }, semilla: null }; }
function _cqNormalizarConfig(c) {
  const s = c.semilla || null;
  return { operarios: c.operarios || [], puestosFin: c.puestosFin || [], puestosTarde: c.puestosTarde || [],
           horas: { ...CQ_HORAS_DEF, ...(c.horas || {}) },
           semilla: s ? { desdeAnio: s.desdeAnio, finId: s.finId, tardeId: s.tardeId, puentesCiclo: s.puentesCiclo || [] } : null };
}
function _cqNormalizarDoc(d) {
  const est = e => ({ ...(e || {}), puentesCiclo: (e && e.puentesCiclo) || [] });
  return { ...d, festivos: d.festivos || [], locales: d.locales || {}, excluidos: d.excluidos || {}, dias: d.dias || {}, puentes: d.puentes || [], operarios: d.operarios || [],
           puestosFin: d.puestosFin || [], puestosTarde: d.puestosTarde || [], horas: { ...CQ_HORAS_DEF, ...(d.horas || {}) },
           estadoInicial: est(d.estadoInicial), estadoFinal: est(d.estadoFinal) };
}

/* ── Usuarios de la app (para vincular cada operario con su cuenta) ── */
async function _cqCargarUsuarios() {
  try {
    const s = await realDb.ref('usuarios').once('value'), u = s.val() || {};
    _cq.usuarios = Object.entries(u).filter(([, x]) => x && x.estado === 'activo').map(([uid, x]) => ({ uid, nombre: x.nombre || x.email || uid })).sort((a, b) => a.nombre.localeCompare(b.nombre));
  } catch (e) { _cq.usuarios = []; }
}

/* ── Carga de datos ── */
async function _cqCargar() {
  const [c, i] = await Promise.all([_cqRef('config').once('value'), _cqRef('indice').once('value')]);
  _cq.config = c.val() ? _cqNormalizarConfig(c.val()) : _cqConfigVacia();
  const iv = i.val() || {}; _cq.pub = iv;
  _cq.indice = Object.keys(iv).filter(k => _cqEsAdmin() || iv[k] === true).map(Number).sort((a, b) => a - b);
}
async function _cqCargarAnio(y) {
  if (_cq.docs[y]) return _cq.docs[y];
  const s = await _cqRef('anios/' + y).once('value');
  const d = s.val(); if (!d) return null;
  _cq.docs[y] = _cqNormalizarDoc(d); return _cq.docs[y];
}

/* ── Conversión rejilla ⇄ arrays por día (formato compacto en Firebase) ── */
function _cqFechaDeIndice(y, i) { return cqIso(new Date(Date.UTC(y, 0, 1 + i))); }
function _cqDiasDeGrid(grid, y, ids) {
  const n = _cqAnioBisiesto(y) ? 366 : 365, out = {};
  ids.forEach(id => { out[id] = Array.from({ length: n }, (_, i) => grid[id][_cqFechaDeIndice(y, i)] || 'L'); });
  return out;
}
function _cqCodigo(doc, id, iso) {
  const arr = doc.dias[id]; if (!arr) return '';
  const i = Math.round((cqDate(iso).getTime() - Date.UTC(doc.year, 0, 1)) / CQ_MS);
  return arr[i] || '';
}

/* ── Festivos: propuesta automática (solo días entre semana; el resto se revisa a mano) ── */
function _cqProponerFestivosAnio(y) {
  const p = _cqPascua(y), mover = n => cqIso(new Date(p.getTime() + n * CQ_MS));
  const cand = [[`${y}-01-01`, 'Año Nuevo'], [`${y}-01-06`, 'Epifanía del Señor'], [`${y}-03-19`, 'San José'], [mover(-3), 'Jueves Santo'], [mover(-2), 'Viernes Santo'],
    [`${y}-05-01`, 'Fiesta del Trabajo'], [`${y}-06-09`, 'Día de la Región de Murcia'], [`${y}-08-15`, 'Asunción de la Virgen'], [`${y}-10-12`, 'Fiesta Nacional de España'],
    [`${y}-11-01`, 'Todos los Santos'], [`${y}-12-06`, 'Día de la Constitución'], [`${y}-12-08`, 'Inmaculada Concepción'], [`${y}-12-25`, 'Navidad']];
  const lista = [], fuera = [];
  cand.sort((a, b) => a[0].localeCompare(b[0])).forEach(([fecha, nombre]) => {
    const wd = (cqDate(fecha).getUTCDay() + 6) % 7;
    if (wd <= 4) lista.push({ fecha, nombre }); else fuera.push({ fecha, nombre, dia: wd === 5 ? 'sábado' : 'domingo' });
  });
  return { lista, fuera };
}

/* ── Estado de arranque del año a generar ── */
/* Puentes y estado de rotación calculados desde el calendario REAL (incluye los cambios hechos a mano tras generar) */
function _cqPuentesDeDoc(doc) {
  const fests = new Set((doc.festivos || []).map(f => f.fecha)), y = doc.year, out = [];
  const libre = t => (new Date(t).getUTCDay() + 6) % 7 >= 5 || fests.has(cqIso(new Date(t)));
  const racha = iso => { const t = cqDate(iso).getTime(); let a = t, b = t; while (libre(a - CQ_MS)) a -= CQ_MS; while (libre(b + CQ_MS)) b += CQ_MS; return [Math.round((b - a) / CQ_MS) + 1, a]; };
  (doc.operarios || []).forEach(o => {
    const porRacha = {};
    (doc.dias[o.id] || []).forEach((c, i) => {
      if (c !== 'FT') return;
      const iso = _cqFechaDeIndice(y, i); if ((cqDate(iso).getUTCDay() + 6) % 7 > 4) return;
      const r = racha(iso); if (r[0] < 3) return;
      (porRacha[r[1]] = porRacha[r[1]] || { L: r[0], fechas: [] }).fechas.push(iso);
    });
    Object.keys(porRacha).forEach(a => out.push({ id: o.id, fechas: porRacha[a].fechas, dias: porRacha[a].L }));
  });
  return out.sort((x, y2) => x.fechas[0].localeCompare(y2.fechas[0]));
}
function _cqClaveFest(iso, year) { const off = Math.round((cqDate(iso) - _cqPascua(year)) / CQ_MS); return (off >= -3 && off <= 1) ? 'pascua' + (off >= 0 ? '+' : '') + off : iso.slice(5); }
function _cqEstadoDeDoc(doc) {
  const ef = doc.estadoFinal || {};
  if (!ef.conBase) return { histFest: ef.histFest || {}, puentesCiclo: ef.puentesCiclo || [] };   // año guardado antes de esta versión: se usa lo calculado al generar
  const hist = JSON.parse(JSON.stringify(ef.histBase || {})), y = doc.year, ops = (doc.operarios || []).filter(o => _cqPerfil(o).fest).map(o => o.id);
  ops.forEach(id => (doc.dias[id] || []).forEach((c, i) => { if (c !== 'FT') return; const k = _cqClaveFest(_cqFechaDeIndice(y, i), y); (hist[k] = hist[k] || {})[id] = ((hist[k] || {})[id] || 0) + 1; }));
  const ciclo = new Set(ef.cicloBase || []);
  _cqPuentesDeDoc(doc).filter(p => ops.includes(p.id)).forEach(p => { if (ops.every(id => ciclo.has(id))) ciclo.clear(); ciclo.add(p.id); (hist._puentes = hist._puentes || {})[p.id] = ((hist._puentes || {})[p.id] || 0) + (p.dias - 2); });
  return { histFest: hist, puentesCiclo: [...ciclo].filter(id => ops.includes(id)) };
}
async function _cqEstadoInicial(year) {
  const cfg = _cq.config;
  const prev = await _cqCargarAnio(year - 1);
  if (prev && prev.estadoFinal && prev.estadoFinal.finId) {
    const posFin = cfg.puestosFin.indexOf(prev.estadoFinal.finId), posTarde = cfg.puestosTarde.indexOf(prev.estadoFinal.tardeId);
    if (posFin >= 0 && posTarde >= 0) {
      // Si el año anterior se guardó con una versión sin datos de base y fue el primero desde el punto de partida, la base es vacía
      const ed = _cqEstadoDeDoc((prev.estadoFinal.conBase || !(cfg.semilla && Number(cfg.semilla.desdeAnio) === year - 1)) ? prev : { ...prev, estadoFinal: { ...prev.estadoFinal, conBase: true, histBase: {}, cicloBase: cfg.semilla.puentesCiclo || [] } });
      return { posFin, posTarde, puentesCiclo: ed.puentesCiclo.filter(id => cfg.operarios.some(o => o.id === id)), histFest: ed.histFest, origen: 'continúa desde ' + (year - 1) };
    }
  }
  const s = cfg.semilla;
  if (s && Number(s.desdeAnio) === year) {
    const posFin = cfg.puestosFin.indexOf(s.finId), posTarde = cfg.puestosTarde.indexOf(s.tardeId);
    if (posFin < 0 || posTarde < 0) throw new Error('El punto de partida de Configuración no coincide con los puestos actuales. Revísalo.');
    return { posFin, posTarde, puentesCiclo: (s.puentesCiclo || []).filter(id => cfg.operarios.some(o => o.id === id)), histFest: {}, origen: 'punto de partida de Configuración' };
  }
  throw new Error(`No hay punto de partida para ${year}. Guarda antes el año ${year - 1}, o define en Configuración el punto de partida para ${year}.`);
}

/* ── Generar (borrador) ── */
async function _cqGenerar() {
  try {
    _cqMsg('');
    const cfg = _cq.config, year = parseInt(document.getElementById('cqGenAnio').value, 10);
    if (!(year >= 2000 && year <= 2100)) throw new Error('Año no válido.');
    const ids = cfg.operarios.map(o => o.id);
    const perf = {}; cfg.operarios.forEach(o => { perf[o.id] = _cqPerfil(o); });
    const pjs = cfg.operarios.map(o => _cqPerfil(o).horasDia), pjIguales = pjs.length > 1 && pjs.every(v => v != null && v === pjs[0]);   // la misma jornada en todos = es la general, no un ajuste individual
    const finIds = ids.filter(id => perf[id].finde), festIds = ids.filter(id => perf[id].fest), tardeSem = {};
    ids.forEach(id => { if (perf[id].tardeDia != null) tardeSem[id] = { dia: perf[id].tardeDia }; });
    if (finIds.length < 2 || cfg.puestosFin.length !== finIds.length || !cfg.puestosTarde.length) throw new Error('Configura primero operarios y puestos en la pestaña Configuración.');
    const est = await _cqEstadoInicial(year);
    const hojas = {}; Object.keys(CQ_HORAS_DEF).forEach(k => { const v = parseFloat(String((document.getElementById('cqH_' + k) || {}).value).replace(',', '.')); hojas[k] = isNaN(v) ? CQ_HORAS_DEF[k] : v; });
    const fest = _cq.festivosEdit.filter(f => f.fecha);
    fest.forEach(f => { if (!/^\d{4}-\d{2}-\d{2}$/.test(f.fecha) || f.fecha.slice(0, 4) !== String(year)) throw new Error(`Festivo fuera del año ${year}: ${f.fecha}`); });
    const festIso = [...new Set(fest.map(f => f.fecha))].sort();
    const locales = {};
    ids.forEach(id => { const v = [0, 1, 2].map(k => (document.getElementById(`cqLoc_${id}_${k}`) || {}).value).filter(Boolean); v.forEach(f => { if (f.slice(0, 4) !== String(year)) throw new Error(`Festivo local fuera del año ${year}: ${f}`); }); if (v.length) locales[id] = [...new Set(v)].sort(); });
    const excluidos = {}; ids.forEach(id => { const v = (_cq.excl[id] || []).filter(f => festIso.includes(f)); if (v.length) excluidos[id] = v; });
    const base = { year, operarios: ids, tardeSem, puestosFin: cfg.puestosFin, posFin0: est.posFin, puestosTarde: cfg.puestosTarde, posTarde0: est.posTarde, festivos: festIso, locales, excluidos };
    const g1 = cuadranteGenerar(base);
    const rp = cuadranteProponerFestivos({ year, operarios: festIds, festivos: festIso, grid: g1.grid, excluidos, estado: { puentesCiclo: est.puentesCiclo, histFest: est.histFest } });
    const g2 = cuadranteGenerar({ ...base, festivosTrabajados: rp.festivosTrabajados });
    const autor = (typeof _sesionAutor === 'function' ? _sesionAutor() : {}) || {};
    _cq.borrador = {
      year, operarios: cfg.operarios.map(o => ({ id: o.id, nombre: o.nombre, uid: o.uid || '', ..._cqPerfil(o), horasDia: (pjIguales || _cqPerfil(o).horasDia === hojas.horasDia) ? null : _cqPerfil(o).horasDia })), puestosFin: cfg.puestosFin.slice(), puestosTarde: cfg.puestosTarde.slice(),
      festivos: fest.map(f => ({ fecha: f.fecha, nombre: f.nombre || '' })), locales, excluidos, dias: _cqDiasDeGrid(g2.grid, year, ids), puentes: rp.puentes,
      estadoInicial: { posFin: est.posFin, posTarde: est.posTarde, puentesCiclo: est.puentesCiclo },
      estadoFinal: { posFin: g2.estado.posFin, posTarde: g2.estado.posTarde, puentesCiclo: rp.estado.puentesCiclo, histFest: rp.estado.histFest, conBase: true, histBase: est.histFest || {}, cicloBase: est.puentesCiclo || [], finId: cfg.puestosFin[g2.estado.posFin], tardeId: cfg.puestosTarde[g2.estado.posTarde] },
      horas: hojas, generado: new Date().toISOString(), generadoPor: autor.nombre || ''
    };
    _cq.borradorOrigen = est.origen;
    _cqRenderBorrador();
    const nEntre = festIso.filter(f => (cqDate(f).getUTCDay() + 6) % 7 < 5).length;
    const exc = ids.map(id => [id, (excluidos[id] || []).length]).filter(x => x[1]).map(x => ((cfg.operarios.find(o => o.id === x[0]) || {}).nombre || x[0]) + ' (' + x[1] + ')');
    const fuera = cfg.operarios.map(o => { const r = cuadranteHoras(Object.assign({}, _cq.borrador.dias[o.id] || []), _cqParamsOp(hojas, o)); return { n: o.nombre, b: r.h.total - hojas.convenio }; }).filter(x => Math.abs(x.b) > 30).map(x => x.n + ' ' + (x.b > 0 ? '+' : '') + Math.round(x.b) + ' h');
    const avisos = (!festIso.length ? ' ⚠ No hay ningún festivo: todos los días laborables cuentan como trabajados.' : '') + '' + (fuera.length ? ' ⚠ Horas lejos del convenio: ' + fuera.join(', ') + '. Revisa festivos, vacaciones y horas.' : '');
    _cqMsg(`Borrador de ${year} generado (${est.origen}). Festivos aplicados: ${festIso.length} (${nEntre} entre semana).` + (exc.length ? ' Excepciones por operario: ' + exc.join(', ') + '.' : '') + (_cq.borrador.operarios.some(o => o.horasDia != null) ? ' Jornada L-V propia (ajuste individual): ' + _cq.borrador.operarios.filter(o => o.horasDia != null).map(o => o.nombre + ' ' + o.horasDia + ' h').join(', ') + '.' : '') + (avisos || ' Horas dentro de ±30 h del convenio.') + ' Revísalo y pulsa «Guardar año».', avisos ? 'aviso' : true);
  } catch (e) { _cqMsg(_cqErrorLegible(e), false); }
}

async function _cqGuardarAnio() {
  try {
    const d = _cq.borrador; if (!d) return;
    const posteriores = _cq.indice.filter(y => y > d.year);
    if (_cq.indice.includes(d.year) || posteriores.length) {
      const txt = (_cq.indice.includes(d.year) ? `El año ${d.year} ya está guardado y se sobrescribirá.\n` : '') + (posteriores.length ? `Hay años posteriores guardados (${posteriores.join(', ')}); habrá que regenerarlos para que continúen desde este.\n` : '') + '\n¿Continuar?';
      if (!confirm(txt)) return;
    }
    await realDb.ref().update({ [`${CQ_BASE}/anios/${d.year}`]: d, [`${CQ_BASE}/indice/${d.year}`]: _cq.pub[d.year] === true, [`${CQ_BASE}/config/horas`]: d.horas });
    _cq.docs[d.year] = _cqNormalizarDoc(d); delete _cq.docs[d.year + 1];
    _cq.pub[d.year] = _cq.pub[d.year] === true;
    if (!_cq.indice.includes(d.year)) { _cq.indice.push(d.year); _cq.indice.sort((a, b) => a - b); }
    _cq.config.horas = { ...d.horas };
    _cqMsg(`Año ${d.year} guardado correctamente.`, true);
    _cqRellenarSelectAnios();
    _cqRenderHorasEdit();
  } catch (e) { _cqMsg(_cqErrorLegible(e), false); }
}

/* ── Renderizado de la rejilla mensual y del resumen ── */
function _cqRenderMes(host, doc, mes, filtro, editable) {
  if (!host) return;
  const y = doc.year, nd = new Date(Date.UTC(y, mes + 1, 0)).getUTCDate();
  const festNombre = {}; (doc.festivos || []).forEach(f => { festNombre[f.fecha] = f.nombre || 'Festivo'; });
  const locNombre = {}; Object.keys(doc.locales || {}).forEach(id => (doc.locales[id] || []).forEach(f => { (locNombre[f] = locNombre[f] || []).push(id); }));
  let h = `<div class="cq-scroll"><table class="cq-tabla"><thead><tr><th class="cq-nombre">${CQ_MESES[mes]} ${y}</th>`;
  for (let d = 1; d <= nd; d++) {
    const iso = cqIso(new Date(Date.UTC(y, mes, d))), wd = (cqDate(iso).getUTCDay() + 6) % 7;
    h += `<th class="${wd >= 5 ? 'cq-fin ' : ''}${festNombre[iso] ? 'cq-fest' : ''}" title="${_cqEsc(festNombre[iso] || '')}">${d}<small>${CQ_DIASEM[wd]}</small></th>`;
  }
  h += '</tr></thead><tbody>';
  (doc.operarios || []).filter(o => !filtro || o.id === filtro).forEach(o => {
    h += `<tr><th class="cq-nombre">${_cqEsc(o.nombre)}</th>`;
    for (let d = 1; d <= nd; d++) {
      const iso = cqIso(new Date(Date.UTC(y, mes, d))), wd = (cqDate(iso).getUTCDay() + 6) % 7, c = _cqCodigo(doc, o.id, iso);
      h += `<td class="cq-c cq-${c}${wd >= 5 ? ' cq-fin' : ''}${editable ? ' cq-edit' : ''}"${editable ? ` data-op="${_cqEsc(o.id)}" data-fecha="${iso}"` : ''} title="${_cqEsc(o.nombre)} · ${iso} · ${_cqEsc(CQ_CODIGOS[c] || c)}${festNombre[iso] ? ' · ' + _cqEsc(festNombre[iso]) : ''}">${c}</td>`;
    }
    h += '</tr>';
  });
  host.innerHTML = h + '</tbody></table></div>' + _cqLeyenda();
}
function _cqLeyenda() {
  return '<div class="cq-leyenda">' + Object.keys(CQ_CODIGOS).map(c => `<span><b class="cq-c cq-${c}">${c}</b> ${CQ_CODIGOS[c]}</span>`).join('') + '</div>';
}
function _cqHorasDiaAuto(doc, p) {
  const ops = doc.operarios || []; if (!ops.length) return p.horasDia;
  let ml = 0, otras = 0;
  ops.forEach(o => {
    const cnt = {}; Object.values(doc.dias[o.id] || {}).forEach(c => { cnt[c] = (cnt[c] || 0) + 1; });
    ml += (cnt.M || 0) + (cnt.T || 0) - p.diasVacaciones;
    otras += (cnt.FS || 0) * p.horasSabado + (cnt.FD || 0) * p.horasDomingo + (cnt.FT || 0) * p.horasFT + (cnt.FL || 0) * p.horasFL;
  });
  ml /= ops.length; otras /= ops.length;
  return ml > 0 ? Math.round(((p.convenio - otras) / ml) * 100) / 100 : p.horasDia;
}
function _cqRenderHorasAnio(host, doc) {
  if (!host) return;
  const p = doc.horas, campos = ['convenio', 'horasDia', 'horasSabado', 'horasDomingo', 'horasFT', 'horasFL', 'diasVacaciones'];
  host.innerHTML = `<h4 class="cq-sub">Horas del año ${doc.year}</h4><p class="cq-nota">Cambia las horas sin regenerar el año. «Calcular jornada» obtiene las horas de mañana/tarde a partir del convenio y de los valores de sábado, domingo y festivos (pueden ser 0).</p><div class="cq-barra">${campos.map(k => `<label class="cq-campo">${CQ_HORAS_ETQ[k]}<input type="text" inputmode="decimal" id="cqHA_${k}" value="${p[k]}"></label>`).join('')}<button type="button" class="button" data-act="horas-auto">↻ Calcular jornada</button><button type="button" class="button" data-act="horas-guardar">💾 Guardar horas</button></div>`;
}
function _cqFestDisfrutados(doc, id) {
  const ex = (doc.excluidos || {})[id] || [];
  return (doc.festivos || []).filter(f => { const wd = (cqDate(f.fecha).getUTCDay() + 6) % 7; return wd <= 4 && !ex.includes(f.fecha) && _cqCodigo(doc, id, f.fecha) === 'L'; }).length;
}
function _cqRenderResumen(host, doc, filtro) {
  if (!host) return;
  let tot = 0, totBal = 0; const p = doc.horas, nombreDe = id => ((doc.operarios || []).find(o => o.id === id) || {}).nombre || id;
  const puentesCalc = _cqPuentesDeDoc(doc), puentesDe = id => puentesCalc.filter(x => x.id === id).map(x => x.fechas.join('+') + ' (' + x.dias + ' d)').join('; ');
  let h = `<h4 class="cq-sub">Resumen ${doc.year} · horas frente al convenio (${p.convenio} h)</h4><div class="cq-scroll"><table class="cq-tabla cq-resumen"><thead><tr><th class="cq-nombre">Operario</th><th>Mañana</th><th>Tarde</th><th>Sáb</th><th>Dom</th><th>Fest. trab.</th><th>Fest. disfrut.</th><th>Fest. local</th><th>Horas</th><th>Horas de más (+) / menos (−)</th><th>Puentes</th></tr></thead><tbody>`;
  (doc.operarios || []).filter(o => !filtro || o.id === filtro).forEach(o => {
    const r = cuadranteHoras(Object.assign({}, doc.dias[o.id] || []), _cqParamsOp(p, o)), bal = r.h.total - p.convenio; tot += r.h.total; totBal += bal;
    h += `<tr><th class="cq-nombre">${_cqEsc(o.nombre)}${_cqPerfil(o).horasDia ? ' <small title="Jornada propia: no sigue el valor general de L-V">(' + _cqPerfil(o).horasDia + ' h propia)</small>' : ''}</th><td>${(r.cnt.M || 0) + (r.cnt.MT || 0)}</td><td>${r.cnt.T || 0}${r.cnt.MT ? ' <small>(+' + r.cnt.MT + ' sem.)</small>' : ''}</td><td>${r.cnt.FS || 0}</td><td>${r.cnt.FD || 0}</td><td>${r.cnt.FT || 0}</td><td>${_cqFestDisfrutados(doc, o.id)}</td><td>${r.cnt.FL || 0}</td><td><b>${r.h.total.toFixed(2)}</b></td><td class="${bal < 0 ? 'cq-neg' : 'cq-pos'}">${bal > 0 ? '+' : ''}${bal.toFixed(2)}</td><td class="cq-izq">${_cqEsc(puentesDe(o.id)) || '–'}</td></tr>`;
  });
  h += `<tr><th class="cq-nombre">Total</th><td colspan="7"></td><td><b>${tot.toFixed(2)}</b></td><td class="${totBal < 0 ? 'cq-neg' : 'cq-pos'}"><b>${totBal > 0 ? '+' : ''}${totBal.toFixed(2)}</b></td><td></td></tr>`;
  host.innerHTML = h + '</tbody></table></div>';
}

/* ── ¿Quién está de tarde? (para asignar trabajos del turno de tarde) ── */
function _cqFechaLocal(d) { d = d || new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
async function _cqDatosParaFecha(anio) {
  if (!_cq.config) { const c = await _cqRef('config').once('value'); _cq.config = c.val() ? _cqNormalizarConfig(c.val()) : _cqConfigVacia(); }
  return { cfg: _cq.config, doc: await _cqCargarAnio(anio) };
}
function _cqUidDe(cfg, opId) { const o = (cfg.operarios || []).find(x => x.id === opId); return o ? (o.uid || '') : ''; }
// Devuelve el operario con turno de tarde en la semana (lunes-viernes) de la fecha indicada
async function cuadranteQuienDeTarde(iso) {
  const y = parseInt(String(iso).slice(0, 4), 10), { cfg, doc } = await _cqDatosParaFecha(y);
  if (!doc) return null;
  const lun = cqLunes(cqDate(iso));
  for (let k = 0; k < 5; k++) {
    const dia = cqIso(new Date(lun.getTime() + k * CQ_MS));
    if (dia.slice(0, 4) !== String(y)) continue;
    const o = (doc.operarios || []).find(op => _cqCodigo(doc, op.id, dia) === 'T');
    if (o) return { id: o.id, nombre: o.nombre, uid: _cqUidDe(cfg, o.id) || o.uid || '' };
  }
  return null;
}
// Botón «🌙 De tarde» de las listas de asignación: marca a quien está de tarde en la semana de la fecha del trabajo
async function cuadranteAsignarTarde(btn) {
  try {
    const cont = btn.closest('.asig-checkbox-container'); if (!cont) return;
    let fecha = '';
    const ambito = cont.closest('.work-order-edit-form, .pending-record, .form-group') || document;
    const inp = (cont.closest('.work-order-edit-form') || cont.closest('.pending-record') || document).querySelector('input[type="date"]');
    if (inp && inp.value) fecha = inp.value;
    if (!fecha) { const g = document.getElementById('fechaMantenimiento'); if (g && g.value) fecha = g.value; }
    if (!fecha) fecha = _cqFechaLocal();
    const q = await (window._quienDeTardeDia ? window._quienDeTardeDia(fecha) : cuadranteQuienDeTarde(fecha));
    if (!q) return alert(`No hay cuadrante guardado con turno de tarde para la semana de ${fecha}.`);
    const chk = q.uid ? [...cont.querySelectorAll('input[type="checkbox"]')].find(c => c.value === q.uid) : null;
    if (!chk) return alert(`${q.nombre} está de tarde esa semana, pero no está vinculado a un usuario de la app. Vincúlalo en Cuadrante → Configuración.`);
    cont.querySelectorAll('input[type="checkbox"]').forEach(c => { c.checked = false; const l = c.closest('label'); if (l) l.classList.remove('seleccionado'); });
    chk.checked = true; const lab = chk.closest('label'); if (lab) lab.classList.add('seleccionado');
    btn.textContent = `🌙 ${q.nombre}`;
  } catch (e) { alert('No se pudo consultar el cuadrante: ' + _cqErrorLegible(e)); }
}

/* ── Aviso en el menú: turno de tarde, fines de semana y festivos propios ── */
async function _cqAvisoMenu() {
  const menu = document.getElementById('menuScreen'); if (!menu) return;
  let el = document.getElementById('cqAvisoMenu');
  const quitar = () => { if (el) el.style.display = 'none'; };
  try {
    const uid = localStorage.getItem('usuarioUid'); if (!uid) return quitar();
    const hoy = new Date(), y = hoy.getFullYear();
    const { cfg, doc } = await _cqDatosParaFecha(y);
    if (!doc) return quitar();
    const op = (cfg.operarios || []).find(o => o.uid === uid) || (doc.operarios || []).find(o => o.uid === uid);
    if (!op) return quitar();
    const iso0 = _cqFechaLocal(hoy), lun = cqLunes(cqDate(iso0)), fmt = iso => `${iso.slice(8)}/${iso.slice(5, 7)}`;
    const cod = d => _cqCodigo(doc, op.id, d);
    const lineas = [];
    const semana = Array.from({ length: 5 }, (_, k) => cqIso(new Date(lun.getTime() + k * CQ_MS))).filter(d => d.slice(0, 4) === String(y));
    if (semana.some(d => cod(d) === 'T')) lineas.push('🌙 Esta semana tienes turno de <b>TARDE</b>.');
    // próximo fin de semana propio (hoy incluido) y festivos trabajados en los próximos 30 días
    let finde = null, fest = [];
    for (let k = 0; k < 120; k++) {
      const d = cqIso(new Date(cqDate(iso0).getTime() + k * CQ_MS)); if (d.slice(0, 4) !== String(y)) break;
      const c = cod(d);
      if (!finde && (c === 'FS' || c === 'FD')) finde = d;
      if (c === 'FT' && k <= 30) fest.push(d);
    }
    if (finde) { const k = Math.round((cqDate(finde).getTime() - cqDate(iso0).getTime()) / CQ_MS); lineas.push(k <= 6 ? `📅 Este fin de semana te toca trabajar (${fmt(finde)}).` : `📅 Próximo fin de semana que te toca: ${fmt(finde)}.`); }
    if (fest.length) lineas.push(`🎌 Festivo${fest.length > 1 ? 's' : ''} trabajado${fest.length > 1 ? 's' : ''}: ${fest.map(fmt).join(', ')}.`);
    if (!lineas.length) return quitar();
    if (!el) { el = document.createElement('div'); el.id = 'cqAvisoMenu'; el.className = 'cq-aviso'; const t = menu.querySelector('h1.title'); if (t) t.insertAdjacentElement('afterend', el); else menu.insertBefore(el, menu.firstChild); }
    el.style.display = ''; el.innerHTML = `<b>${_cqEsc(op.nombre)}</b><br>` + lineas.join('<br>');
  } catch (e) { quitar(); }
}

/* ── Cambio manual de un turno (administrador) ── */
function _cqEditarCelda(opId, iso) {
  const doc = _cq.docs[_cq.anio]; if (!doc || !_cqEsAdmin()) return;
  const op = doc.operarios.find(o => o.id === opId); if (!op) return;
  const actual = _cqCodigo(doc, opId, iso);
  const cont = _crearPopup('Cambiar turno');
  cont.innerHTML = `<p><b>${_cqEsc(op.nombre)}</b> · ${_cqEsc(iso.slice(8) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4))}<br>Turno actual: <b>${_cqEsc(actual)}</b> (${_cqEsc(CQ_CODIGOS[actual] || '')})</p>
    <div class="form-group"><label>Nuevo turno</label><select id="cqEdCodigo">${Object.keys(CQ_CODIGOS).map(c => `<option value="${c}"${c === actual ? ' selected' : ''}>${c} · ${CQ_CODIGOS[c]}</option>`).join('')}</select></div>
    <div class="form-group"><label>Motivo (opcional)</label><input type="text" id="cqEdMotivo" placeholder="Cambio con compañero, baja…"></div>
    <p class="cq-nota">El cambio solo afecta a este día: el ciclo de años siguientes no se recalcula.</p>
    <div class="edit-delete-buttons"><button type="button" class="button" id="cqEdOk">Guardar</button><button type="button" class="button" onclick="closePopup(this)">Cancelar</button></div>`;
  document.getElementById('cqEdOk').addEventListener('click', async () => {
    try {
      const nuevo = document.getElementById('cqEdCodigo').value, motivo = document.getElementById('cqEdMotivo').value.trim();
      if (nuevo === actual) return closePopup(document.getElementById('cqEdOk'));
      const idx = Math.round((cqDate(iso).getTime() - Date.UTC(doc.year, 0, 1)) / CQ_MS), autor = (typeof _sesionAutor === 'function' ? _sesionAutor() : {}) || {};
      await realDb.ref().update({ [`${CQ_BASE}/anios/${doc.year}/dias/${opId}/${idx}`]: nuevo,
        [`${CQ_BASE}/anios/${doc.year}/ajustes/a${Date.now()}`]: { operario: opId, fecha: iso, antes: actual, despues: nuevo, motivo, por: autor.nombre || '', cuando: new Date().toISOString() } });
      doc.dias[opId][idx] = nuevo; if (window._relevoDia) window._relevoDia(true); closePopup(document.getElementById('cqEdOk')); _cqMsg(`Turno cambiado: ${op.nombre} ${iso} ${actual} → ${nuevo}.`, true); _cqRenderConsulta();
    } catch (e) { _cqMsg(_cqErrorLegible(e), false); }
  });
}

/* ── Exportar a Excel ── */
function _cqCargarExcelJS() {
  return new Promise((ok, ko) => {
    if (window.ExcelJS) return ok();
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js';
    s.onload = ok; s.onerror = () => ko(new Error('No se pudo cargar la librería de Excel (¿sin conexión?).'));
    document.head.appendChild(s);
  });
}
/* ── Hoja «Fórmulas» del Excel del cuadrante: datos editables (amarillo) + fórmulas vivas sobre la hoja «Cuadrante» ── */
function _cqHojaFormulas(wb, doc, wsCuad) {
  const y = doc.year, p = doc.horas, N = wsCuad.rowCount, n = doc.operarios.length;
  const rgb = h => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + h } });
  const bd = { style: 'thin', color: { argb: 'FFBFBFBF' } }, bordes = { top: bd, left: bd, bottom: bd, right: bd };
  const centro = { horizontal: 'center', vertical: 'middle' }, AMARILLO = 'FFF2CC', AZUL = '1F3A5F';
  const ws = wb.addWorksheet('Fórmulas');
  ws.columns = [34, 12, 11, 12, 12, 9, 9, 9, 9, 9, 9, 9, 9, 11, 12, 12, 12, 12, 12, 11, 11, 12, 11, 11, 36].map(w => ({ width: w }));
  const celda = (ref, valor, o = {}) => { const c = ws.getCell(ref); c.value = valor; c.border = bordes; c.alignment = o.izq ? { vertical: 'middle', wrapText: true } : centro; if (o.amarillo) c.fill = rgb(AMARILLO); if (o.bold) c.font = { bold: true }; if (o.fmt) c.numFmt = o.fmt; return c; };
  const titulo = (ref, txt) => { const c = ws.getCell(ref); c.value = txt; c.font = { bold: true, size: 12, color: { argb: 'FF' + AZUL } }; };
  const cab = (fila, vals) => vals.forEach((v, k) => { const c = ws.getCell(fila, 1 + k); c.value = v; c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = rgb(AZUL); c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = bordes; });
  const texto = (fila, txt, ult) => { ws.mergeCells(`A${fila}:${ult || 'Y'}${fila}`); const c = ws.getCell('A' + fila); c.value = txt; c.alignment = { wrapText: true, vertical: 'middle' }; };
  const diasAnio = Math.round((Date.UTC(y, 11, 31) - Date.UTC(y, 0, 1)) / CQ_MS) + 1;
  const CODS = ['M', 'T', 'MT', 'FS', 'FD', 'FT', 'FL', 'L'], COLS = ['F', 'G', 'H', 'I', 'J', 'K', 'L', 'M'];

  ws.getCell('A1').value = `Hoja de fórmulas · Cuadrante ${y}`; ws.getCell('A1').font = { bold: true, size: 14 };
  texto(2, 'Las celdas AMARILLAS son datos que puedes modificar. El resto son fórmulas: cuentan los códigos de la hoja «Cuadrante» y calculan horas y balance. Si corriges un código en «Cuadrante», todo se recalcula solo.');
  ws.getRow(2).height = 34;

  titulo('A4', 'DATOS A RELLENAR (generales)');
  [['Año', y, 'Año del cuadrante', '0'], ['Horas anuales de convenio', p.convenio, 'Jornada anual que debe cumplir cada operario', '0.00'], ['Días de vacaciones', p.diasVacaciones, 'Se descuentan de las mañanas', '0'],
   ['Horario base: horas de jornada L-V', p.horasDia, 'Valor por defecto; cada operario puede tener el suyo en la tabla de abajo', '0.00'], ['Horas de sábado trabajado', p.horasSabado, 'Código FS', '0.00'], ['Horas de domingo trabajado', p.horasDomingo, 'Código FD', '0.00'],
   ['Horas de festivo trabajado', p.horasFT, 'Código FT', '0.00'], ['Horas de festivo local', p.horasFL, 'Código FL (0 = no suma horas)', '0.00']].forEach((f, k) => {
    const r = 5 + k; celda('A' + r, f[0], { izq: true, bold: true }); celda('B' + r, f[1], { amarillo: true, fmt: f[3] }); ws.mergeCells(`C${r}:H${r}`); celda('C' + r, f[2], { izq: true });
  });
  celda('A13', 'Días del año', { izq: true, bold: true }); celda('B13', { formula: 'DATE($B$5,12,31)-DATE($B$5,1,1)+1', result: diasAnio }); ws.mergeCells('C13:H13'); celda('C13', 'Calculado: 365 o 366', { izq: true });

  titulo('A15', 'IDENTIFICACIÓN DE TURNOS (códigos de la hoja «Cuadrante»)');
  cab(16, ['Código', 'Significado', 'Horas por día']);
  const tasa = { M: p.horasDia, T: p.horasDia, MT: p.horasDia, FS: p.horasSabado, FD: p.horasDomingo, FT: p.horasFT, FL: p.horasFL, L: 0 };
  [['M', 'Mañana', '$B$8'], ['T', 'Tarde (semana completa)', '$B$8'], ['MT', 'Mañana + tarde semanal (la tarde suma sus horas aparte)', '$B$8'], ['FS', 'Sábado trabajado', '$B$9'], ['FD', 'Domingo trabajado', '$B$10'], ['FT', 'Festivo trabajado', '$B$11'], ['FL', 'Festivo local', '$B$12'], ['L', 'Libre', null]].forEach((c, k) => {
    const r = 17 + k; celda('A' + r, c[0], { bold: true }); celda('B' + r, c[1], { izq: true }); ws.mergeCells(`B${r}:B${r}`); celda('C' + r, c[2] ? { formula: c[2], result: tasa[c[0]] } : 0, { fmt: '0.00' });
  });

  const F0 = 27, R0 = 28, RN = R0 + n - 1, RT = RN + 1;
  titulo('A26', 'RESUMEN POR OPERARIO (perfil en amarillo; los códigos de la cabecera también se pueden cambiar)');
  cab(F0, ['Operario', 'Fines de semana', 'Festivos', 'Jornada L-V (h)', 'Tarde semanal (h)', '', '', '', '', '', '', '', '', 'Días contados', 'Horas mañanas', 'Horas tardes', 'Horas tarde semanal', 'Horas sábados', 'Horas domingos', 'Horas FT', 'Horas FL', 'Total horas', 'Convenio', 'Balance', 'Control']);
  CODS.forEach((c, k) => celda(COLS[k] + F0, c, { amarillo: true, bold: true }));
  doc.operarios.forEach((o, i) => {
    const r = R0 + i, pf = _cqPerfil(o), arr = doc.dias[o.id] || [], cnt = {}; arr.forEach(c => { cnt[c] = (cnt[c] || 0) + 1; });
    const v = k => cnt[CODS[k]] || 0, jor = pf.horasDia || p.horasDia;
    const hM = (v(0) + v(2) - p.diasVacaciones) * jor, hT = v(1) * jor, hTS = v(2) * pf.tardeHoras, hS = v(3) * p.horasSabado, hD = v(4) * p.horasDomingo, hF = v(5) * p.horasFT, hL = v(6) * p.horasFL, tot = hM + hT + hTS + hS + hD + hF + hL;
    const ctrl = arr.length !== diasAnio ? 'REVISAR: días' : (!pf.finde && (v(3) + v(4)) > 0 ? 'REVISAR: fin de semana' : (!pf.finde && !pf.fest && v(5) > 0 ? 'REVISAR: festivo' : 'OK'));
    celda('A' + r, o.nombre, { izq: true, bold: true }); celda('B' + r, pf.finde ? 'Sí' : 'No', { amarillo: true }); celda('C' + r, pf.fest ? 'Sí' : 'No', { amarillo: true });
    celda('D' + r, jor, { amarillo: true, fmt: '0.00' }); celda('E' + r, pf.tardeHoras, { amarillo: true, fmt: '0.00' });
    COLS.forEach((L, k) => celda(L + r, { formula: `SUMPRODUCT((Cuadrante!$A$1:$A$${N}=$A${r})*(Cuadrante!$B$1:$AF$${N}=${L}$${F0}))`, result: v(k) }));
    celda('N' + r, { formula: `SUM(F${r}:M${r})`, result: arr.length });
    [['O', `(F${r}+H${r}-$B$7)*D${r}`, hM], ['P', `G${r}*D${r}`, hT], ['Q', `H${r}*E${r}`, hTS], ['R', `I${r}*$B$9`, hS], ['S', `J${r}*$B$10`, hD], ['T', `K${r}*$B$11`, hF], ['U', `L${r}*$B$12`, hL], ['V', `SUM(O${r}:U${r})`, tot], ['W', '$B$6', p.convenio], ['X', `V${r}-W${r}`, tot - p.convenio]]
      .forEach(a => celda(a[0] + r, { formula: a[1], result: a[2] }, { fmt: a[0] === 'X' ? '+0.00;-0.00;0.00' : '0.00', bold: a[0] === 'V' || a[0] === 'X' }));
    celda('Y' + r, { formula: `IF(N${r}<>$B$13,"REVISAR: días",IF(AND(B${r}="No",I${r}+J${r}>0),"REVISAR: fin de semana",IF(AND(B${r}="No",C${r}="No",K${r}>0),"REVISAR: festivo","OK")))`, result: ctrl }, { izq: true });
  });
  celda('A' + RT, 'Total', { bold: true });
  'FGHIJKLMNOPQRSTUVX'.split('').forEach(L => { let s = 0; doc.operarios.forEach((o, i) => { const c = ws.getCell(L + (R0 + i)).value; s += (c && c.result) || 0; }); celda(L + RT, { formula: `SUM(${L}${R0}:${L}${RN})`, result: s }, { bold: true, fmt: L >= 'O' ? '0.00' : '0' }); });

  let r = RT + 3;
  titulo('A' + r, 'FESTIVOS NACIONALES / AUTONÓMICOS (datos a rellenar)'); r++;
  cab(r, ['Fecha', 'Día', 'Festivo']); r++;
  const f0 = r, fests = doc.festivos || [], DS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
  fests.forEach(f => {
    const d = cqDate(f.fecha), wd = (d.getUTCDay() + 6) % 7;
    celda('A' + r, d, { amarillo: true, fmt: 'dd/mm/yyyy' });
    celda('B' + r, { formula: `CHOOSE(WEEKDAY(A${r},2),"Lunes","Martes","Miércoles","Jueves","Viernes","Sábado","Domingo")`, result: DS[wd] });
    ws.mergeCells(`C${r}:H${r}`); celda('C' + r, f.nombre || '', { izq: true, amarillo: true }); r++;
  });
  if (fests.length) {
    const fN = r - 1, entre = fests.filter(f => (cqDate(f.fecha).getUTCDay() + 6) % 7 < 5).length;
    celda('A' + r, { formula: `"Total: "&COUNT(A${f0}:A${fN})&" · entre semana: "&SUMPRODUCT(--(WEEKDAY(A${f0}:A${fN},2)<6))`, result: `Total: ${fests.length} · entre semana: ${entre}` }, { izq: true, bold: true }); ws.mergeCells(`A${r}:H${r}`); r++;
  }
  r += 1; titulo('A' + r, 'FESTIVOS LOCALES POR OPERARIO (datos a rellenar)'); r++;
  cab(r, ['Operario', 'Local 1', 'Local 2', 'Local 3', 'Introducidos', 'FL en cuadrante', 'Control']); r++;
  doc.operarios.forEach((o, i) => {
    const loc = ((doc.locales || {})[o.id] || []), sr = R0 + i, fl = (doc.dias[o.id] || []).filter(c => c === 'FL').length;
    celda('A' + r, o.nombre, { izq: true, bold: true });
    ['B', 'C', 'D'].forEach((L, k) => celda(L + r, loc[k] ? cqDate(loc[k]) : null, { amarillo: true, fmt: 'dd/mm/yyyy' }));
    celda('E' + r, { formula: `COUNT(B${r}:D${r})`, result: loc.length }); celda('F' + r, { formula: `L${sr}`, result: fl });
    celda('G' + r, { formula: `IF(F${r}=E${r},"OK","REVISAR")`, result: fl === loc.length ? 'OK' : 'REVISAR' }); r++;
  });
  r += 1; titulo('A' + r, 'FESTIVOS QUE NO APLICAN A CADA OPERARIO (informativo)'); r++;
  doc.operarios.forEach(o => { celda('A' + r, o.nombre, { izq: true, bold: true }); ws.mergeCells(`B${r}:H${r}`); celda('B' + r, ((doc.excluidos || {})[o.id] || []).map(f => f.split('-').reverse().join('/')).join(', ') || '–', { izq: true }); r++; });

  r += 1; titulo('A' + r, 'REGLAS APLICADAS AL GENERAR EL CUADRANTE'); r++;
  ['Mañana (M): lunes a viernes, salvo la semana de tarde y los festivos.',
   'Tarde (T): una persona cada semana (lunes a viernes), rotando por puestos. Solo entran quienes están en «Puestos del turno de tarde».',
   'Mañana + tarde semanal (MT): operarios con una tarde fija a la semana; ese día hacen su mañana y suman las horas de esa tarde aparte.',
   'Fin de semana (FS sábado / FD domingo): una persona cada fin de semana, rotando entre quienes tienen «Fines de semana» = Sí; el resto, libre (L).',
   'Festivos nacionales y autonómicos entre semana: libres (L) para todos, salvo quien los trabaja (FT) entre quienes tienen «Festivos» = Sí. Si un festivo cae en el fin de semana de alguien, lo trabaja.',
   'Festivo local (FL): día de fiesta propio de cada operario.',
   'Horas: mañanas = (M + MT − días de vacaciones) × jornada L-V del operario; tardes = T × jornada; tarde semanal = MT × sus horas; sábados, domingos, FT y FL = nº de días × sus horas. Balance = total − convenio.'
  ].forEach(t => { texto(r, '• ' + t); r++; });
  wb.calcProperties = Object.assign({}, wb.calcProperties, { fullCalcOnLoad: true });
}

async function cuadranteExportarExcel() {
  try {
    const doc = await _cqCargarAnio(_cq.anio); if (!doc) return _cqMsg('No hay ningún año seleccionado.', false);
    await _cqCargarExcelJS();
    const y = doc.year, wb = new ExcelJS.Workbook(), p = doc.horas;
    const rgb = h => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + h } });
    const bd = { style: 'thin', color: { argb: 'FFBFBFBF' } }, bordes = { top: bd, left: bd, bottom: bd, right: bd };
    const centro = { horizontal: 'center', vertical: 'middle' };
    const COL = { M: 'DCE8FD', MT: 'EAE3D2', T: 'FCE2B6', FS: 'E5CCFD', FD: 'E5CCFD', FT: 'F9B8B8', FL: 'C8F0D7' };
    const DS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
    const fmt = iso => iso.split('-').reverse().join('/');
    const wdDe = iso => (cqDate(iso).getUTCDay() + 6) % 7;
    const festNombre = {}; (doc.festivos || []).forEach(f => { festNombre[f.fecha] = f.nombre || 'Festivo'; });
    const cabecera = (hoja, vals) => { const r = hoja.addRow(vals); r.height = 26; r.eachCell(c => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = rgb('1F3A5F'); c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = bordes; }); return r; };

    /* Hoja 1: Cuadrante */
    const ws = wb.addWorksheet('Cuadrante', { views: [{ state: 'frozen', xSplit: 1 }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    ws.getColumn(1).width = 26; for (let c = 2; c <= 32; c++) ws.getColumn(c).width = 4.3;
    for (let mes = 0; mes < 12; mes++) {
      const nd = new Date(Date.UTC(y, mes + 1, 0)).getUTCDate();
      const t = ws.addRow([`${CQ_MESES[mes].toUpperCase()} ${y}`]); ws.mergeCells(t.number, 1, t.number, nd + 1);
      t.height = 22; t.getCell(1).font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } }; t.getCell(1).fill = rgb('1F3A5F'); t.getCell(1).alignment = { vertical: 'middle' };
      const hN = ws.addRow(['Empleado']), hL = ws.addRow(['']);
      [hN.getCell(1), hL.getCell(1)].forEach(c => { c.fill = rgb('F2F4F8'); c.border = bordes; c.font = { bold: true }; });
      for (let d = 1; d <= nd; d++) {
        const iso = cqIso(new Date(Date.UTC(y, mes, d))), wd = wdDe(iso), fest = !!festNombre[iso];
        const a = hN.getCell(d + 1), b = hL.getCell(d + 1); a.value = d; b.value = CQ_DIASEM[wd];
        [a, b].forEach(c => { c.alignment = centro; c.border = bordes; c.fill = rgb(fest ? 'FDE2E2' : wd >= 5 ? 'E7E7EA' : 'F2F4F8'); c.font = { bold: c === a, size: c === a ? 10 : 8, color: { argb: fest ? 'FFC62828' : 'FF333333' } }; });
        if (fest) a.note = festNombre[iso];
      }
      doc.operarios.forEach(o => {
        const row = ws.addRow([o.nombre]), n = row.getCell(1);
        n.font = { bold: true }; n.border = bordes; n.alignment = { vertical: 'middle', wrapText: true };
        for (let d = 1; d <= nd; d++) {
          const iso = cqIso(new Date(Date.UTC(y, mes, d))), wd = wdDe(iso), c = _cqCodigo(doc, o.id, iso), cell = row.getCell(d + 1);
          cell.value = c; cell.alignment = centro; cell.border = bordes;
          cell.font = { size: 9, bold: c === 'FT', color: { argb: c === 'L' ? 'FF8A8A8A' : 'FF222222' } };
          if (COL[c]) cell.fill = rgb(COL[c]); else if (wd >= 5) cell.fill = rgb('F3F3F5');
        }
      });
      ws.addRow([]);
    }
    ws.addRow(['Leyenda']).getCell(1).font = { bold: true, size: 12 };
    Object.keys(CQ_CODIGOS).forEach(k => { const r = ws.addRow([CQ_CODIGOS[k], k]), c = r.getCell(2); c.alignment = centro; c.border = bordes; c.font = { bold: k === 'FT', size: 9 }; if (COL[k]) c.fill = rgb(COL[k]); });

    /* Hoja 2: Resumen */
    const wr = wb.addWorksheet('Resumen');
    wr.columns = [30, 11, 11, 11, 11, 14, 14, 12, 12, 12, 12, 40].map(w => ({ width: w }));
    const tr = wr.addRow([`Resumen ${y} · horas frente al convenio (${p.convenio} h)`]); tr.getCell(1).font = { bold: true, size: 13 }; wr.addRow([]);
    cabecera(wr, ['Operario', 'Mañanas', 'Tardes', 'Sábados', 'Domingos', 'Fest. trabajados', 'Fest. disfrutados', 'Fest. locales', 'Horas', 'Convenio', 'Balance', 'Puentes']);
    doc.operarios.forEach((o, i) => {
      const r = cuadranteHoras(Object.assign({}, doc.dias[o.id] || []), _cqParamsOp(p, o)), bal = Math.round((r.h.total - p.convenio) * 100) / 100;
      const pu = _cqPuentesDeDoc(doc).filter(x => x.id === o.id).map(x => x.fechas.map(fmt).join(' + ') + ' (' + x.dias + ' d)').join('; ') || '–';
      const row = wr.addRow([o.nombre, (r.cnt.M || 0) + (r.cnt.MT || 0), r.cnt.T || 0, r.cnt.FS || 0, r.cnt.FD || 0, r.cnt.FT || 0, _cqFestDisfrutados(doc, o.id), r.cnt.FL || 0, Math.round(r.h.total * 100) / 100, p.convenio, bal, pu]);
      row.eachCell((c, n) => { c.border = bordes; c.alignment = (n === 1 || n === 12) ? { vertical: 'middle', wrapText: true } : centro; if (i % 2) c.fill = rgb('F6F7FA'); });
      row.getCell(1).font = { bold: true }; row.getCell(9).font = { bold: true }; row.getCell(9).numFmt = '0.00';
      row.getCell(11).font = { bold: true, color: { argb: bal < 0 ? 'FFC62828' : 'FF2E7D32' } }; row.getCell(11).numFmt = '+0.00;-0.00;0.00';
    });
    wr.addRow([]); wr.addRow(['Parámetros del año']).getCell(1).font = { bold: true, size: 12 };
    Object.keys(CQ_HORAS_ETQ).forEach(k => { const r = wr.addRow([CQ_HORAS_ETQ[k], p[k]]); r.getCell(1).border = bordes; r.getCell(2).border = bordes; r.getCell(2).alignment = centro; });

    /* Hoja 3: Festivos */
    const wf = wb.addWorksheet('Festivos'); wf.columns = [{ width: 30 }, { width: 16 }, { width: 50 }];
    const sub = txt => { wf.addRow([]); const r = wf.addRow([txt]); r.getCell(1).font = { bold: true, size: 12 }; };
    const fila2 = (a, b) => { const r = wf.addRow([a, b]); wf.mergeCells(r.number, 2, r.number, 3); r.getCell(1).font = { bold: true }; r.getCell(2).alignment = { wrapText: true, vertical: 'middle' }; [1, 2, 3].forEach(k => { r.getCell(k).border = bordes; }); };
    wf.addRow([`Festivos ${y}`]).getCell(1).font = { bold: true, size: 13 };
    wf.addRow([]); cabecera(wf, ['Fecha', 'Día', 'Festivo']);
    (doc.festivos || []).forEach(f => { const r = wf.addRow([fmt(f.fecha), DS[wdDe(f.fecha)], f.nombre || '']); r.eachCell(c => { c.border = bordes; }); });
    sub('Festivos locales de cada operario'); cabecera(wf, ['Operario', 'Fechas', '']);
    doc.operarios.forEach(o => fila2(o.nombre, ((doc.locales || {})[o.id] || []).map(fmt).join(', ') || '–'));
    sub('Festivos que no aplican a cada operario'); cabecera(wf, ['Operario', 'Fechas', '']);
    doc.operarios.forEach(o => fila2(o.nombre, ((doc.excluidos || {})[o.id] || []).map(f => fmt(f) + (festNombre[f] ? ' (' + festNombre[f] + ')' : '')).join(', ') || '–'));
    _cqHojaFormulas(wb, doc, ws);   // 4.ª hoja: fórmulas y datos a rellenar

    const buf = await wb.xlsx.writeBuffer();
    _descargarLocal(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `Cuadrante_${y}.xlsx`);
    _cqMsg(`Cuadrante ${y} exportado a Excel.`, true);
  } catch (e) { _cqMsg(_cqErrorLegible(e), false); }
}

/* ── Pestaña Consultar ── */
function _cqRellenarSelectAnios() {
  const sel = document.getElementById('cqAnio'); if (!sel) return;
  sel.innerHTML = _cq.indice.length ? _cq.indice.map(y => `<option value="${y}">${y}${_cq.pub[y] === true ? '' : ' (oculto)'}</option>`).join('') : '<option value="">(sin años guardados)</option>';
  if (_cq.anio && _cq.indice.includes(_cq.anio)) sel.value = String(_cq.anio);
  else if (_cq.indice.length) { const hoy = new Date().getFullYear(); _cq.anio = _cq.indice.includes(hoy) ? hoy : _cq.indice[_cq.indice.length - 1]; sel.value = String(_cq.anio); }
}
async function _cqRenderConsulta() {
  const vista = document.getElementById('cqVista'), res = document.getElementById('cqResumen');
  if (!vista) return;
  if (!_cq.anio) { vista.innerHTML = '<p class="cq-vacio">Todavía no hay ningún año guardado.' + (_cqEsAdmin() ? ' Ve a «Configuración» y «Generar año».' : '') + '</p>'; if (res) res.innerHTML = ''; return; }
  const doc = await _cqCargarAnio(_cq.anio);
  if (!doc) { vista.innerHTML = '<p class="cq-vacio">No se pudo cargar el año.</p>'; return; }
  const fs = document.getElementById('cqFiltro');
  if (fs) { const v = fs.value; fs.innerHTML = '<option value="">Todos</option>' + doc.operarios.map(o => `<option value="${_cqEsc(o.id)}">${_cqEsc(o.nombre)}</option>`).join(''); fs.value = doc.operarios.some(o => o.id === v) ? v : ''; _cq.filtro = fs.value; }
  const bp = document.getElementById('cqBtnPub'); if (bp) bp.textContent = _cq.pub[_cq.anio] === true ? '🙈 Ocultar a usuarios' : '✅ Publicar a usuarios';
  _cqRenderMes(vista, doc, _cq.mes, _cq.filtro, _cqEsAdmin());
  if (_cqEsAdmin()) { _cqRenderResumen(res, doc, _cq.filtro); _cqRenderHorasAnio(document.getElementById('cqHorasAnio'), doc); } else { if (res) res.innerHTML = ''; const ha = document.getElementById('cqHorasAnio'); if (ha) ha.innerHTML = ''; }
}

/* ── Pestaña Generar año (administrador) ── */
function _cqRenderFestivosEdit() {
  const host = document.getElementById('cqFestivos'); if (!host) return;
  host.innerHTML = (_cq.festivosEdit.length ? '' : '<p class="cq-vacio">Sin festivos. Pulsa «Proponer festivos» o añade uno.</p>') +
    _cq.festivosEdit.map((f, i) => `<div class="cq-fila"><input type="date" data-f="fest-fecha" data-i="${i}" value="${_cqEsc(f.fecha)}"><input type="text" data-f="fest-nombre" data-i="${i}" value="${_cqEsc(f.nombre)}" placeholder="Nombre del festivo"><button type="button" class="cq-mini" data-act="fest-del" data-i="${i}" aria-label="Quitar">✕</button></div>`).join('');
  _cqRenderExcluidosEdit();
}
function _cqExclAviso() {
  const el = document.getElementById('cqExclAviso'); if (!el) return;
  const fs = _cq.festivosEdit.map(f => f.fecha).filter(Boolean), n = Object.keys(_cq.excl || {}).reduce((a, k) => a + (_cq.excl[k] || []).filter(f => fs.includes(f)).length, 0);
  el.innerHTML = n ? '<small style="color:#f0a500">· ' + n + ' sin aplicar a alguien</small>' : '<small style="color:#6b7280">· se aplican a todos</small>';
}
function _cqRenderExcluidosEdit() {
  setTimeout(_cqExclAviso, 0);
  const host = document.getElementById('cqExcluidos'); if (!host || !_cq.config) return;
  const fest = _cq.festivosEdit.filter(f => f.fecha).sort((a, b) => a.fecha.localeCompare(b.fecha)), ops = _cq.config.operarios;
  if (!fest.length || ops.length < 2) { host.innerHTML = ''; return; }
  const aplica = (id, fecha) => !(_cq.excl[id] || []).includes(fecha);
  host.innerHTML = '<div class="cq-scroll"><table class="cq-tabla" style="min-width:0"><thead><tr><th class="cq-nombre">Festivo</th>' +
    ops.map(o => `<th><button type="button" class="cq-mini" data-act="excl-col" data-id="${_cqEsc(o.id)}" title="Marcar o desmarcar a ${_cqEsc(o.nombre)} en todos los festivos">${_cqEsc(o.nombre)}</button></th>`).join('') + '</tr></thead><tbody>' +
    fest.map(f => `<tr><td class="cq-nombre"><button type="button" class="cq-mini" data-act="excl-fila" data-fecha="${_cqEsc(f.fecha)}" title="Marcar o desmarcar a todos en este festivo">${_cqEsc(f.fecha.split('-').reverse().join('/'))}${f.nombre ? ' · ' + _cqEsc(f.nombre) : ''}</button></td>` +
      ops.map(o => `<td style="text-align:center"><input type="checkbox" data-f="excl" data-id="${_cqEsc(o.id)}" data-fecha="${_cqEsc(f.fecha)}"${aplica(o.id, f.fecha) ? ' checked' : ''} aria-label="${_cqEsc(o.nombre)} · ${_cqEsc(f.fecha)}"></td>`).join('') + '</tr>').join('') + '</tbody></table></div>';
}
function _cqRenderLocalesEdit() {
  const host = document.getElementById('cqLocales'); if (!host || !_cq.config) return;
  const y = parseInt((document.getElementById('cqGenAnio') || {}).value, 10);
  let prev = {};
  if (_cq.borrador && _cq.borrador.year === y) prev = _cq.borrador.locales || {};
  else if (y >= 2000 && y <= 2100) {
    // Los festivos locales suelen repetirse en la misma fecha: se propone la del último año guardado (revísalas)
    const ant = _cq.indice.filter(a => a < y).pop(), d = ant && _cq.docs[ant];
    if (d) Object.keys(d.locales || {}).forEach(id => { prev[id] = (d.locales[id] || []).map(f => `${y}${f.slice(4)}`).filter(f => { const t = Date.parse(f); return !isNaN(t) && cqIso(new Date(t)) === f; }); });
  }
  host.innerHTML = _cq.config.operarios.map(o => `<div class="cq-fila"><span class="cq-etq">${_cqEsc(o.nombre)}</span>${[0, 1, 2].map(k => `<input type="date" id="cqLoc_${_cqEsc(o.id)}_${k}" value="${_cqEsc(((prev[o.id] || [])[k]) || '')}">`).join('')}</div>`).join('');
}
function _cqRenderHorasEdit() {
  const host = document.getElementById('cqHoras'); if (!host || !_cq.config) return;
  const ult = _cq.indice.length ? (_cq.docs[_cq.indice[_cq.indice.length - 1]] || {}).horas : null, base = { ...CQ_HORAS_DEF, ..._cq.config.horas, ...(ult || {}) };
  host.innerHTML = Object.keys(CQ_HORAS_DEF).map(k => `<label class="cq-campo">${CQ_HORAS_ETQ[k]}<input type="text" inputmode="decimal" id="cqH_${k}" value="${_cqEsc(base[k])}"></label>`).join('');
}
function _cqRenderBorrador() {
  const d = _cq.borrador, host = document.getElementById('cqBorrador'); if (!host || !d) return;
  host.innerHTML = `<h4 class="cq-sub">Borrador ${d.year}</h4>
    <div class="cq-barra"><label class="cq-campo">Mes<select id="cqBorMes">${CQ_MESES.map((m, i) => `<option value="${i}">${m}</option>`).join('')}</select></label><button type="button" class="button" data-act="guardar-anio">💾 Guardar año ${d.year}</button></div>
    <div id="cqBorVista"></div><div id="cqBorResumen"></div>
    <p class="cq-nota">Puentes propuestos: ${(d.puentes || []).map(p => `${_cqEsc(p.fechas.join(' + '))}${p.dias ? ' (' + p.dias + ' días libres seguidos)' : ''} → <b>${_cqEsc(((d.operarios.find(o => o.id === p.id)) || {}).nombre || p.id)}</b>`).join(' · ') || 'ninguno'}</p>`;
  const sel = document.getElementById('cqBorMes'); sel.value = String(_cq.mes);
  _cqRenderMes(document.getElementById('cqBorVista'), d, _cq.mes, '');
  _cqRenderResumen(document.getElementById('cqBorResumen'), d, '');
}

/* ── Pestaña Configuración (administrador) ── */
function _cqRenderConfig() {
  const host = document.getElementById('cqConfig'); if (!host) return;
  const c = _cq.cfgEdit; if (!c) return;
  const opts = (sel, ids) => ids.map(id => { const o = c.operarios.find(x => x.id === id); return o ? `<option value="${_cqEsc(id)}"${id === sel ? ' selected' : ''}>${_cqEsc(o.nombre)}</option>` : ''; }).join('');
  const todos = c.operarios.map(o => o.id), conFin = c.operarios.filter(o => _cqPerfil(o).finde).map(o => o.id), s = c.semilla || { desdeAnio: new Date().getFullYear() + 1, finId: conFin[0], tardeId: (c.puestosTarde[0] || ''), puentesCiclo: [] };
  host.innerHTML = `
    <h4 class="cq-sub">Operarios · orden del ciclo de fines de semana</h4>
    <p class="cq-nota">El orden de esta lista es el orden en que se turnan los fines de semana. Si un puesto lo ocupa otra persona, cambia el nombre en su fila. Debajo de cada operario eliges si entra en fines de semana y festivos, su jornada de lunes a viernes y una tarde semanal opcional (por ejemplo, un analista con mañanas de 7 h que completa con una tarde a la semana). Las tardes de semana completa se asignan en «Puestos del turno de tarde».</p>
    ${c.operarios.map((o, i) => `<div class="cq-fila"><span class="cq-num">${i + 1}</span><input type="text" data-f="op-nombre" data-i="${i}" value="${_cqEsc(o.nombre)}"><select data-f="op-uid" data-i="${i}" title="Usuario de la app"><option value="">(sin vincular)</option>${_cq.usuarios.map(u => `<option value="${_cqEsc(u.uid)}"${u.uid === o.uid ? ' selected' : ''}>${_cqEsc(u.nombre)}</option>`).join('')}</select><label class="cq-chk"><input type="checkbox" data-f="op-puente" data-id="${_cqEsc(o.id)}"${(s.puentesCiclo || []).includes(o.id) ? ' checked' : ''}> ya hizo puente</label><button type="button" class="cq-mini" data-act="op-up" data-i="${i}" aria-label="Subir">↑</button><button type="button" class="cq-mini" data-act="op-down" data-i="${i}" aria-label="Bajar">↓</button><button type="button" class="cq-mini" data-act="op-del" data-i="${i}" aria-label="Quitar">✕</button></div>${(() => { const f = _cqPerfil(o); return `<div class="cq-fila" style="margin:-4px 0 10px 34px;flex-wrap:wrap;gap:12px;align-items:center"><label class="cq-chk"><input type="checkbox" data-f="op-fin" data-i="${i}"${f.finde ? ' checked' : ''}> Fines de semana</label><label class="cq-chk"><input type="checkbox" data-f="op-fest" data-i="${i}"${f.fest ? ' checked' : ''}> Festivos</label><label class="cq-campo" title="Déjalo vacío: usa las horas generales de «Generar año». Rellénalo solo para ajustar a esta persona.">Ajuste jornada L-V (h)<input type="number" step="0.25" min="0" data-f="op-hdia" data-i="${i}" value="${f.horasDia || ''}" placeholder="${_cqEsc((c.horas && c.horas.horasDia) || '')}" style="width:80px"></label><label class="cq-campo">Tarde semanal<select data-f="op-tdia" data-i="${i}"><option value="">— ninguna —</option>${['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes'].map((d, k) => `<option value="${k}"${f.tardeDia === k ? ' selected' : ''}>${d}</option>`).join('')}</select></label><label class="cq-campo">Horas de esa tarde<input type="number" step="0.25" min="0" data-f="op-thor" data-i="${i}" value="${f.tardeHoras || ''}" style="width:80px"></label></div>`; })()}`).join('')}
    <button type="button" class="button" data-act="op-add">+ Añadir operario</button>
    <h4 class="cq-sub">Puestos del turno de tarde (ciclo semanal, en orden)</h4>
    ${c.puestosTarde.map((id, i) => `<div class="cq-fila"><span class="cq-num">${i + 1}</span><select data-f="tarde" data-i="${i}">${opts(id, todos)}</select><button type="button" class="cq-mini" data-act="tarde-del" data-i="${i}" aria-label="Quitar">✕</button></div>`).join('')}
    <button type="button" class="button" data-act="tarde-add">+ Añadir puesto de tarde</button>
    <h4 class="cq-sub">Punto de partida del ciclo</h4>
    <p class="cq-nota">Solo se usa para generar el primer año. Después, cada año continúa desde el anterior guardado.</p>
    <div class="cq-barra">
      <label class="cq-campo">Año a generar<input type="number" data-f="sem" data-k="desdeAnio" value="${_cqEsc(s.desdeAnio)}"></label>
      <label class="cq-campo">Trabaja el primer fin de semana<select data-f="sem" data-k="finId">${opts(s.finId, conFin)}</select></label>
      <label class="cq-campo">Tiene la tarde la semana del 1 de enero<select data-f="sem" data-k="tardeId">${opts(s.tardeId, c.puestosTarde)}</select></label>
    </div>
    <div class="cq-barra"><button type="button" class="button" data-act="cfg-guardar">💾 Guardar configuración</button><button type="button" class="button" data-act="cfg-semilla">Cargar datos de arranque (cuadrante 2026)</button></div>`;
}
function _cqLeerConfigEditada() {
  const c = _cq.cfgEdit;
  c.operarios.forEach(o => { o.nombre = (o.nombre || '').trim(); });
  if (c.operarios.length < 2) throw new Error('Añade al menos 2 operarios.');
  if (c.operarios.some(o => !o.nombre)) throw new Error('Hay operarios sin nombre.');
  if (new Set(c.operarios.map(o => o.nombre.toLowerCase())).size !== c.operarios.length) throw new Error('Hay nombres de operario repetidos.');
  if (!c.puestosTarde.length) throw new Error('Define al menos un puesto de tarde.');
  if (c.operarios.filter(o => _cqPerfil(o).finde).length < 2) throw new Error('Debe haber al menos 2 operarios con «Fines de semana» marcado.');
  if (!c.operarios.some(o => _cqPerfil(o).fest)) throw new Error('Al menos un operario debe trabajar festivos.');
  const sinHoras = c.operarios.find(o => { const f = _cqPerfil(o); return f.tardeDia != null && !(f.tardeHoras > 0); });
  if (sinHoras) throw new Error('Indica las horas de la tarde semanal de ' + (sinHoras.nombre || 'un operario') + '.');
  if (new Set(c.puestosTarde).size !== c.puestosTarde.length) throw new Error('Un mismo operario aparece dos veces en los puestos de tarde.');
  const s = c.semilla || {};
  const uids = c.operarios.map(o => o.uid).filter(Boolean);
  if (new Set(uids).size !== uids.length) throw new Error('Dos operarios están vinculados al mismo usuario de la app.');
  return { operarios: c.operarios.map(o => ({ id: o.id, nombre: o.nombre, uid: o.uid || '', ..._cqPerfil(o) })), puestosFin: c.operarios.filter(o => _cqPerfil(o).finde).map(o => o.id), puestosTarde: c.puestosTarde.slice(),
           horas: { ...(_cq.config ? _cq.config.horas : CQ_HORAS_DEF) },
           semilla: { desdeAnio: parseInt(s.desdeAnio, 10) || (new Date().getFullYear() + 1), finId: (c.operarios.find(o => o.id === s.finId && _cqPerfil(o).finde) || c.operarios.find(o => _cqPerfil(o).finde)).id, tardeId: s.tardeId || c.puestosTarde[0], puentesCiclo: (s.puentesCiclo || []).filter(id => c.operarios.some(o => o.id === id)) } };
}
async function _cqGuardarConfig() {
  try {
    const nueva = _cqLeerConfigEditada();
    if (!nueva.puestosTarde.every(id => nueva.puestosFin.includes(id))) throw new Error('Un puesto de tarde apunta a un operario que ya no existe.');
    await _cqRef('config').set(nueva);
    _cq.config = _cqNormalizarConfig(nueva); _cq.cfgEdit = JSON.parse(JSON.stringify(_cq.config));
    _cqRenderConfig(); _cqRenderLocalesEdit(); _cqRenderHorasEdit();
    _cqMsg('Configuración guardada.', true);
  } catch (e) { _cqMsg(_cqErrorLegible(e), false); }
}

/* ── Pantalla: montaje, pestañas y eventos ── */
function _cqTab(tab, sinRender) {
  if ((tab === 'generar' || tab === 'config') && !_cqEsAdmin()) tab = 'consulta';
  _cq.tab = tab;
  document.querySelectorAll('#cuadranteScreen .cq-tab').forEach(b => b.classList.toggle('activo', b.dataset.tab === tab));
  document.querySelectorAll('#cuadranteScreen .cq-panel').forEach(p => p.classList.toggle('activo', p.dataset.panel === tab));
  _cqMsg('');
  if (tab === 'consulta' && !sinRender && _cq.config) _cqRenderConsulta();
}
async function cuadranteAbrir() {
  _cqMontar();
  const admin = _cqEsAdmin();
  document.querySelectorAll('#cuadranteScreen .cq-solo-admin').forEach(e => { e.style.display = admin ? '' : 'none'; });
  _cqTab('consulta', true);
  try {
    await _cqCargar();
    _cq.cfgEdit = JSON.parse(JSON.stringify(_cq.config));
    const hoy = new Date(); if (!_cq.anio) _cq.mes = hoy.getMonth();
    _cqRellenarSelectAnios();
    const mes = document.getElementById('cqMes'); if (mes) mes.value = String(_cq.mes);
    await _cqRenderConsulta();
    if (admin) {
      await _cqCargarUsuarios();
      if (_cq.indice.length) await _cqCargarAnio(_cq.indice[_cq.indice.length - 1]);
      const ga = document.getElementById('cqGenAnio'); if (ga && !ga.value) ga.value = String((_cq.indice.length ? _cq.indice[_cq.indice.length - 1] : (_cq.config.semilla && _cq.config.semilla.desdeAnio ? _cq.config.semilla.desdeAnio - 1 : new Date().getFullYear())) + 1);
      _cqRenderConfig(); _cqRenderLocalesEdit(); _cqRenderHorasEdit(); _cqRenderFestivosEdit();
    }
  } catch (e) { _cqMsg(_cqErrorLegible(e), false); }
}
async function _cqClick(ev) {
  const celda = ev.target.closest('td[data-op]'); if (celda) return _cqEditarCelda(celda.dataset.op, celda.dataset.fecha);
  const b = ev.target.closest('[data-act],[data-tab]'); if (!b) return;
  if (b.dataset.tab) return _cqTab(b.dataset.tab);
  const act = b.dataset.act, i = parseInt(b.dataset.i, 10), c = _cq.cfgEdit;
  switch (act) {
    case 'horas-auto': {
      const doc = _cq.docs[_cq.anio]; if (!doc) break;
      const q = { ...doc.horas };
      ['convenio', 'horasSabado', 'horasDomingo', 'horasFT', 'horasFL', 'diasVacaciones'].forEach(k => { const v = parseFloat(String((document.getElementById('cqHA_' + k) || {}).value).replace(',', '.')); if (!isNaN(v)) q[k] = v; });
      const hd = _cqHorasDiaAuto(doc, q), inp = document.getElementById('cqHA_horasDia'); if (inp) inp.value = hd;
      _cqMsg(`Jornada calculada: ${hd.toFixed(2)} h por día de mañana/tarde. Pulsa «Guardar horas» para aplicarla.`, true);
      break;
    }
    case 'horas-guardar': {
      const doc = _cq.docs[_cq.anio]; if (!doc) break;
      try {
        const hh = {};
        ['convenio', 'horasDia', 'horasSabado', 'horasDomingo', 'horasFT', 'horasFL', 'diasVacaciones'].forEach(k => { const v = parseFloat(String((document.getElementById('cqHA_' + k) || {}).value).replace(',', '.')); if (isNaN(v) || v < 0) throw new Error(`Valor no válido en «${CQ_HORAS_ETQ[k]}».`); hh[k] = v; });
        await realDb.ref(`${CQ_BASE}/anios/${doc.year}/horas`).update(hh);
        Object.assign(doc.horas, hh); _cqMsg(`Horas de ${doc.year} actualizadas.`, true); _cqRenderConsulta();
      } catch (e) { _cqMsg(_cqErrorLegible(e), false); }
      break;
    }
    case 'publicar': {
      if (!_cq.anio) break;
      const nv = _cq.pub[_cq.anio] !== true;
      try { await realDb.ref(`${CQ_BASE}/indice/${_cq.anio}`).set(nv); _cq.pub[_cq.anio] = nv; _cqRellenarSelectAnios(); _cqRenderConsulta(); _cqMsg(nv ? `Año ${_cq.anio} publicado: ya lo ven todos los usuarios.` : `Año ${_cq.anio} oculto para los usuarios.`, true); }
      catch (e) { _cqMsg(_cqErrorLegible(e), false); }
      break;
    }
    case 'fest-del': _cq.festivosEdit.splice(i, 1); _cqRenderFestivosEdit(); if (_cq.borrador) _cqMsg('Has quitado un festivo: pulsa «Generar año» para recalcular el calendario.', 'aviso'); break;
    case 'fest-add': _cq.festivosEdit.push({ fecha: '', nombre: '' }); _cqRenderFestivosEdit(); break;
    case 'excl-col': { const id = b.dataset.id, fs = _cq.festivosEdit.filter(f => f.fecha).map(f => f.fecha), todos = fs.every(f => !(_cq.excl[id] || []).includes(f)); _cq.excl[id] = todos ? fs.slice() : []; _cqRenderExcluidosEdit(); break; }
    case 'excl-fila': { const fe = b.dataset.fecha, ids = _cq.config.operarios.map(o => o.id), todos = ids.every(id => !(_cq.excl[id] || []).includes(fe)); ids.forEach(id => { const q = new Set(_cq.excl[id] || []); todos ? q.add(fe) : q.delete(fe); _cq.excl[id] = [...q]; }); _cqRenderExcluidosEdit(); break; }
    case 'fest-proponer': {
      const y = parseInt(document.getElementById('cqGenAnio').value, 10); if (!(y >= 2000 && y <= 2100)) return _cqMsg('Indica primero el año.', false);
      const p = _cqProponerFestivosAnio(y); _cq.festivosEdit = p.lista; _cqRenderFestivosEdit();
      _cqMsg(p.fuera.length ? `Propuestos ${p.lista.length} festivos entre semana. Caen en fin de semana y NO se han incluido: ${p.fuera.map(f => `${f.nombre} (${f.dia} ${f.fecha.slice(8)}/${f.fecha.slice(5, 7)})`).join(', ')}. Añádelos si hay día trasladado o si los computáis como festivo.` : `Propuestos ${p.lista.length} festivos entre semana. Revísalos y añade los autonómicos/locales que falten.`, true); break; }
    case 'generar': await _cqGenerar(); break;
    case 'exportar': await cuadranteExportarExcel(); break;
    case 'guardar-anio': await _cqGuardarAnio(); break;
    case 'op-add': { const n = 'Nuevo operario'; let id = _cqSlug(n + c.operarios.length + Date.now()); c.operarios.push({ id, nombre: '' }); _cqRenderConfig(); break; }
    case 'op-del': { const o = c.operarios[i]; if (o && confirm(`¿Quitar a ${o.nombre || 'este operario'} del cuadrante?`)) { c.operarios.splice(i, 1); c.puestosTarde = c.puestosTarde.filter(id => id !== o.id); _cqRenderConfig(); } break; }
    case 'op-up': if (i > 0) { [c.operarios[i - 1], c.operarios[i]] = [c.operarios[i], c.operarios[i - 1]]; _cqRenderConfig(); } break;
    case 'op-down': if (i < c.operarios.length - 1) { [c.operarios[i + 1], c.operarios[i]] = [c.operarios[i], c.operarios[i + 1]]; _cqRenderConfig(); } break;
    case 'tarde-add': { const libre = c.operarios.find(o => !c.puestosTarde.includes(o.id)); if (libre) { c.puestosTarde.push(libre.id); _cqRenderConfig(); } break; }
    case 'tarde-del': c.puestosTarde.splice(i, 1); _cqRenderConfig(); break;
    case 'cfg-guardar': await _cqGuardarConfig(); break;
    case 'cfg-semilla': if (confirm('Se sustituirán los operarios y puestos actuales por los de tu cuadrante 2026 (sin guardar hasta que pulses «Guardar configuración»). ¿Continuar?')) { _cq.cfgEdit = _cqConfigSemilla2026(); _cqRenderConfig(); } break;
  }
}
function _cqCambio(ev) {
  const t = ev.target, f = t.dataset && t.dataset.f, c = _cq.cfgEdit;
  if (t.id && t.id.indexOf('cqH_') === 0 && _cq.borrador && _cq.borrador.horas) {   // horas editadas tras generar: se recalcula el resumen al momento
    const k = t.id.slice(4), v = parseFloat(String(t.value).replace(',', '.'));
    if (k in _cq.borrador.horas && !isNaN(v) && v >= 0) {
      const ant = _cq.borrador.horas[k];
      if (k === 'horasDia') (_cq.borrador.operarios || []).forEach(o => { if (o.horasDia != null && Math.abs(Number(o.horasDia) - ant) < 1e-9) o.horasDia = null; });   // quien tenía la jornada igual a la general, ahora la sigue
      _cq.borrador.horas[k] = v; _cqRenderBorrador();
      const prop = k === 'horasDia' ? (_cq.borrador.operarios || []).filter(o => o.horasDia != null).map(o => o.nombre) : [];
      if (prop.length) _cqMsg('Horas L-V generales actualizadas. No cambian ' + prop.join(', ') + ': tienen jornada propia (se cambia en Configuración, bajo cada operario).', 'aviso');
    }
    return;
  }
  if (_cq.borrador && (f === 'fest-fecha' || f === 'excl' || (t.id || '').indexOf('cqLoc_') === 0)) _cqMsg('Has cambiado festivos, excepciones o locales: pulsa «Generar año» para recalcular el calendario (el borrador actual no los incluye).', 'aviso');
  if (t.id === 'cqAnio') { _cq.anio = parseInt(t.value, 10) || null; _cqRenderConsulta(); return; }
  if (t.id === 'cqMes') { _cq.mes = parseInt(t.value, 10) || 0; _cqRenderConsulta(); return; }
  if (t.id === 'cqFiltro') { _cq.filtro = t.value; _cqRenderConsulta(); return; }
  if (t.id === 'cqBorMes') { _cq.mes = parseInt(t.value, 10) || 0; _cqRenderBorrador(); return; }
  if (t.id === 'cqGenAnio') { _cq.festivosEdit = []; _cq.excl = {}; _cq.borrador = null; const b = document.getElementById('cqBorrador'); if (b) b.innerHTML = ''; _cqRenderFestivosEdit(); _cqRenderLocalesEdit(); return; }
  if (!f) return;
  const i = parseInt(t.dataset.i, 10);
  if (f === 'fest-fecha') { _cq.festivosEdit[i].fecha = t.value; _cqRenderExcluidosEdit(); }
  else if (f === 'fest-nombre') { _cq.festivosEdit[i].nombre = t.value; _cqRenderExcluidosEdit(); }
  else if (f === 'op-nombre') c.operarios[i].nombre = t.value;
  else if (f === 'op-uid') c.operarios[i].uid = t.value;
  else if (f === 'op-fin' || f === 'op-fest') { const op = c.operarios[i], pf = _cqPerfil(op); op.finde = pf.finde; op.fest = pf.fest; delete op.lv; if (f === 'op-fin') { op.finde = t.checked; _cqRenderConfig(); } else op.fest = t.checked; }
  else if (f === 'op-hdia') c.operarios[i].horasDia = t.value;
  else if (f === 'op-tdia') c.operarios[i].tardeDia = t.value;
  else if (f === 'op-thor') c.operarios[i].tardeHoras = t.value;
  else if (f === 'op-puente') { c.semilla = c.semilla || { desdeAnio: new Date().getFullYear() + 1, finId: c.operarios[0].id, tardeId: c.puestosTarde[0], puentesCiclo: [] }; const s = new Set(c.semilla.puentesCiclo || []); t.checked ? s.add(t.dataset.id) : s.delete(t.dataset.id); c.semilla.puentesCiclo = [...s]; }
  else if (f === 'tarde') c.puestosTarde[i] = t.value;
  else if (f === 'excl') { const s = new Set(_cq.excl[t.dataset.id] || []); t.checked ? s.delete(t.dataset.fecha) : s.add(t.dataset.fecha); _cq.excl[t.dataset.id] = [...s]; _cqExclAviso(); }
  else if (f === 'sem') { c.semilla = c.semilla || { puentesCiclo: [] }; c.semilla[t.dataset.k] = t.value; }
}

const CQ_CSS = `
#cuadranteScreen .cq-tabs{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 16px}
#cuadranteScreen .cq-tab{padding:10px 16px;min-height:44px;background:var(--bg-card);color:var(--text-secondary);border:1px solid var(--border);border-radius:var(--radius-md);cursor:pointer;font-family:var(--font-body);font-size:.9rem}
#cuadranteScreen .cq-tab.activo{background:var(--blue-glow);border-color:var(--blue-dim);color:var(--text-primary);font-weight:700}
#cuadranteScreen .cq-panel{display:none}#cuadranteScreen .cq-panel.activo{display:block}
#cuadranteScreen .cq-barra{display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end;margin:0 0 14px}
#cuadranteScreen .cq-campo{display:flex;flex-direction:column;gap:4px;font-size:.78rem;color:var(--text-secondary)}
#cuadranteScreen .cq-campo input,#cuadranteScreen .cq-campo select{min-height:40px}
#cuadranteScreen .cq-fila{display:flex;gap:8px;align-items:center;margin:0 0 8px;flex-wrap:wrap}
#cuadranteScreen .cq-fila input[type=text],#cuadranteScreen .cq-fila select{flex:1 1 150px;min-width:0}
#cuadranteScreen .cq-fila input[type=date]{flex:0 1 150px}
#cuadranteScreen .cq-num{width:24px;text-align:center;color:var(--text-muted)}
#cuadranteScreen .cq-etq{flex:0 0 130px;color:var(--text-secondary);font-size:.85rem}
#cuadranteScreen .cq-chk{display:flex;align-items:center;gap:6px;font-size:.8rem;color:var(--text-secondary);white-space:nowrap}
#cuadranteScreen .cq-mini{min-width:40px;min-height:40px;background:transparent;border:1px solid var(--border);border-radius:var(--radius-md);color:var(--text-secondary);cursor:pointer}
#cuadranteScreen .cq-sub{margin:20px 0 8px;font-family:var(--font-display);letter-spacing:.05em;text-transform:uppercase;font-size:.95rem;color:var(--text-primary)}
#cuadranteScreen .cq-nota,#cuadranteScreen .cq-vacio{font-size:.82rem;color:var(--text-muted);margin:6px 0 12px}
#cuadranteScreen .cq-mensaje{margin:0 0 12px;padding:0}
#cuadranteScreen .cq-mensaje.cq-ok,#cuadranteScreen .cq-mensaje.cq-error,#cuadranteScreen .cq-mensaje.cq-aviso{padding:10px 12px;border-radius:var(--radius-md);font-size:.85rem;border:1px solid}
#cuadranteScreen .cq-mensaje.cq-aviso{background:linear-gradient(rgba(240,165,0,.14),rgba(240,165,0,.14)),var(--bg-surface,#161b25);border-color:#f0a500}
#cuadranteScreen .cq-mensaje.cq-ok{background:var(--green-dim);border-color:var(--green)}
#cuadranteScreen .cq-mensaje.cq-error{background:var(--red-dim);border-color:var(--red)}
#cuadranteScreen .cq-scroll{overflow-x:visible;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--bg-card);margin-bottom:10px}
#cuadranteScreen .cq-tabla{border-collapse:collapse;width:100%;table-layout:fixed;font-size:.7rem}
#cuadranteScreen .cq-tabla th,#cuadranteScreen .cq-tabla td{border:1px solid var(--border);padding:3px 0;text-align:center;min-width:0;overflow:hidden}
#cuadranteScreen .cq-tabla thead th small{display:block;font-weight:400;opacity:.7}
#cuadranteScreen .cq-tabla .cq-nombre{position:sticky;left:0;z-index:1;background:var(--bg-surface);text-align:left;padding:4px 6px;width:64px;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:.62rem}
#cuadranteScreen .cq-resumen td,#cuadranteScreen .cq-resumen th{min-width:52px}
#cuadranteScreen .cq-resumen{table-layout:auto}
#cuadranteScreen .cq-tabla thead th small{font-size:.55rem}
#cuadranteScreen .cq-tabla:not(.cq-resumen) th,#cuadranteScreen .cq-tabla:not(.cq-resumen) td{font-size:.6rem;padding:3px 0;min-width:0;width:auto}
#cuadranteScreen .cq-tabla:not(.cq-resumen) .cq-nombre{width:96px;min-width:96px;padding:3px 4px;text-align:left;white-space:normal;overflow:visible;text-overflow:clip;word-break:break-word;line-height:1.15;font-size:.62rem}
#cuadranteScreen .cq-izq{text-align:left!important;font-size:.7rem}
#cuadranteScreen .cq-fin{background-color:rgba(255,255,255,.04)}
#cuadranteScreen .cq-fest{color:var(--red)}
#cuadranteScreen .cq-c.cq-M{background:rgba(59,130,246,.18)}
#cuadranteScreen .cq-c.cq-T{background:rgba(245,158,11,.30)}
#cuadranteScreen .cq-c.cq-MT{background:linear-gradient(90deg,rgba(59,130,246,.18) 50%,rgba(245,158,11,.30) 50%)}
#cuadranteScreen .cq-mensaje:not(:empty){position:sticky;top:calc(env(safe-area-inset-top,0px) + 62px);z-index:30;box-shadow:0 4px 12px rgba(0,0,0,.4)}
#cuadranteScreen .cq-mensaje.cq-ok{background:linear-gradient(var(--green-dim),var(--green-dim)),var(--bg-surface,#161b25)}
#cuadranteScreen .cq-mensaje.cq-error{background:linear-gradient(var(--red-dim),var(--red-dim)),var(--bg-surface,#161b25)}
#cqConfig > .cq-barra:last-child{position:sticky;bottom:0;z-index:6;margin-top:14px;padding:10px 12px;background:var(--bg-surface,#161b25);border-top:1px solid rgba(255,255,255,.14);border-radius:10px 10px 0 0}
#cuadranteScreen .cq-c.cq-L{color:var(--text-muted)}
#cuadranteScreen .cq-c.cq-FS,#cuadranteScreen .cq-c.cq-FD{background:rgba(168,85,247,.30)}
#cuadranteScreen .cq-c.cq-FT{background:rgba(239,68,68,.38);font-weight:700}
#cuadranteScreen .cq-c.cq-FL{background:rgba(34,197,94,.25)}
#cuadranteScreen .cq-c.cq-edit{cursor:pointer}#cuadranteScreen .cq-c.cq-edit:hover{outline:2px solid var(--blue);outline-offset:-2px}
.cq-aviso{margin:0 0 14px;padding:10px 14px;border:1px solid var(--blue-dim);background:var(--blue-glow);border-radius:var(--radius-md);font-size:.85rem;line-height:1.5}
#cuadranteScreen .cq-neg{color:var(--red)}#cuadranteScreen .cq-pos{color:var(--green)}
#cuadranteScreen .cq-leyenda{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:.75rem;color:var(--text-secondary);margin:6px 0 4px}
#cuadranteScreen .cq-leyenda b{display:inline-block;min-width:26px;padding:1px 4px;text-align:center;border-radius:4px;font-size:.7rem}
`;

function _cqMontar() {
  if (_cq.montado && document.getElementById('cuadranteScreen')) return;
  if (!document.getElementById('cqStyles')) { const st = document.createElement('style'); st.id = 'cqStyles'; st.textContent = CQ_CSS; document.head.appendChild(st); }
  if (!document.getElementById('cuadranteScreen')) {
    const scr = document.createElement('div'); scr.className = 'screen'; scr.id = 'cuadranteScreen';
    scr.innerHTML = `
      <h1 class="title">📆 Cuadrante</h1>
      <div class="cq-tabs">
        <button type="button" class="cq-tab activo" data-tab="consulta">Consultar</button>
        <button type="button" class="cq-tab cq-solo-admin" data-tab="generar">Generar año</button>
        <button type="button" class="cq-tab cq-solo-admin" data-tab="config">Configuración</button>
      </div>
      <div id="cqMensaje" class="cq-mensaje"></div>
      <div class="cq-panel activo" data-panel="consulta">
        <div class="cq-barra">
          <label class="cq-campo">Año<select id="cqAnio"></select></label>
          <label class="cq-campo">Mes<select id="cqMes">${CQ_MESES.map((m, i) => `<option value="${i}">${m}</option>`).join('')}</select></label>
          <label class="cq-campo">Operario<select id="cqFiltro"><option value="">Todos</option></select></label>
          <button type="button" class="button cq-solo-admin" data-act="exportar">⬇ Excel</button>
          <button type="button" class="button cq-solo-admin" data-act="exportar-mes">⬇ Excel del mes</button>
          <button type="button" class="button cq-solo-admin" id="cqBtnPub" data-act="publicar"></button>
        </div>
        <div id="cqVista"></div><div id="cqResumen"></div><div id="cqHorasAnio"></div>
      </div>
      <div class="cq-panel cq-solo-admin" data-panel="generar">
        <div class="cq-barra"><label class="cq-campo">Año a generar<input type="number" id="cqGenAnio" min="2000" max="2100"></label></div>
        <h4 class="cq-sub">Festivos nacionales y autonómicos del año</h4>
        <div class="cq-barra"><button type="button" class="button" data-act="fest-proponer">Proponer festivos</button><button type="button" class="button" data-act="fest-add">+ Añadir festivo</button></div>
        <div id="cqFestivos"></div>
        <h4 class="cq-sub">¿A quién se aplica cada festivo? <span id="cqExclAviso"></span></h4><p class="cq-nota">Por defecto todos los festivos se aplican a todos. Si hay personal de otra comunidad, <b>desmarca</b> los festivos que esa persona NO tiene. Pulsa un nombre para marcar o desmarcar toda su columna, o un festivo para marcar o desmarcar toda su fila. Sus festivos propios añádelos como locales.</p><div id="cqExcluidos"></div>
        <h4 class="cq-sub">Festivos locales de cada operario</h4>
        <div id="cqLocales"></div>
        
        <h4 class="cq-sub">Horas del año</h4>
        <div class="cq-barra" id="cqHoras"></div>
        <div class="cq-barra"><button type="button" class="button" data-act="generar">⚙️ Generar año</button></div>
        <div id="cqBorrador"></div>
      </div>
      <div class="cq-panel cq-solo-admin" data-panel="config"><div id="cqConfig"></div></div>
      <button type="button" class="button back-button" onclick="showScreen('menuScreen')">← Volver al menú</button>`;
    scr.addEventListener('click', _cqClick); scr.addEventListener('change', _cqCambio); scr.addEventListener('input', _cqCambio);
    const ref = document.getElementById('menuScreen'); (ref && ref.parentNode ? ref.parentNode : document.body).appendChild(scr);
  }
  if (!document.getElementById('menuCuadranteBtn')) {
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'button back-button'; btn.id = 'menuCuadranteBtn'; btn.textContent = '📆 Cuadrante';
    btn.addEventListener('click', () => showScreen('cuadranteScreen'));
    const ref = document.getElementById('menuCentroOperativoBtn'), menu = document.getElementById('menuScreen');
    if (ref) ref.insertAdjacentElement('beforebegin', btn); else if (menu) menu.appendChild(btn);
  }
  _cq.montado = true;
}
(function _cqIniciar() {
  const arrancar = () => { try { _cqMontar(); } catch (e) { console.warn('Cuadrante: no se pudo montar', e); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arrancar); else arrancar();
})();

/* ===== LISTA DE LA COMPRA (con aprobación) + BUZÓN DE SUGERENCIAS (añadir al final de app.js) ===== */
(function () {
  const CSS = `
#compraScreen .cp-tabs{display:flex;gap:8px;margin:0 0 14px;flex-wrap:wrap}
#compraScreen .cp-tab{padding:10px 16px;min-height:44px;background:var(--bg-card);color:var(--text-secondary);border:1px solid var(--border);border-radius:var(--radius-md);cursor:pointer}
#compraScreen .cp-tab.activo{background:var(--blue-glow);border-color:var(--blue-dim);color:var(--text-primary);font-weight:700}
#compraScreen .cp-panel{display:none}#compraScreen .cp-panel.activo{display:block}
#compraScreen .cp-add{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:0 0 14px}
#compraScreen .cp-add input[type=text]{flex:1 1 150px;min-width:0;min-height:42px}
#compraScreen .cp-add .cp-cant{flex:0 1 110px}
#compraScreen .cp-chkl{display:flex;align-items:center;gap:6px;font-size:.85rem;color:var(--text-secondary);white-space:nowrap}
#compraScreen .cp-cab{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:16px 0 8px;font-size:.95rem}
#compraScreen .cp-item{display:flex;align-items:center;gap:10px;padding:10px;margin:0 0 8px;background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius-md)}
#compraScreen .cp-item.cp-urg{border-left:4px solid var(--red)}
#compraScreen .cp-item.cp-hecho{opacity:.75}
#compraScreen .cp-txt{flex:1;min-width:0;line-height:1.35}
#compraScreen .cp-txt small{display:block;color:var(--text-muted);font-size:.8rem}
#compraScreen .cp-acc{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
#compraScreen .cp-tag{background:var(--red);color:#fff;font-size:.68rem;padding:2px 7px;border-radius:8px;margin-left:6px;font-weight:700;white-space:nowrap}
#compraScreen .cp-tag.cp-ok{background:#2e7d32}#compraScreen .cp-tag.cp-warn{background:#b7791f}#compraScreen .cp-tag.cp-no{background:#c0392b}
#compraScreen .cp-btn{min-width:44px;min-height:44px;background:transparent;border:1px solid var(--border);border-radius:var(--radius-md);color:var(--text-primary);cursor:pointer;font-size:1.1rem}
#compraScreen .cp-vacio,#compraScreen .cp-nota{font-size:.85rem;color:var(--text-muted);margin:8px 0}
#compraScreen textarea{width:100%;min-height:90px;box-sizing:border-box;margin:6px 0}
#compraScreen .cp-msg{min-height:20px;font-size:.85rem;margin:0 0 8px}`;

  const cp = { items: {}, sug: {}, ref: null, refS: null };
  window._cpItems = () => cp.items;   // la usa el desplegable «Elegir del almacén»
  const esc = s => _cqEsc(String(s == null ? '' : s));
  const admin = () => localStorage.getItem('usuarioRol') === 'admin';
  const nombre = () => localStorage.getItem('usuarioNombre') || 'Usuario';
  const uidAct = () => (auth.currentUser && auth.currentUser.uid) || localStorage.getItem('usuarioUid');
  const base = () => `compra/${INST()}`;
  const fmt = iso => (iso || '').slice(0, 10).split('-').reverse().join('/');
  const el = id => document.getElementById(id);
  const est = i => i.estado || (i.comprado ? 'comprada' : 'aceptada');
  function msg(t, ok) {
    const m = el('cpMsg'); if (!m) return;
    m.textContent = t; m.style.color = ok ? 'var(--green)' : 'var(--red)';
    clearTimeout(msg._t); msg._t = setTimeout(() => { m.textContent = ''; }, 4000);
  }
  function avisar(item, texto) {
    if (!item || !item.uid || item.uid === uidAct()) return;
    realDb.ref('notificaciones').push({ mensaje: texto, fecha: new Date().toISOString(), autor: nombre(), destinatarios: [item.uid] }).catch(() => {});
  }
  const desc = (n, c) => `"${n}"${c ? ' (' + c + ')' : ''}`;

  function renderLista() {
    const host = el('cpLista'); if (!host) return;
    const uid = uidAct(), adm = admin();
    const todos = Object.entries(cp.items).map(([id, v]) => ({ id, ...v, e: est(v) }));
    const urg = (a, b) => (b.urgente ? 1 : 0) - (a.urgente ? 1 : 0) || (a.fecha || '').localeCompare(b.fecha || '');
    const sol = todos.filter(i => i.e === 'solicitada').sort(urg);
    const acep = todos.filter(i => i.e === 'aceptada').sort(urg);
    const cierre = i => i.compradoEn || i.resueltoEn || i.fecha || '';
    const rec = todos.filter(i => i.e === 'comprada' || i.e === 'rechazada').sort((a, b) => cierre(b).localeCompare(cierre(a))).slice(0, 15);
    const mias = todos.filter(i => i.uid === uid && i.e !== 'aceptada').sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '')).slice(0, 10);
    const chip = i => ({ solicitada: '<span class="cp-tag cp-warn">PENDIENTE DE REVISIÓN</span>', aceptada: '<span class="cp-tag cp-ok">ACEPTADA</span>', rechazada: '<span class="cp-tag cp-no">NO ACEPTADA</span>', comprada: '<span class="cp-tag cp-ok">COMPRADA</span>' }[i.e]);
    const botones = i => {
      const b = (act, ic, t) => `<button type="button" class="cp-btn" data-act="${act}" data-id="${i.id}" title="${t}">${ic}</button>`;
      if (adm) {
        if (i.e === 'solicitada') return b('aceptar', '✅', 'Aceptar') + b('aceptar-edit', '✏️', 'Aceptar con cambios') + b('rechazar', '❌', 'No aceptar') + b('borrar', '🗑', 'Eliminar');
        if (i.e === 'aceptada') return b('comprado', '☐', 'Marcar como comprado') + (i.almacenId ? b('recibido', '📦', 'Comprado y recibido: sumar al stock') : '') + b('editar', '✏️', 'Editar producto o cantidad') + b('borrar', '🗑', 'Eliminar');
        if (i.e === 'comprada') return b('reponer', '↩', 'Volver a la lista') + b('borrar', '🗑', 'Eliminar');
        return b('aceptar', '✅', 'Aceptar de todos modos') + b('borrar', '🗑', 'Eliminar');
      }
      return (i.uid === uid && (i.e === 'solicitada' || i.e === 'rechazada')) ? b('borrar', '🗑', i.e === 'solicitada' ? 'Cancelar mi petición' : 'Quitar') : '';
    };
    const fila = i => `<div class="cp-item${i.urgente && i.e !== 'comprada' ? ' cp-urg' : ''}${i.e === 'comprada' || i.e === 'rechazada' ? ' cp-hecho' : ''}">
      <div class="cp-txt"><b>${esc(i.nombre)}</b>${i.cantidad ? ' · ' + esc(i.cantidad) : ''}${i.urgente && i.e !== 'comprada' ? '<span class="cp-tag">URGENTE</span>' : ''} ${chip(i)}
        <small>Pedido por ${esc(i.autor || '')} · ${fmt(i.fecha)}${i.e === 'comprada' ? ' · comprado ' + fmt(i.compradoEn) : ''}</small>
        ${i.original ? `<small>Ajustada por administración (pedido: ${esc(i.original.nombre)}${i.original.cantidad ? ' · ' + esc(i.original.cantidad) : ''})</small>` : ''}
        ${i.e === 'rechazada' && i.motivo ? `<small>Motivo: ${esc(i.motivo)}</small>` : ''}</div>
      <div class="cp-acc">${botones(i)}</div></div>`;
    const seccion = (tit, lista, vacio) => `<div class="cp-cab"><b>${tit} (${lista.length})</b></div>${lista.length ? lista.map(fila).join('') : `<p class="cp-vacio">${vacio}</p>`}`;
    host.innerHTML =
      (adm ? seccion('🔔 Pendientes de aprobar', sol, 'No hay peticiones por revisar ✅') : '') +
      `<div class="cp-cab"><b>🛒 Lista de la compra (${acep.length})</b><button type="button" class="button" data-act="compartir">📤 Compartir</button></div>` +
      (acep.length ? acep.map(fila).join('') : '<p class="cp-vacio">No hay nada aceptado por comprar.</p>') +
      (!adm && mias.length ? seccion('📝 Mis peticiones', mias, '') : '') +
      (adm && rec.length ? `<div class="cp-cab"><b>Recientes (compradas / no aceptadas)</b><button type="button" class="button" data-act="vaciar">🧹 Vaciar</button></div>${rec.map(fila).join('')}` : '');
    const t = el('cpTabCompra'); if (t) t.textContent = `🛒 Compra${adm && sol.length ? ' (' + sol.length + ' por aprobar)' : ''}`;
  }

  function renderSug() {
    const host = el('cpSugLista'); if (!host) return;
    const lista = Object.entries(cp.sug).map(([id, v]) => ({ id, ...v })).sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
    host.innerHTML = `<h4>Sugerencias recibidas (${lista.filter(s => !s.revisada).length} nuevas)</h4>` + (lista.length ? lista.map(s => `
      <div class="cp-item${s.revisada ? ' cp-hecho' : ''}"><div class="cp-txt"><b>${esc(s.tipo || 'Otro')}</b> · ${esc(s.texto)}
        <small>${s.anonimo ? 'Anónima' : esc(s.autor || '')} · ${fmt(s.fecha)}${s.revisada ? ' · revisada' : ''}</small></div>
        ${s.revisada ? '' : `<button type="button" class="cp-btn" data-act="sug-ok" data-id="${s.id}" title="Marcar como revisada">✓</button>`}
        <button type="button" class="cp-btn" data-act="sug-del" data-id="${s.id}" title="Eliminar">🗑</button></div>`).join('') : '<p class="cp-vacio">Todavía no hay sugerencias.</p>');
  }

  function cambiarTab(tab) {
    document.querySelectorAll('#compraScreen .cp-tab').forEach(b => b.classList.toggle('activo', b.dataset.tab === tab));
    document.querySelectorAll('#compraScreen .cp-panel').forEach(p => p.classList.toggle('activo', p.dataset.panel === tab));
  }

  function abrir() {
    mount(); cambiarTab('compra');
    document.querySelectorAll('#compraScreen .cp-solo-admin').forEach(e => { e.style.display = admin() ? '' : 'none'; });
    if (cp.ref) cp.ref.off();
    cp.ref = realDb.ref(`${base()}/compra`);
    cp.ref.on('value', s => { cp.items = s.val() || {}; renderLista(); }, e => msg('No se pudo cargar la lista: ' + e.message, false));
    if (admin()) {
      if (cp.refS) cp.refS.off();
      cp.refS = realDb.ref(`sugerencias/${INST()}`);
      cp.refS.on('value', s => { cp.sug = s.val() || {}; renderSug(); }, e => console.warn('Sugerencias:', e.message));
    }
  }

  function textoLista() {
    const acep = Object.values(cp.items).filter(i => est(i) === 'aceptada').sort((a, b) => (b.urgente ? 1 : 0) - (a.urgente ? 1 : 0));
    return '🛒 Lista de la compra\n' + acep.map(i => `- ${_h(i.nombre)}${i.cantidad ? ' (' + i.cantidad + ')' : ''}${i.urgente ? ' ⚠ URGENTE' : ''}`).join('\n');
  }

  function pedirCambios(i) {
    return new Promise(resolve => {
      const ov = document.createElement('div');
      ov.style.cssText = 'position:fixed;inset:0;z-index:1100;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;padding:16px';
      ov.innerHTML = `<div style="background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius-md);padding:18px;max-width:380px;width:100%">
        <h3 style="margin:0 0 10px">Editar artículo</h3>
        <label style="display:block;font-size:.9rem;color:var(--text-secondary)">Producto<input type="text" id="cpEdNom" maxlength="80" style="width:100%;box-sizing:border-box;margin:4px 0 10px;min-height:42px"></label>
        <label style="display:block;font-size:.9rem;color:var(--text-secondary)">Cantidad<input type="text" id="cpEdCan" maxlength="30" style="width:100%;box-sizing:border-box;margin:4px 0 10px;min-height:42px"></label>
        <div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" class="button" id="cpEdNo">Cancelar</button><button type="button" class="button" id="cpEdSi">Guardar</button></div></div>`;
      document.body.appendChild(ov);
      ov.querySelector('#cpEdNom').value = i.nombre || '';
      ov.querySelector('#cpEdCan').value = i.cantidad || '';
      const fin = v => { ov.remove(); resolve(v); };
      ov.querySelector('#cpEdNo').onclick = () => fin(null);
      ov.querySelector('#cpEdSi').onclick = () => { const n = ov.querySelector('#cpEdNom').value.trim(); if (!n) return; fin({ nombre: n, cantidad: ov.querySelector('#cpEdCan').value.trim() }); };
    });
  }

  async function click(ev) {
    const t = ev.target.closest('[data-act],[data-tab]'); if (!t) return;
    if (t.dataset.tab) return cambiarTab(t.dataset.tab);
    const act = t.dataset.act, id = t.dataset.id, now = new Date().toISOString();
    if ((act === 'comprado' || act === 'reponer' || act === 'vaciar') && !admin()) return msg('Solo el administrador puede marcar lo comprado.', false);
    if (['aceptar', 'aceptar-edit', 'rechazar', 'editar', 'comprado', 'reponer', 'vaciar'].includes(act) && !admin()) return msg('Solo el administrador puede hacer esto.', false);
    const ref = `${base()}/compra/${id}`, i = cp.items[id];
    try {
      if (act === 'elegir') {
        if (window.cpElegirAlmacen) window.cpElegirAlmacen();
      } else if (act === 'add') {
        const n = el('cpNombre').value.trim(); if (!n) return msg('Escribe qué hay que comprar.', false);
        if (Object.values(cp.items).some(x => ['solicitada', 'aceptada'].includes(est(x)) && String(x.nombre).toLowerCase() === n.toLowerCase())) return msg('Ya está en la lista o pendiente de revisión.', false);
        const dato = { nombre: n, cantidad: el('cpCant').value.trim(), urgente: el('cpUrg').checked, autor: nombre(), uid: uidAct(), fecha: now, estado: admin() ? 'aceptada' : 'solicitada' };
        if (admin()) { dato.resueltoPor = nombre(); dato.resueltoEn = now; }
        const vinc = window._cpVinculo; if (vinc && vinc.nombre === n) Object.assign(dato, vinc.datos); window._cpVinculo = null;   // petición enlazada con el artículo elegido
        realDb.ref(`${base()}/compra`).push(dato).catch(e => msg('Error al añadir: ' + e.message, false));
        el('cpNombre').value = ''; el('cpCant').value = ''; el('cpUrg').checked = false;
        msg(admin() ? 'Añadido a la lista.' : 'Petición enviada. Administración la revisará y te avisará.', true);
      } else if (act === 'aceptar' || act === 'aceptar-edit' || act === 'editar') {
        if (!i) return;
        let nom = i.nombre, can = i.cantidad || '';
        if (act !== 'aceptar') { const r = await pedirCambios(i); if (!r) return; nom = r.nombre; can = r.cantidad; }
        const cambio = nom !== i.nombre || can !== (i.cantidad || '');
        const upd = { nombre: nom, cantidad: can };
        if (act !== 'editar') { upd.estado = 'aceptada'; upd.resueltoPor = nombre(); upd.resueltoEn = now; upd.motivo = null; }
        if (cambio && !i.original) upd.original = { nombre: i.nombre, cantidad: i.cantidad || '' };
        await realDb.ref(ref).update(upd);
        if (act === 'editar') { if (cambio) avisar(i, `🛒 Tu petición ${desc(i.nombre, i.cantidad)} ha sido ajustada: ahora ${desc(nom, can)}.`); }
        else avisar(i, cambio ? `🛒 Tu petición ${desc(i.nombre, i.cantidad)} ha sido aceptada con cambios: ahora ${desc(nom, can)}.` : `🛒 Tu petición ${desc(i.nombre, i.cantidad)} ha sido aceptada.`);
      } else if (act === 'rechazar') {
        if (!i) return;
        const motivo = prompt('Motivo (opcional, lo verá quien lo pidió):', ''); if (motivo === null) return;
        await realDb.ref(ref).update({ estado: 'rechazada', motivo: motivo.trim(), resueltoPor: nombre(), resueltoEn: now });
        avisar(i, `🛒 Tu petición ${desc(i.nombre, i.cantidad)} no ha sido aceptada${motivo.trim() ? ': ' + motivo.trim() : '.'}`);
      } else if (act === 'comprado') {
        await realDb.ref(ref).update({ estado: 'comprada', compradoPor: nombre(), compradoEn: now });
      } else if (act === 'recibido') {
        if (!i || !i.almacenId) return;
        if (!admin()) return msg('Solo el administrador puede marcar lo comprado.', false);
        const sug = (String(i.cantidad || '').match(/\d+(?:[.,]\d+)?/) || ['1'])[0].replace(',', '.');
        const r = prompt('Unidades recibidas de «' + i.nombre + '» (se sumarán al stock del almacén):', sug); if (r === null) return;
        const q = Number(String(r).replace(',', '.')); if (!(q > 0)) return msg('Escribe una cantidad mayor que 0.', false);
        const res = await _recibirEnAlmacen(i.almacenId, id, q);
        await realDb.ref(ref).update({ estado: 'comprada', compradoPor: nombre(), compradoEn: now });
        msg(res.ya ? 'Esa compra ya constaba como recibida en el almacén; queda marcada como comprada.' : '✔ Comprado y recibido: +' + q + ' al stock de «' + i.nombre + '».', true);
      } else if (act === 'reponer') {
        await realDb.ref(ref).update({ estado: 'aceptada', compradoPor: null, compradoEn: null });
      } else if (act === 'borrar') {
        if (confirm('¿Eliminar este artículo?')) await realDb.ref(ref).remove();
      } else if (act === 'vaciar') {
        const upd = {}; Object.entries(cp.items).forEach(([k, v]) => { if (['comprada', 'rechazada'].includes(est(v))) upd[k] = null; });
        if (Object.keys(upd).length && confirm('¿Borrar todos los artículos comprados y no aceptados?')) await realDb.ref(`${base()}/compra`).update(upd);
      } else if (act === 'compartir') {
        const txt = textoLista();
        if (navigator.share) await navigator.share({ text: txt }); else { await navigator.clipboard.writeText(txt); msg('Lista copiada al portapapeles.', true); }
      } else if (act === 'sugerir') {
        const tx = el('cpSugTexto').value.trim(); if (tx.length < 5) return msg('Escribe tu sugerencia.', false);
        const anon = el('cpSugAnon').checked;
        await realDb.ref(`sugerencias/${INST()}`).push({ texto: tx.slice(0, 1000), tipo: el('cpSugTipo').value, anonimo: anon, autor: anon ? null : nombre(), uid: anon ? null : uidAct(), fecha: now, revisada: false });
        el('cpSugTexto').value = ''; msg('¡Gracias! Tu sugerencia ha sido enviada a administración.', true);
      } else if (act === 'sug-ok') {
        await realDb.ref(`sugerencias/${INST()}/${id}`).update({ revisada: true });
      } else if (act === 'sug-del') {
        if (confirm('¿Eliminar esta sugerencia?')) await realDb.ref(`sugerencias/${INST()}/${id}`).remove();
      }
    } catch (e) { if (e && e.name !== 'AbortError') msg('Error: ' + e.message, false); }
  }

  function mount() {
    if (!el('cpStyles')) { const st = document.createElement('style'); st.id = 'cpStyles'; st.textContent = CSS; document.head.appendChild(st); }
    if (!el('compraScreen')) {
      const scr = document.createElement('div'); scr.className = 'screen'; scr.id = 'compraScreen';
      scr.innerHTML = `<h1 class="title">🛒 Compra y sugerencias</h1>
        <div class="cp-tabs"><button type="button" class="cp-tab activo" id="cpTabCompra" data-tab="compra">🛒 Compra</button><button type="button" class="cp-tab" data-tab="sug">💡 Sugerencias</button></div>
        <div id="cpMsg" class="cp-msg"></div>
        <div class="cp-panel activo" data-panel="compra">
          <p class="cp-nota">Pide aquí lo que falta y marca «Urgente» solo si no puede esperar. Administración revisará tu petición y verás si se acepta, se ajusta o no se acepta; también te llegará un aviso.</p>
          <div class="cp-elegir"><button type="button" class="button" data-act="elegir">📦 Elegir del almacén o de los recambios</button></div>
          <div class="cp-add"><input type="text" id="cpNombre" placeholder="¿Qué hay que comprar?" maxlength="80"><input type="text" id="cpCant" class="cp-cant" placeholder="Cantidad" maxlength="30">
            <label class="cp-chkl"><input type="checkbox" id="cpUrg"> Urgente</label><button type="button" class="button" data-act="add">➕ Pedir</button></div>
          <div id="cpLista"></div>
        </div>
        <div class="cp-panel" data-panel="sug">
          <p class="cp-nota">Propón mejoras, ideas o material. Solo las ve administración. Para averías o avisos urgentes, usa un parte de trabajo.</p>
          <select id="cpSugTipo"><option>Mejora</option><option>Material / compra</option><option>Seguridad</option><option>Organización</option><option>Otro</option></select>
          <textarea id="cpSugTexto" maxlength="1000" placeholder="Escribe tu sugerencia..."></textarea>
          <label class="cp-chkl"><input type="checkbox" id="cpSugAnon"> Enviar sin mi nombre</label>
          <p><button type="button" class="button" data-act="sugerir">📨 Enviar sugerencia</button></p>
          <div id="cpSugLista" class="cp-solo-admin"></div>
        </div>
        <button type="button" class="button back-button" onclick="showScreen('menuScreen')">← Volver al menú</button>`;
      scr.addEventListener('click', click);
      const ref = el('menuScreen'); (ref && ref.parentNode ? ref.parentNode : document.body).appendChild(scr);
    }
    if (!el('menuCompraBtn')) {
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'button back-button'; btn.id = 'menuCompraBtn'; btn.textContent = '🛒 Compra y sugerencias';
      btn.addEventListener('click', () => { showScreen('compraScreen'); abrir(); });
      const ref = el('menuCuadranteBtn') || el('menuCentroOperativoBtn'), menu = el('menuScreen');
      if (ref) ref.insertAdjacentElement('beforebegin', btn); else if (menu) menu.appendChild(btn);
    }
  }

  const arrancar = () => { try { mount(); } catch (e) { console.warn('Compra: no se pudo montar', e); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arrancar); else arrancar();
})();

/* ===== PERSONAS POR TRABAJO + PARTICIPANTES + RELEVO DEL TURNO DE TARDE (añadir al final de app.js) ===== */
(function () {
  const CSS = `.pn-bloque{margin:8px 0;font-size:.92rem}.pn-bloque label{display:flex;align-items:center;gap:8px;flex-wrap:wrap;color:var(--text-secondary)}.pn-select{min-height:40px}.pn-turno{display:block;margin-top:4px;color:var(--text-secondary);font-size:.85rem}
.pn-badge{font-size:.9rem;font-weight:700;color:var(--text-primary);margin:8px 0}
.pn-overlay{position:fixed;inset:0;z-index:1100;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;padding:16px}
.pn-dialog{background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius-md);padding:18px;max-width:420px;width:100%;max-height:90vh;overflow:auto}
.pn-dialog h3{margin:0 0 6px}.pn-dialog p{margin:6px 0;font-size:.92rem;color:var(--text-secondary)}
.pn-dialog label.pn-op{display:flex;align-items:center;gap:10px;padding:10px;margin:6px 0;border:1px solid var(--border);border-radius:var(--radius-md);cursor:pointer}
.pn-dialog input[type=text]{width:100%;box-sizing:border-box;margin:6px 0;min-height:42px}
.pn-dialog .pn-err{color:var(--red);min-height:20px;font-size:.88rem}
.pn-dialog .pn-btns{display:flex;gap:8px;justify-content:flex-end;margin-top:10px}`;
  const textoPersonas = n => (n === 1 ? '👤 En solitario' : `👥 ${n} personas`);

  /* ── Registro asociado a cada lista de asignación ── */
  function registroDe(cid) {
    const quitar = p => (cid.startsWith(p) ? cid.slice(p.length) : null);
    let id;
    if ((id = quitar('asig-sel-')) !== null || (id = quitar('newAsignado-')) !== null) return (db.mantenimientosPeriodicos || []).find(m => String(m.id) === id);
    if ((id = quitar('edit-asignado-')) !== null) return [...(db.workOrdersTareas || []), ...(db.workOrdersAverias || []), ...(db.workOrders || [])].find(o => o && String(o.id) === id);
    return null;
  }
  function notaTurno(cid) {
    const cont = document.getElementById(cid); if (!cont) return;
    const n = cont.parentElement && cont.parentElement.querySelector(`.pn-bloque[data-for="${cid}"] .pn-turno`);
    if (n) n.textContent = cont.dataset.turno === 'T' ? '🌙 Turno de tarde: si no se completa antes del viernes, pasa a la siguiente persona de tarde.' : '';
  }
  function inyectar(cid) {
    const cont = document.getElementById(cid); if (!cont || !cont.parentElement) return;
    if (!document.getElementById('pnCss')) { const st = document.createElement('style'); st.id = 'pnCss'; st.textContent = CSS; document.head.appendChild(st); }
    const reg = registroDe(cid) || {}, n = parseInt(reg.personasNecesarias, 10) || 1;
    let b = cont.parentElement.querySelector(`.pn-bloque[data-for="${cid}"]`);
    if (!b) { b = document.createElement('div'); b.className = 'pn-bloque'; b.dataset.for = cid; cont.insertAdjacentElement('afterend', b); }
    b.innerHTML = `<label>¿Cuántas personas deben hacerlo? <select class="pn-select" data-for="${cid}"><option value="1"${n === 1 ? ' selected' : ''}>En solitario</option><option value="2"${n === 2 ? ' selected' : ''}>2 personas</option><option value="3"${n === 3 ? ' selected' : ''}>3 personas</option></select></label><small class="pn-turno"></small>`;
    cont.dataset.turno = reg.asignadoATurno === 'T' ? 'T' : '';
    notaTurno(cid);
    if (!cont.dataset.pnEscucha) {
      cont.dataset.pnEscucha = '1';
      cont.addEventListener('change', e => { if (e.target.matches('input[type=checkbox]')) { cont.dataset.turno = ''; notaTurno(cid); } });
    }
  }
  window._pnLeer = function (cid) {
    const cont = document.getElementById(cid); if (!cont) return {};
    const out = {}, sel = cont.parentElement && cont.parentElement.querySelector(`.pn-select[data-for="${cid}"]`);
    if (sel) out.personasNecesarias = parseInt(sel.value, 10) || 1;
    out.asignadoATurno = (cont.dataset.turno === 'T' && cont.querySelector('input[type=checkbox]:checked')) ? 'T' : null;
    return out;
  };

  /* ── Enganches: lista de operarios y botón «De tarde» ── */
  const origCargar = window._cargarOperariosCheckboxes;
  if (typeof origCargar === 'function') window._cargarOperariosCheckboxes = async function (cid) {
    await origCargar.apply(this, arguments);
    if (cid !== 'notifAdminDestinatarios') { try { inyectar(cid); } catch (e) { console.warn('Personas:', e); } }
  };
  const origTarde = window.cuadranteAsignarTarde;
  if (typeof origTarde === 'function') window.cuadranteAsignarTarde = async function (btn) {
    await origTarde.apply(this, arguments);
    const cont = btn.closest('.asig-checkbox-container');
    if (cont && /^🌙 /.test(btn.textContent) && cont.querySelector('input[type=checkbox]:checked')) { cont.dataset.turno = 'T'; notaTurno(cont.id); }
  };

  /* ── Quién ha participado (al cerrar un trabajo) ── */
  window._pedirParticipantes = function (reg) {
    return new Promise(resolve => {
      const need = parseInt(reg.personasNecesarias, 10) || 1, yo = _sesionAutor();
      const uids = _getAsignadosUids(reg), noms = _getAsignadosNombres(reg);
      const lista = uids.map((u, k) => ({ uid: u, nombre: noms[k] || u }));
      if (!lista.some(p => p.uid === yo.uid)) lista.unshift({ uid: yo.uid, nombre: yo.nombre });
      const ov = document.createElement('div'); ov.className = 'pn-overlay';
      ov.innerHTML = `<div class="pn-dialog" role="dialog" aria-modal="true"><h3>¿Quién ha participado?</h3>
        <p>Este trabajo es: <b>${textoPersonas(need)}</b></p>
        ${lista.map((p, k) => `<label class="pn-op"><input type="checkbox" data-k="${k}"${p.uid === yo.uid ? ' checked' : ''}> ${_cqEsc(p.nombre)}</label>`).join('')}
        <input type="text" class="pn-otro" placeholder="Otra persona (opcional, escribe su nombre)" maxlength="60">
        <div class="pn-err"></div><div class="pn-btns"><button type="button" class="button pn-cancel">Cancelar</button><button type="button" class="button pn-ok">Confirmar y completar</button></div></div>`;
      document.body.appendChild(ov);
      const cerrar = v => { ov.remove(); resolve(v); };
      ov.querySelector('.pn-cancel').onclick = () => cerrar(null);
      ov.querySelector('.pn-ok').onclick = () => {
        const sel = [...ov.querySelectorAll('input[type=checkbox]:checked')].map(c => lista[+c.dataset.k]);
        const otro = ov.querySelector('.pn-otro').value.trim();
        if (otro) sel.push({ uid: '', nombre: otro });
        if (sel.length < need) { ov.querySelector('.pn-err').textContent = `Este trabajo es de ${need} persona${need > 1 ? 's' : ''} y has marcado ${sel.length}.`; return; }
        cerrar({ uids: sel.map(p => p.uid), nombres: sel.map(p => p.nombre) });
      };
    });
  };

  /* ── Etiqueta «En solitario / 2 personas / 3 personas» en las listas ── */
  let tBadge;
  function etiquetas() {
    document.querySelectorAll('button[onclick*="completeWorkOrder"],button[onclick*="completeMaintenance"]').forEach(b => {
      if (b.dataset.pn) return; b.dataset.pn = '1';
      const oc = b.getAttribute('onclick') || '', m = oc.match(/\((?:'([^']+)'|(\d+))/); if (!m) return;
      const id = m[1] || m[2];
      const reg = oc.includes('completeMaintenance') ? (db.mantenimientosPeriodicos || []).find(x => String(x.id) === id)
        : [...(db.workOrdersTareas || []), ...(db.workOrdersAverias || []), ...(db.workOrders || [])].find(o => o && String(o.id) === id);
      if (!reg) return;
      if (!document.getElementById('pnCss')) { const st = document.createElement('style'); st.id = 'pnCss'; st.textContent = CSS; document.head.appendChild(st); }
      const d = document.createElement('div'); d.className = 'pn-badge';
      d.textContent = textoPersonas(parseInt(reg.personasNecesarias, 10) || 1) + (reg.asignadoATurno === 'T' ? ' · 🌙 turno de tarde' : '');
      b.insertAdjacentElement('beforebegin', d);
    });
  }
  new MutationObserver(() => { clearTimeout(tBadge); tBadge = setTimeout(etiquetas, 60); }).observe(document.body, { childList: true, subtree: true });

  /* ── Relevo semanal: trabajos del turno de tarde sin completar pasan a la nueva persona de tarde ── */
  let ultimoDia = '';
    async function relevoTurno() {
    if (typeof window._relevoDia === 'function') return window._relevoDia();
    try {
      if (typeof auth === 'undefined' || !auth.currentUser || INST() === 'default') return;
      const hoy = _cqFechaLocal(), clave = hoy + '|' + INST(); if (ultimoDia === clave) return;
      const q = await cuadranteQuienDeTarde(hoy); if (!q || !q.uid) return;
      ultimoDia = clave;
      const lunesActual = cqIso(cqLunes(cqDate(hoy))), base = `instalaciones/${INST()}`;
      const lunesDe = (k, r) => {
        const f = k === 'mantenimientosPeriodicos' ? calcularProximaFecha(r).toISOString().slice(0, 10) : String(r.fechaProgramada || r.fecha || '').slice(0, 10);
        return f ? cqIso(cqLunes(cqDate(f))) : lunesActual;
      };
      let cambios = 0;
      for (const k of ['workOrdersTareas', 'workOrdersAverias', 'mantenimientosPeriodicos']) {
        const arr = db[k] || [];
        for (let i = 0; i < arr.length; i++) {
          const r = arr[i];
          if (!r || r.asignadoATurno !== 'T' || lunesDe(k, r) >= lunesActual) continue;
          if (_getAsignadosUids(r).length === 1 && _getAsignadosUids(r)[0] === q.uid) continue;
          const sid = await realDb.ref(`${base}/${k}/${i}/id`).once('value');
          if (String(sid.val()) !== String(r.id)) continue;
          await realDb.ref(`${base}/${k}/${i}`).update({ asignadoAUids: [q.uid], asignadoANombres: [q.nombre], asignadoAExterno: '' });
          r.asignadoAUids = [q.uid]; r.asignadoANombres = [q.nombre]; r.asignadoAExterno = ''; cambios++;
        }
      }
      if (cambios) { await saveToLocalStorage(); if (typeof updateNotificationIcons === 'function') updateNotificationIcons(); }
    } catch (e) { console.warn('Relevo del turno de tarde:', e); }
  }
  if (typeof auth !== 'undefined') auth.onAuthStateChanged(u => { if (u) setTimeout(relevoTurno, 8000); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(relevoTurno, 1500); });
})();

/* ===== BARRA FIJA CON LA INSTALACIÓN ACTIVA (añadir al final de app.js) ===== */
(function () {
  const KEY = 'instalacionesNombres', pidiendo = {};
  const nombres = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  const guardar = (id, n) => { const m = nombres(); m[id] = n; localStorage.setItem(KEY, JSON.stringify(m)); };
  function pintar() {
    try {
      const inst = localStorage.getItem('instalacionActiva');
      const main = document.getElementById('mainScreen');
      const enLogin = !!main && getComputedStyle(main).display !== 'none';
      let b = document.getElementById('barraInstalacion');
      if (!inst || inst === 'default' || enLogin) { if (b) b.style.display = 'none'; document.body.classList.remove('con-barra-inst'); return; }
      if (!b) { b = document.createElement('div'); b.id = 'barraInstalacion'; document.body.appendChild(b); }
      b.textContent = '🏭 ' + (nombres()[inst] || inst);
      b.style.display = 'block'; document.body.classList.add('con-barra-inst');
      if (!pidiendo[inst] && typeof auth !== 'undefined' && auth.currentUser) {
        pidiendo[inst] = true;
        realDb.ref(`instalaciones/${inst}/meta/nombre`).once('value')
          .then(s => { if (s.val()) { guardar(inst, s.val()); pintar(); } }).catch(() => {});
      }
    } catch (e) { console.warn('Barra de instalación:', e); }
  }
  function iniciar() {
    if (!document.getElementById('barraInstalacionCss')) {
      const st = document.createElement('style'); st.id = 'barraInstalacionCss';
      st.textContent = '#barraInstalacion{position:fixed;top:0;left:0;right:0;z-index:1002;display:none;padding:calc(5px + env(safe-area-inset-top,0px)) 12px 5px;background:var(--blue-dim);color:#fff;text-align:center;font-weight:700;font-size:.9rem;line-height:1.2;letter-spacing:.03em;box-shadow:var(--shadow-sm)}body.con-barra-inst{padding-top:calc(34px + env(safe-area-inset-top,0px))}body.con-barra-inst .notification-icons,body.con-barra-inst .stock-notification-icon{top:calc(40px + env(safe-area-inset-top,0px))}body.con-barra-inst .notification-bar{top:calc(28px + env(safe-area-inset-top,0px))}';
      document.head.appendChild(st);
    }
    new MutationObserver(m => { if (m.some(x => x.target.classList && x.target.classList.contains('screen'))) pintar(); })
      .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['style'] });
    pintar(); setTimeout(pintar, 1500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();

/* ===== FUSIÓN SEGURA DE PARTES Y MANTENIMIENTOS (añadir al final de app.js) =====
   Evita que dos usuarios se pisen: en vez de reemplazar la lista completa, aplica solo
   lo que ha cambiado cada uno (añadidos, modificados y eliminados) sobre la versión actual.
   Para desactivarlo sin quitar el código: localStorage.setItem('sinFusion', '1') */
(function () {
  if (typeof firebase === 'undefined' || !firebase.database || !firebase.database.Reference) return;
  const RP = firebase.database.Reference.prototype;
  const origSet = RP.set, origOn = RP.on;
  const NODOS = /\/instalaciones\/[^/]+\/(workOrdersTareas|workOrdersAverias|workOrders|mantenimientosPeriodicos)$/;
  const baseServidor = {};
  const lista = v => (Array.isArray(v) ? v : (v && typeof v === 'object' ? Object.values(v) : [])).filter(Boolean);
  const ruta = ref => { try { return decodeURIComponent(new URL(ref.toString()).pathname); } catch (e) { return ''; } };
  const conId = arr => arr.every(x => x.id !== undefined && x.id !== null);

  function fusionar(actual, nuevo, base) {
    const mapa = a => new Map(a.map(x => [String(x.id), x]));
    const mA = mapa(actual), mB = mapa(base), mN = mapa(nuevo), res = new Map(mA);
    mB.forEach((v, id) => { if (!mN.has(id)) res.delete(id); });                       // eliminados por este usuario
    mN.forEach((v, id) => {
      if (!mB.has(id)) res.set(id, v);                                                  // añadidos por este usuario
      else if (JSON.stringify(v) !== JSON.stringify(mB.get(id)) && res.has(id)) res.set(id, v); // modificados (sin resucitar lo borrado por otro)
    });
    return [...res.values()];
  }

  RP.on = function (tipo, cb) {
    const p = ruta(this);
    if (tipo === 'value' && typeof cb === 'function' && NODOS.test(p)) {
      const args = Array.prototype.slice.call(arguments);
      args[1] = function (snap) { baseServidor[p] = lista(snap.val()); return cb.apply(this, arguments); };
      return origOn.apply(this, args);
    }
    return origOn.apply(this, arguments);
  };

  RP.set = function (valor) {
    const p = ruta(this);
    const nuevo = valor === null || valor === undefined ? [] : (Array.isArray(valor) ? valor.filter(Boolean) : null);
    if (localStorage.getItem('sinFusion') === '1' || !NODOS.test(p) || !nuevo || !baseServidor[p] || !conId(nuevo) || !conId(baseServidor[p])) {
      return origSet.apply(this, arguments);
    }
    const base = baseServidor[p];
    return this.transaction(cur => { const r = fusionar(lista(cur), nuevo, base); return r.length ? r : null; }).then(() => undefined);
  };
  window._fusionarListas = fusionar;
})();

/* ===== AVISO DE CONEXIÓN (añadir al final de app.js) ===== */
(function () {
  if (typeof firebase === 'undefined' || !firebase.database) return;
  let temporizador = null;
  function barra() {
    let b = document.getElementById('avisoConexion');
    if (!b) {
      b = document.createElement('div'); b.id = 'avisoConexion';
      b.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:1003;display:none;padding:10px 14px calc(10px + env(safe-area-inset-bottom,0px));background:#b7791f;color:#fff;text-align:center;font-weight:700;font-size:.9rem;box-shadow:0 -2px 8px rgba(0,0,0,.4)';
      b.textContent = '📡 Sin conexión: los cambios se guardarán al recuperarla. No cierres la app hasta entonces.';
      document.body.appendChild(b);
    }
    return b;
  }
  function iniciar() {
    try {
      firebase.database().ref('.info/connected').on('value', s => {
        clearTimeout(temporizador);
        if (s.val() === true) barra().style.display = 'none';
        else temporizador = setTimeout(() => { barra().style.display = 'block'; }, 4000);
      });
    } catch (e) { console.warn('Aviso de conexión:', e); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();

/* ===== CAMBIOS DE TURNO: peticiones entre compañeros, aprobadas por administración (añadir al final de app.js) ===== */
(function () {
  const CSS = `
#cambiosTurnoScreen .ct-sec{margin:16px 0 8px;font-weight:700;font-size:1rem}
#cambiosTurnoScreen .ct-nota{font-size:.92rem;color:var(--text-secondary);margin:8px 0;background:var(--bg-card);border-left:4px solid var(--blue-dim);padding:10px 12px;border-radius:var(--radius-md)}
#cambiosTurnoScreen .ct-form{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin:0 0 14px}
#cambiosTurnoScreen .ct-form label{display:flex;flex-direction:column;font-size:.85rem;color:var(--text-secondary);gap:4px;flex:1 1 140px;min-width:0}
#cambiosTurnoScreen .ct-form input,#cambiosTurnoScreen .ct-form select{min-height:42px;width:100%;box-sizing:border-box}
#cambiosTurnoScreen .ct-item{padding:12px;margin:0 0 10px;background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius-md);line-height:1.4}
#cambiosTurnoScreen .ct-item small{display:block;color:var(--text-muted);font-size:.82rem}
#cambiosTurnoScreen .ct-acc{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
#cambiosTurnoScreen .ct-tag{font-size:.7rem;font-weight:700;color:#fff;padding:2px 8px;border-radius:8px;margin-left:6px;white-space:nowrap}
#cambiosTurnoScreen .ct-prev{font-size:.85rem;color:var(--text-secondary);margin-top:6px}
#cambiosTurnoScreen .ct-msg{min-height:20px;font-size:.88rem;margin:0 0 8px}
#cambiosTurnoScreen .ct-vacio{font-size:.9rem;color:var(--text-muted);margin:6px 0}`;
  const ETQ = {
    pendiente_companero: ['ESPERA A TU COMPAÑERO', '#b7791f'], pendiente_admin: ['PENDIENTE DE ADMINISTRACIÓN', '#b7791f'],
    aprobado: ['APROBADO', '#2e7d32'], rechazado_companero: ['RECHAZADO POR EL COMPAÑERO', '#c0392b'],
    rechazado: ['NO APROBADO', '#c0392b'], cancelado: ['CANCELADO', '#666']
  };
  const CAMBIABLES = ['M', 'T'];
  const ct = { items: {}, ref: null, cfg: null };
  const admin = () => localStorage.getItem('usuarioRol') === 'admin';
  const miUid = () => (auth.currentUser && auth.currentUser.uid) || localStorage.getItem('usuarioUid') || '';
  const miNombre = () => localStorage.getItem('usuarioNombre') || 'Usuario';
  const esc = s => _cqEsc(String(s == null ? '' : s));
  const el = id => document.getElementById(id);
  const fmt = iso => String(iso || '').slice(0, 10).split('-').reverse().join('/');
  function msg(t, ok) {
    const m = el('ctMsg'); if (!m) return;
    m.textContent = t; m.style.color = ok ? 'var(--green)' : 'var(--red)';
    clearTimeout(msg._t); msg._t = setTimeout(() => { m.textContent = ''; }, 6000);
  }

  /* ── Lectura de datos del cuadrante (siempre frescos, sin tocar la caché del cuadrante) ── */
  async function cfgFresca() { const c = await _cqRef('config').once('value'); return c.val() ? _cqNormalizarConfig(c.val()) : null; }
  async function docFresco(y) { const s = await _cqRef('anios/' + y).once('value'); const d = s.val(); return d ? _cqNormalizarDoc(d) : null; }
  function resolutor() {
    let cfg; const docs = {};
    return async function (iso) {
      if (cfg === undefined) cfg = await cfgFresca().catch(() => null);
      for (let k = 0; k < 8; k++) {
        const f = cqIso(new Date(cqDate(iso).getTime() + k * CQ_MS)), y = parseInt(f.slice(0, 4), 10);
        if (!(y in docs)) docs[y] = await docFresco(y).catch(() => null);
        const doc = docs[y]; if (!doc) continue;
        const o = (doc.operarios || []).find(op => _cqCodigo(doc, op.id, f) === 'T');
        if (o) return { id: o.id, nombre: o.nombre, uid: _cqUidDe(cfg || {}, o.id) || o.uid || '', fecha: f };
      }
      return null;
    };
  }
  window._quienDeTardeDia = iso => resolutor()(iso);

  /* ── Los trabajos marcados «De tarde» siguen a quien está de tarde ese día ── */
  let ultimo = 0;
  async function relevoDia(forzar) {
    try {
      if (typeof auth === 'undefined' || !auth.currentUser || INST() === 'default') return;
      if (!forzar && Date.now() - ultimo < 600000) return;
      ultimo = Date.now();
      const hoy = _cqFechaLocal(), quien = resolutor(), base = `instalaciones/${INST()}`; let n = 0;
      for (const k of ['workOrdersTareas', 'workOrdersAverias', 'mantenimientosPeriodicos']) {
        const arr = db[k] || [];
        for (let i = 0; i < arr.length; i++) {
          const r = arr[i]; if (!r || r.asignadoATurno !== 'T') continue;
          let f;
          if (k === 'mantenimientosPeriodicos') { try { f = calcularProximaFecha(r).toISOString().slice(0, 10); } catch (e) { continue; } }
          else f = String(r.fechaProgramada || r.fecha || '').slice(0, 10);
          const q = await quien(f && f > hoy ? f : hoy); if (!q || !q.uid) continue;
          const uids = _getAsignadosUids(r); if (uids.length === 1 && uids[0] === q.uid) continue;
          const sid = await realDb.ref(`${base}/${k}/${i}/id`).once('value'); if (String(sid.val()) !== String(r.id)) continue;
          await realDb.ref(`${base}/${k}/${i}`).update({ asignadoAUids: [q.uid], asignadoANombres: [q.nombre], asignadoAExterno: '' });
          r.asignadoAUids = [q.uid]; r.asignadoANombres = [q.nombre]; r.asignadoAExterno = ''; n++;
        }
      }
      if (n) { await saveToLocalStorage(); if (typeof updateNotificationIcons === 'function') updateNotificationIcons(); }
    } catch (e) { console.warn('Relevo por turno:', e); }
  }
  window._relevoDia = relevoDia;

  /* ── Vista previa y aplicación de un intercambio (solo administración) ── */
  function diasDe(desde, hasta) { const o = []; for (let t = cqDate(desde).getTime(); t <= cqDate(hasta).getTime(); t += CQ_MS) o.push(cqIso(new Date(t))); return o; }
  async function vistaPrevia(opA, opB, desde, hasta) {
    const y = parseInt(desde.slice(0, 4), 10);
    if (hasta.slice(0, 4) !== String(y)) throw new Error('El cambio debe estar dentro del mismo año.');
    if (hasta < desde) throw new Error('La fecha «hasta» no puede ser anterior a «desde».');
    const doc = await docFresco(y); if (!doc) throw new Error(`No hay cuadrante guardado para ${y}.`);
    const cambios = [], omitidos = [];
    diasDe(desde, hasta).forEach(f => {
      const a = _cqCodigo(doc, opA, f), b = _cqCodigo(doc, opB, f);
      if (a === b) { omitidos.push({ fecha: f, razon: 'mismo turno' }); return; }
      if (!CAMBIABLES.includes(a) || !CAMBIABLES.includes(b)) { omitidos.push({ fecha: f, razon: `no es mañana/tarde (${a || '–'} / ${b || '–'})` }); return; }
      cambios.push({ fecha: f, a, b });
    });
    return { y, doc, cambios, omitidos };
  }
  async function aplicar(opA, opB, desde, hasta, motivo) {
    const p = await vistaPrevia(opA, opB, desde, hasta);
    if (!p.cambios.length) throw new Error('No hay ningún día en el que se pueda intercambiar mañana por tarde.');
    const upd = {}, ts = Date.now(), autor = _sesionAutor() || {}, cuando = new Date().toISOString(), idxDe = f => Math.round((cqDate(f).getTime() - Date.UTC(p.y, 0, 1)) / CQ_MS);
    p.cambios.forEach((c, k) => {
      const idx = idxDe(c.fecha), aj = (op, antes, despues) => ({ operario: op, fecha: c.fecha, antes, despues, motivo: motivo || 'Cambio de turno', por: autor.nombre || '', cuando });
      upd[`${CQ_BASE}/anios/${p.y}/dias/${opA}/${idx}`] = c.b;
      upd[`${CQ_BASE}/anios/${p.y}/dias/${opB}/${idx}`] = c.a;
      upd[`${CQ_BASE}/anios/${p.y}/ajustes/a${ts}_${k}a`] = aj(opA, c.a, c.b);
      upd[`${CQ_BASE}/anios/${p.y}/ajustes/a${ts}_${k}b`] = aj(opB, c.b, c.a);
    });
    await realDb.ref().update(upd);
    const local = typeof _cq !== 'undefined' && _cq.docs && _cq.docs[p.y];
    if (local) p.cambios.forEach(c => { const idx = idxDe(c.fecha); if (local.dias[opA]) local.dias[opA][idx] = c.b; if (local.dias[opB]) local.dias[opB][idx] = c.a; });
    relevoDia(true);
    return p;
  }
  const resumen = p => p.cambios.length + ' día' + (p.cambios.length === 1 ? '' : 's') + ' a intercambiar' + (p.omitidos.length ? ` · ${p.omitidos.length} sin cambio (${p.omitidos.slice(0, 4).map(o => fmt(o.fecha) + ': ' + o.razon).join('; ')}${p.omitidos.length > 4 ? '…' : ''})` : '');
  function avisar(uids, texto) {
    if (!admin()) return;
    const dest = [...new Set(uids.filter(Boolean))]; if (!dest.length) return;
    realDb.ref('notificaciones').push({ mensaje: texto, fecha: new Date().toISOString(), autor: miNombre(), destinatarios: dest }).catch(() => {});
  }
  const rango = r => `${fmt(r.desde)}${r.hasta !== r.desde ? ' – ' + fmt(r.hasta) : ''}`;

  /* ── Pantalla ── */
  function opciones(excluirUid) {
    const ops = ((ct.cfg && ct.cfg.operarios) || []).filter(o => o.uid && o.uid !== excluirUid);
    return ops.map(o => `<option value="${esc(o.id)}" data-uid="${esc(o.uid)}">${esc(o.nombre)}</option>`).join('');
  }
  function miOperario() { return ((ct.cfg && ct.cfg.operarios) || []).find(o => o.uid && o.uid === miUid()) || null; }

  function render() {
    const host = el('ctContenido'); if (!host) return;
    const yo = miUid(), adm = admin(), mio = miOperario();
    const lista = Object.entries(ct.items).map(([id, v]) => ({ id, ...v })).sort((a, b) => (b.creado || '').localeCompare(a.creado || ''));
    const fila = (r, acciones, extra) => `<div class="ct-item"><b>${esc(r.solicitanteNombre)} ⇄ ${esc(r.companeroNombre)}</b>
      <span class="ct-tag" style="background:${(ETQ[r.estado] || ['', '#666'])[1]}">${(ETQ[r.estado] || [r.estado])[0]}</span>
      <small>${rango(r)}${r.motivo ? ' · ' + esc(r.motivo) : ''}</small>${r.motivoRechazo ? `<small>Motivo: ${esc(r.motivoRechazo)}</small>` : ''}${r.directo ? '<small>Cambio directo de administración</small>' : ''}
      ${extra || ''}${acciones ? `<div class="ct-acc">${acciones}</div>` : ''}</div>`;
    const btn = (act, txt, id) => `<button type="button" class="button" data-act="${act}" data-id="${id}">${txt}</button>`;
    const sec = (t, arr, vacio, fn) => `<div class="ct-sec">${t} (${arr.length})</div>${arr.length ? arr.map(fn).join('') : `<p class="ct-vacio">${vacio}</p>`}`;
    let h = '';
    if (!adm) {
      h += mio ? `<div class="ct-sec">Pedir un cambio</div><p class="ct-nota">Eliges con quién cambias y las fechas. Tu compañero debe aceptarlo y después lo aprueba administración. Solo se intercambian días de mañana y tarde.</p>
        <div class="ct-form"><label>Cambio con<select id="ctComp">${opciones(yo)}</select></label><label>Desde<input type="date" id="ctDesde"></label><label>Hasta<input type="date" id="ctHasta"></label>
        <label>Motivo (opcional)<input type="text" id="ctMotivo" maxlength="100"></label><button type="button" class="button" data-act="enviar">Enviar petición</button></div>`
        : '<p class="ct-nota">Tu usuario todavía no está vinculado a un operario del cuadrante. Pide a administración que lo vincule (Cuadrante → Configuración).</p>';
      const entrantes = lista.filter(r => r.estado === 'pendiente_companero' && r.companeroUid === yo);
      h += sec('Peticiones que te piden aceptar', entrantes, 'Nadie te ha pedido ningún cambio.', r => fila(r, btn('aceptar', '✅ Aceptar', r.id) + btn('rechazar-comp', '❌ Rechazar', r.id)));
      const mias = lista.filter(r => r.solicitanteUid === yo).slice(0, 12);
      h += sec('Mis peticiones', mias, 'Todavía no has pedido ningún cambio.', r => fila(r, ['pendiente_companero', 'pendiente_admin'].includes(r.estado) ? btn('cancelar', 'Cancelar petición', r.id) : ''));
    } else {
      h += `<div class="ct-sec">Cambio directo (administración)</div><p class="ct-nota">Para cambios ya acordados. Se aplican al instante: se intercambian los días de mañana y tarde entre los dos operarios.</p>
        <div class="ct-form"><label>Operario A<select id="ctA">${((ct.cfg && ct.cfg.operarios) || []).map(o => `<option value="${esc(o.id)}">${esc(o.nombre)}</option>`).join('')}</select></label>
        <label>Operario B<select id="ctB">${((ct.cfg && ct.cfg.operarios) || []).map(o => `<option value="${esc(o.id)}">${esc(o.nombre)}</option>`).join('')}</select></label>
        <label>Desde<input type="date" id="ctDesde"></label><label>Hasta<input type="date" id="ctHasta"></label><label>Motivo (opcional)<input type="text" id="ctMotivo" maxlength="100"></label>
        <button type="button" class="button" data-act="directo">Aplicar cambio</button></div>`;
      const porAprobar = lista.filter(r => r.estado === 'pendiente_admin');
      h += sec('🔔 Por aprobar', porAprobar, 'No hay cambios pendientes ✅', r => fila(r, btn('aprobar', '✅ Aprobar y aplicar', r.id) + btn('rechazar', '❌ No aprobar', r.id), `<div class="ct-prev" data-prev="${r.id}">Calculando vista previa…</div>`));
      const resto = lista.filter(r => !['pendiente_admin'].includes(r.estado)).slice(0, 15);
      h += sec('Historial reciente', resto, 'Sin movimientos todavía.', r => fila(r, ['aprobado', 'rechazado', 'rechazado_companero', 'cancelado'].includes(r.estado) ? btn('borrar', '🗑 Quitar', r.id) : ''));
    }
    host.innerHTML = h;
    if (adm) lista.filter(r => r.estado === 'pendiente_admin').forEach(async r => {
      const d = host.querySelector(`[data-prev="${r.id}"]`); if (!d) return;
      try { d.textContent = 'Vista previa: ' + resumen(await vistaPrevia(r.solicitanteOp, r.companeroOp, r.desde, r.hasta)); } catch (e) { d.textContent = 'Vista previa no disponible: ' + e.message; }
    });
    actualizarContador();
  }

  async function click(ev) {
    const t = ev.target.closest('[data-act]'); if (!t) return;
    const act = t.dataset.act, id = t.dataset.id, r = ct.items[id], now = new Date().toISOString(), ref = id ? realDb.ref('cambiosTurno/' + id) : null;
    try {
      if (act === 'enviar') {
        const mio = miOperario(), sel = el('ctComp'), opc = sel && sel.selectedOptions[0];
        const desde = el('ctDesde').value, hasta = el('ctHasta').value || desde;
        if (!mio) return msg('Tu usuario no está vinculado a un operario del cuadrante.', false);
        if (!opc) return msg('Elige con quién quieres cambiar.', false);
        if (!desde) return msg('Indica la fecha del cambio.', false);
        if (hasta < desde) return msg('La fecha «hasta» no puede ser anterior a «desde».', false);
        if (desde.slice(0, 4) !== hasta.slice(0, 4)) return msg('El cambio debe estar dentro del mismo año.', false);
        if (desde < _cqFechaLocal()) return msg('Las fechas deben ser de hoy en adelante. Para días pasados, habla con administración.', false);
        await realDb.ref('cambiosTurno').push({ solicitanteUid: miUid(), solicitanteOp: mio.id, solicitanteNombre: mio.nombre, companeroUid: opc.dataset.uid, companeroOp: opc.value, companeroNombre: opc.textContent,
          desde, hasta, motivo: el('ctMotivo').value.trim(), estado: 'pendiente_companero', creado: now });
        el('ctDesde').value = ''; el('ctHasta').value = ''; el('ctMotivo').value = '';
        msg('Petición enviada. Cuando tu compañero la acepte, pasará a administración.', true);
      } else if (act === 'aceptar') { await ref.update({ estado: 'pendiente_admin', aceptadoEn: now }); msg('Has aceptado el cambio. Ahora lo revisa administración.', true); }
      else if (act === 'rechazar-comp') { if (confirm('¿Rechazar este cambio de turno?')) { await ref.update({ estado: 'rechazado_companero', resueltoEn: now }); msg('Has rechazado el cambio.', true); } }
      else if (act === 'cancelar') { if (confirm('¿Cancelar tu petición?')) { await ref.update({ estado: 'cancelado', resueltoEn: now }); msg('Petición cancelada.', true); } }
      else if (act === 'aprobar') {
        if (!admin() || !r) return;
        const p = await vistaPrevia(r.solicitanteOp, r.companeroOp, r.desde, r.hasta);
        if (!confirm(`¿Aprobar y aplicar el cambio de turno?\n\n${r.solicitanteNombre} ⇄ ${r.companeroNombre} (${rango(r)})\n${resumen(p)}`)) return;
        const ap = await aplicar(r.solicitanteOp, r.companeroOp, r.desde, r.hasta, r.motivo || 'Cambio de turno entre compañeros');
        await ref.update({ estado: 'aprobado', resueltoPor: miNombre(), resueltoEn: now, diasAplicados: ap.cambios.length });
        avisar([r.solicitanteUid, r.companeroUid], `🔄 Cambio de turno aprobado: ${r.solicitanteNombre} ⇄ ${r.companeroNombre} (${rango(r)}). El cuadrante ya está actualizado.`);
        msg(`Cambio aplicado en ${ap.cambios.length} día(s). Los trabajos de tarde se han reasignado.`, true);
      } else if (act === 'rechazar') {
        if (!admin() || !r) return;
        const motivo = prompt('Motivo (opcional, lo verán los dos):', ''); if (motivo === null) return;
        await ref.update({ estado: 'rechazado', motivoRechazo: motivo.trim(), resueltoPor: miNombre(), resueltoEn: now });
        avisar([r.solicitanteUid, r.companeroUid], `🔄 Cambio de turno no aprobado: ${r.solicitanteNombre} ⇄ ${r.companeroNombre} (${rango(r)})${motivo.trim() ? '. Motivo: ' + motivo.trim() : '.'}`);
        msg('Petición rechazada.', true);
      } else if (act === 'borrar') { if (admin() && confirm('¿Quitar este movimiento del historial?')) await ref.remove(); }
      else if (act === 'directo') {
        if (!admin()) return;
        const a = el('ctA').value, b = el('ctB').value, desde = el('ctDesde').value, hasta = el('ctHasta').value || desde;
        if (!desde) return msg('Indica la fecha del cambio.', false);
        if (a === b) return msg('Elige dos operarios distintos.', false);
        const ops = (ct.cfg && ct.cfg.operarios) || [], oa = ops.find(o => o.id === a), ob = ops.find(o => o.id === b);
        const p = await vistaPrevia(a, b, desde, hasta);
        if (!confirm(`¿Aplicar este cambio ahora?\n\n${oa.nombre} ⇄ ${ob.nombre} (${fmt(desde)}${hasta !== desde ? ' – ' + fmt(hasta) : ''})\n${resumen(p)}`)) return;
        const ap = await aplicar(a, b, desde, hasta, el('ctMotivo').value.trim() || 'Cambio de turno');
        await realDb.ref('cambiosTurno').push({ solicitanteUid: oa.uid || '', solicitanteOp: a, solicitanteNombre: oa.nombre, companeroUid: ob.uid || '', companeroOp: b, companeroNombre: ob.nombre,
          desde, hasta, motivo: el('ctMotivo').value.trim(), estado: 'aprobado', directo: true, creado: now, resueltoPor: miNombre(), resueltoEn: now, diasAplicados: ap.cambios.length });
        avisar([oa.uid, ob.uid], `🔄 Cambio de turno: ${oa.nombre} ⇄ ${ob.nombre} (${fmt(desde)}${hasta !== desde ? ' – ' + fmt(hasta) : ''}). El cuadrante ya está actualizado.`);
        msg(`Cambio aplicado en ${ap.cambios.length} día(s).`, true);
      }
    } catch (e) { msg('Error: ' + ((e && e.message) || e), false); }
  }

  function escuchar() {
    if (ct.ref) return;
    ct.ref = realDb.ref('cambiosTurno');
    ct.ref.on('value', s => { ct.items = s.val() || {}; if (el('ctContenido') && el('cambiosTurnoScreen') && el('cambiosTurnoScreen').style.display !== 'none') render(); else actualizarContador(); },
      e => { console.warn('Cambios de turno:', e.message); });
  }
  function actualizarContador() {
    const b = el('menuCambiosTurnoBtn'); if (!b) return;
    const yo = miUid(), n = Object.values(ct.items).filter(r => admin() ? r.estado === 'pendiente_admin' : (r.estado === 'pendiente_companero' && r.companeroUid === yo)).length;
    b.textContent = '🔄 Cambios de turno' + (n ? ` (${n})` : '');
  }
  async function abrir() {
    mount(); showScreen('cambiosTurnoScreen');
    try { ct.cfg = await cfgFresca(); } catch (e) { ct.cfg = null; msg('No se pudo leer la configuración del cuadrante.', false); }
    escuchar(); render();
  }

  function mount() {
    if (!el('ctStyles')) { const st = document.createElement('style'); st.id = 'ctStyles'; st.textContent = CSS; document.head.appendChild(st); }
    if (!el('cambiosTurnoScreen')) {
      const scr = document.createElement('div'); scr.className = 'screen'; scr.id = 'cambiosTurnoScreen';
      scr.innerHTML = `<h1 class="title">🔄 Cambios de turno</h1><div id="ctMsg" class="ct-msg"></div><div id="ctContenido"></div>
        <button type="button" class="button back-button" onclick="showScreen('menuScreen')">← Volver al menú</button>`;
      scr.addEventListener('click', click);
      const ref = el('menuScreen'); (ref && ref.parentNode ? ref.parentNode : document.body).appendChild(scr);
    }
    if (!el('menuCambiosTurnoBtn')) {
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'button back-button'; btn.id = 'menuCambiosTurnoBtn'; btn.textContent = '🔄 Cambios de turno';
      btn.addEventListener('click', abrir);
      const ref = el('menuCompraBtn') || el('menuCuadranteBtn') || el('menuCentroOperativoBtn'), menu = el('menuScreen');
      if (ref) ref.insertAdjacentElement('beforebegin', btn); else if (menu) menu.appendChild(btn);
    }
  }
  const arrancar = () => { try { mount(); if (typeof auth !== 'undefined') auth.onAuthStateChanged(u => { if (u) setTimeout(escuchar, 3000); }); } catch (e) { console.warn('Cambios de turno:', e); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arrancar); else arrancar();
})();

/* ===== EXPORTACIÓN MENSUAL DEL CUADRANTE (añadir al final de app.js) ===== */
(function () {
  const COL = { M: 'DCE8FD', MT: 'EAE3D2', T: 'FCE2B6', FS: 'E5CCFD', FD: 'E5CCFD', FT: 'F9B8B8', FL: 'C8F0D7' };
  const DS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
  const fmt = iso => iso.split('-').reverse().join('/');
  const corto = iso => iso.split('-').reverse().slice(0, 2).join('/');
  const wdDe = iso => (cqDate(iso).getUTCDay() + 6) % 7;

  async function exportarMes() {
    try {
      if (!_cqEsAdmin()) return;
      const doc = await _cqCargarAnio(_cq.anio); if (!doc) return _cqMsg('No hay ningún año seleccionado.', false);
      const sel = document.getElementById('cqMes'), mes = sel ? parseInt(sel.value, 10) : _cq.mes;
      await _cqCargarExcelJS();
      const y = doc.year, nd = new Date(Date.UTC(y, mes + 1, 0)).getUTCDate(), nombreMes = CQ_MESES[mes], p = doc.horas || {};
      const dias = []; for (let d = 1; d <= nd; d++) dias.push(cqIso(new Date(Date.UTC(y, mes, d))));
      const ops = doc.operarios || [];
      const cod = (o, f) => _cqCodigo(doc, o.id, f);
      const festNombre = {}; (doc.festivos || []).forEach(f => { festNombre[f.fecha] = f.nombre || 'Festivo'; });
      const wb = new ExcelJS.Workbook();
      const rgb = h => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + h } });
      const bd = { style: 'thin', color: { argb: 'FFBFBFBF' } }, bordes = { top: bd, left: bd, bottom: bd, right: bd };
      const centro = { horizontal: 'center', vertical: 'middle' };
      const titulo = (hoja, txt, cols) => { const r = hoja.addRow([txt]); hoja.mergeCells(r.number, 1, r.number, cols); r.height = 24; r.getCell(1).font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } }; r.getCell(1).fill = rgb('1F3A5F'); r.getCell(1).alignment = { vertical: 'middle' }; hoja.addRow([]); };
      const cabecera = (hoja, vals) => { const r = hoja.addRow(vals); r.height = 26; r.eachCell(c => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = rgb('1F3A5F'); c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = bordes; }); return r; };

      /* Hoja 1: quién y cuándo (día a día) */
      const h1 = wb.addWorksheet('Quién y cuándo', { views: [{ state: 'frozen', ySplit: 3 }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
      h1.columns = [{ width: 13 }, { width: 13 }, { width: 34 }, { width: 28 }, { width: 38 }, { width: 28 }];
      titulo(h1, `Cuadrante de ${nombreMes} ${y} — quién ha estado de mañana y de tarde`, 6);
      cabecera(h1, ['Fecha', 'Día', 'Mañana', 'Tarde', 'Fin de semana / festivos', 'Festivo']);
      dias.forEach(f => {
        const wd = wdDe(f), man = ops.filter(o => cod(o, f) === 'M').map(o => o.nombre), tar = ops.filter(o => cod(o, f) === 'T').map(o => o.nombre);
        const otros = ops.map(o => [o, cod(o, f)]).filter(([, c]) => c && !['M', 'T', 'MT', 'L'].includes(c)).map(([o, c]) => `${o.nombre} (${CQ_CODIGOS[c] || c})`);
        const r = h1.addRow([fmt(f), DS[wd], man.join(', ') || '–', tar.join(', ') || '–', otros.join(', '), festNombre[f] || '']);
        r.eachCell(c => { c.border = bordes; c.alignment = { vertical: 'middle', wrapText: true }; if (wd >= 5) c.fill = rgb('EFEFF2'); });
        if (festNombre[f]) r.eachCell(c => { c.fill = rgb('FDE2E2'); });
        if (tar.length) r.getCell(4).fill = rgb(COL.T); if (man.length && wd < 5) r.getCell(3).fill = rgb(COL.M);
      });

      /* Hoja 2: tardes por semana (se ven los cambios de turno) */
      const h2 = wb.addWorksheet('Tardes por semana');
      h2.columns = [{ width: 26 }, { width: 70 }];
      titulo(h2, `Quién ha estado de tarde en ${nombreMes} ${y}`, 2);
      cabecera(h2, ['Semana', 'De tarde (lunes a viernes)']);
      const semanas = new Map();
      dias.filter(f => wdDe(f) < 5).forEach(f => {
        const lunes = cqIso(new Date(cqDate(f).getTime() - wdDe(f) * CQ_MS)), t = ops.find(o => cod(o, f) === 'T');
        if (!semanas.has(lunes)) semanas.set(lunes, []);
        const seg = semanas.get(lunes), nom = t ? t.nombre : 'sin turno de tarde', ult = seg[seg.length - 1];
        if (ult && ult.nom === nom) ult.hasta = f; else seg.push({ nom, desde: f, hasta: f });
      });
      semanas.forEach((seg, lunes) => {
        const ini = seg[0].desde, fin = seg[seg.length - 1].hasta;
        const r = h2.addRow([`${corto(ini)} – ${corto(fin)}`, seg.map(s => `${s.nom}${seg.length > 1 ? ` (${corto(s.desde)}${s.hasta !== s.desde ? ' – ' + corto(s.hasta) : ''})` : ''}`).join('   ·   ')]);
        r.eachCell(c => { c.border = bordes; c.alignment = { vertical: 'middle', wrapText: true }; });
        r.getCell(1).font = { bold: true }; if (seg.length > 1) r.getCell(2).fill = rgb('FFF4D6');
      });
      h2.addRow([]); h2.addRow(['Las semanas en amarillo tienen cambio de turno a mitad de semana.']).getCell(1).font = { italic: true, size: 9 };

      /* Hoja 3: resumen por operario */
      const h3 = wb.addWorksheet('Resumen del mes');
      h3.columns = [{ width: 26 }, ...Array(8).fill({ width: 13 })];
      titulo(h3, `Resumen de ${nombreMes} ${y} por operario`, 9);
      cabecera(h3, ['Operario', 'Mañanas', 'Tardes', 'Sábados', 'Domingos', 'Fest. trabajados', 'Fest. locales', 'Libres', 'Horas estimadas']);
      ops.forEach((o, i) => {
        const cnt = {}; dias.forEach(f => { const c = cod(o, f); cnt[c] = (cnt[c] || 0) + 1; });
        const horas = (cnt.M || 0) * (p.horasDia || 0) + (cnt.T || 0) * (p.horasDia || 0) + (cnt.FS || 0) * (p.horasSabado || 0) + (cnt.FD || 0) * (p.horasDomingo || 0) + (cnt.FT || 0) * (p.horasFT || 0) + (cnt.FL || 0) * (p.horasFL || 0);
        const r = h3.addRow([o.nombre, cnt.M || 0, cnt.T || 0, cnt.FS || 0, cnt.FD || 0, cnt.FT || 0, cnt.FL || 0, cnt.L || 0, Math.round(horas * 100) / 100]);
        r.eachCell((c, n) => { c.border = bordes; c.alignment = n === 1 ? { vertical: 'middle' } : centro; if (i % 2) c.fill = rgb('F6F7FA'); });
        r.getCell(1).font = { bold: true }; r.getCell(9).numFmt = '0.00';
      });
      h3.addRow([]); h3.addRow(['Las horas son una estimación del mes (días × horas de cada tipo); no descuentan vacaciones.']).getCell(1).font = { italic: true, size: 9 };

      /* Hoja 4: cuadrícula del mes con colores */
      const h4 = wb.addWorksheet('Cuadrante', { views: [{ state: 'frozen', xSplit: 1 }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
      h4.getColumn(1).width = 26; for (let c = 2; c <= nd + 1; c++) h4.getColumn(c).width = 4.3;
      const t4 = h4.addRow([`${nombreMes.toUpperCase()} ${y}`]); h4.mergeCells(t4.number, 1, t4.number, nd + 1); t4.height = 22;
      t4.getCell(1).font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } }; t4.getCell(1).fill = rgb('1F3A5F'); t4.getCell(1).alignment = { vertical: 'middle' };
      const hN = h4.addRow(['Empleado']), hL = h4.addRow(['']);
      [hN.getCell(1), hL.getCell(1)].forEach(c => { c.fill = rgb('F2F4F8'); c.border = bordes; c.font = { bold: true }; });
      dias.forEach((f, k) => {
        const wd = wdDe(f), fest = !!festNombre[f], a = hN.getCell(k + 2), b = hL.getCell(k + 2); a.value = k + 1; b.value = CQ_DIASEM[wd];
        [a, b].forEach(c => { c.alignment = centro; c.border = bordes; c.fill = rgb(fest ? 'FDE2E2' : wd >= 5 ? 'E7E7EA' : 'F2F4F8'); c.font = { bold: c === a, size: c === a ? 10 : 8, color: { argb: fest ? 'FFC62828' : 'FF333333' } }; });
      });
      ops.forEach(o => {
        const row = h4.addRow([o.nombre]), n = row.getCell(1); n.font = { bold: true }; n.border = bordes; n.alignment = { vertical: 'middle', wrapText: true };
        dias.forEach((f, k) => {
          const c = cod(o, f), cell = row.getCell(k + 2), wd = wdDe(f); cell.value = c; cell.alignment = centro; cell.border = bordes;
          cell.font = { size: 9, bold: c === 'FT', color: { argb: c === 'L' ? 'FF8A8A8A' : 'FF222222' } };
          if (COL[c]) cell.fill = rgb(COL[c]); else if (wd >= 5) cell.fill = rgb('F3F3F5');
        });
      });
      h4.addRow([]); h4.addRow(['Leyenda']).getCell(1).font = { bold: true };
      Object.keys(CQ_CODIGOS).forEach(k => { const r = h4.addRow([CQ_CODIGOS[k], k]), c = r.getCell(2); c.alignment = centro; c.border = bordes; c.font = { bold: k === 'FT', size: 9 }; if (COL[k]) c.fill = rgb(COL[k]); });

      const buf = await wb.xlsx.writeBuffer();
      _descargarLocal(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `Cuadrante_${nombreMes}_${y}.xlsx`);
      _cqMsg(`Cuadrante de ${nombreMes} ${y} exportado.`, true);
    } catch (e) { _cqMsg(_cqErrorLegible(e), false); }
  }
  window.cuadranteExportarMes = exportarMes;
  document.addEventListener('click', ev => { const b = ev.target.closest && ev.target.closest('[data-act="exportar-mes"]'); if (b) exportarMes(); });
})();

/* ===== RECAMBIOS: arreglo de la edición, recambios compartidos entre equipos idénticos y aviso por mínimo (añadir al final de app.js) ===== */
(function () {
  const eqs = () => (window.equiposDb && window.equiposDb.equiposGuardados) || [];
  const esc = s => _h(s);
  const maestroDe = (eq, lista) => (eq && eq.recambiosDe) ? (lista || eqs()).find(e => e && e !== eq && e.equipo === eq.recambiosDe && !e.recambiosDe) || null : null;
  const dependientes = (eq, lista) => (lista || eqs()).filter(e => e && e !== eq && e.recambiosDe === eq.equipo);
  const num = v => (v === '' || v === null || v === undefined) ? NaN : Number(v);
  const bajo = r => { const c = num(r.cantidad); return !isNaN(c) && Number(r.minimo) > 0 && c <= Number(r.minimo); };

  /* Los equipos que comparten recambios apuntan a la MISMA lista en memoria: al gastar o reponer en uno, cambia para todos */
  function enlazar(lista) {
    const l = lista || eqs();
    l.forEach(eq => {
      if (!eq || !eq.recambiosDe) return;
      const m = maestroDe(eq, l);
      if (m) { if (!Array.isArray(m.recambios)) m.recambios = []; eq.recambios = m.recambios; }
    });
  }
  window._enlazarRecambios = enlazar;
  if (typeof window._aplicarStockFirebase === 'function') {
    const orig = window._aplicarStockFirebase;
    window._aplicarStockFirebase = function () { const r = orig.apply(this, arguments); try { enlazar(); } catch (e) { console.warn('Recambios compartidos:', e); } return r; };
  }

  /* Aviso de stock: solo el equipo principal, y cuando quedan «mínimo» unidades o menos */
  window.equipoTieneStockAgotado = function (equipo) {
    if (!equipo) return false;
    if (maestroDe(equipo)) return false;
    const c0 = num(equipo.cantidad); if (!isNaN(c0) && c0 === 0) return true;
    return Array.isArray(equipo.recambios) && equipo.recambios.some(r => r && bajo(r));
  };

  /* Listas de recambios (lectura y edición) */
  window.generarListaRecambios = function (recambios) {
    return (recambios || []).map(r => `<div class="spare-part-item"><span>${esc(r.nombre)}: ${esc(r.cantidad)} unidades${Number(r.minimo) > 0 ? ` · aviso al llegar a ${esc(r.minimo)}` : ''}${bajo(r) ? ' ⚠' : ''}</span></div>`).join('');
  };
  window.generarFormularioRecambios = function (recambios, idx) {
    const eq = eqs()[idx], m = maestroDe(eq);
    const nota = m ? `<p class="cmp-nota">Estos recambios son comunes con <b>${esc([m, ...dependientes(m)].filter(e => e !== eq).map(e => e.equipo).join(', '))}</b>: lo que cambies aquí se aplica a todos ellos.</p>` : '';
    return nota + (recambios || []).map((r, i) => `
    <div class="spare-part-item" style="display:flex;gap:6px;flex-wrap:wrap">
      <input type="text"   id="recambio-nombre-${idx}-${i}"   value="${esc(r.nombre)}" style="flex:2 1 140px">
      <input type="number" id="recambio-cantidad-${idx}-${i}" value="${esc(r.cantidad)}" min="0" title="Cantidad en stock" style="flex:1 1 70px">
      <input type="number" id="recambio-minimo-${idx}-${i}"   value="${Number(r.minimo) > 0 ? esc(r.minimo) : ''}" min="0" placeholder="Avisar ≤" title="Avisar cuando queden estas unidades o menos (vacío = solo al llegar a 0)" style="flex:1 1 80px">
    </div>`).join('');
  };

  /* Lee las filas del formulario (lo que se ve en pantalla manda) */
  function leerFilas(index) {
    const filas = [];
    for (let k = 0; document.getElementById(`recambio-nombre-${index}-${k}`); k++) {
      const nombre = document.getElementById(`recambio-nombre-${index}-${k}`).value.trim();
      const cEl = document.getElementById(`recambio-cantidad-${index}-${k}`), mEl = document.getElementById(`recambio-minimo-${index}-${k}`);
      const cantidad = parseInt(cEl ? cEl.value : '', 10), minimo = parseInt(mEl ? mEl.value : '', 10);
      if (!nombre || isNaN(cantidad) || cantidad < 0) return null;
      const r = { nombre, cantidad }; if (!isNaN(minimo) && minimo > 0) r.minimo = minimo;
      const prev = ((eqs()[index] || {}).recambios || [])[k]; if (prev && prev.ubicacion) r.ubicacion = prev.ubicacion;   // conserva la ubicación en almacén del recambio
      filas.push(r);
    }
    return filas;
  }

  /* ARREGLO: al añadir un recambio ya no se pierden las cantidades editadas y aún sin guardar */
  window.agregarNuevoRecambio = async function (idx) {
    const nombre = document.getElementById(`nuevo-recambio-nombre-${idx}`).value.trim();
    const cantidad = parseInt(document.getElementById(`nuevo-recambio-cantidad-${idx}`).value, 10);
    if (!nombre || isNaN(cantidad) || cantidad < 0) { alert('Por favor ingrese un nombre y una cantidad válida para el recambio'); return; }
    const equipo = eqs()[idx]; if (!equipo) return;
    // si el equipo está enlazado, su lista de recambios es la común: el recambio nuevo queda para todos los equipos enlazados
    if (!equipo.recambios) equipo.recambios = [{ nombre: equipo.recambio, cantidad: equipo.cantidad }];
    equipo.recambios.forEach((r, k) => {                                   // conservar lo que ya se ha tecleado
      const n = document.getElementById(`recambio-nombre-${idx}-${k}`), c = document.getElementById(`recambio-cantidad-${idx}-${k}`), m = document.getElementById(`recambio-minimo-${idx}-${k}`);
      if (n && n.value.trim()) r.nombre = n.value.trim();
      if (c && !isNaN(parseInt(c.value, 10)) && parseInt(c.value, 10) >= 0) r.cantidad = parseInt(c.value, 10);
      if (m) { const v = parseInt(m.value, 10); if (!isNaN(v) && v > 0) r.minimo = v; else delete r.minimo; }
    });
    equipo.recambios.push({ nombre, cantidad });
    document.getElementById(`recambios-list-${idx}`).innerHTML = window.generarFormularioRecambios(equipo.recambios, idx);
    document.getElementById(`nuevo-recambio-nombre-${idx}`).value = '';
    document.getElementById(`nuevo-recambio-cantidad-${idx}`).value = '';
  };

  /* ARREGLO + COMPARTIR: guarda lo que hay en pantalla y gestiona el enlace con otro equipo */
  window.guardarEdicionEquipo = async function (index) {
    const val = id => { const e = document.getElementById(id); return e ? e.value : ''; };
    const familia = val(`familia-${index}`), zona = val(`zona-${index}`), equipo = val(`equipo-${index}`), modelo = val(`modelo-${index}`);
    const notas = val(`notas-${index}`).trim().slice(0, 2000);
    if (!familia || !zona || !equipo || !modelo) { alert('Por favor complete todos los campos correctamente'); return; }
    const lista = [...eqs()], actual = lista[index]; if (!actual) { alert('No se encontró el equipo.'); return; }
    if (_histNorm(equipo) !== _histNorm(actual.equipo)) {      // cambio de nombre: sin duplicados y con aviso de lo que se actualiza
      if (lista.some(e => e && e !== actual && _histNorm(_histClave(e.equipo)) === _histNorm(_histClave(equipo)))) { alert('Ya existe otro equipo llamado «' + equipo.trim() + '». Elige un nombre distinto: si no, se mezclarían sus historiales y sus mantenimientos.'); return; }
      const _r = _resumenRenombrado(actual.equipo);
      if (!confirm('Vas a cambiar «' + actual.equipo + '» por «' + equipo.trim() + '».\n\nSe actualizarán con el nombre nuevo:\n• ' + _r.mant + ' mantenimiento(s) periódico(s)\n• ' + _r.partes + ' parte(s), avería(s) y tarea(s)\n• ' + _r.hist + ' actuación(es) del historial\n\n¿Continuar?')) return;
    }
    const sel = document.getElementById(`comparte-${index}`), destino = sel ? sel.value : (actual.recambiosDe && maestroDe(actual, lista) ? actual.recambiosDe : '');
    if (destino) {
      const m = lista.find(e => e && e !== actual && e.equipo === destino);
      if (!m) { alert('El equipo elegido ya no existe.'); return; }
      if (m.recambiosDe) { alert('Ese equipo comparte a su vez con otro. Elige el equipo principal.'); return; }
      if (dependientes(actual, lista).length) { alert('Otros equipos comparten los recambios de este. Cámbialos primero.'); return; }
      if ((actual.recambios || []).length && !maestroDe(actual, lista) && !confirm(`«${equipo}» dejará de tener recambios propios y usará los de «${destino}». ¿Continuar?`)) return;
    }
    let recambios;
    if (destino && maestroDe(actual, lista) && maestroDe(actual, lista).equipo === destino) {
      // sigue enlazado: lo que hay en pantalla se aplica a la lista común, y por tanto a todos los equipos enlazados
      if (document.getElementById(`recambio-nombre-${index}-0`)) {
        const filas = leerFilas(index);
        if (!filas) { alert('Por favor complete todos los campos de recambios correctamente'); return; }
        maestroDe(actual, lista).recambios = filas;
      }
      recambios = [];
    } else if (destino) recambios = [];                                                                          // usará los del otro equipo
    else if (maestroDe(actual, lista)) recambios = JSON.parse(JSON.stringify(maestroDe(actual, lista).recambios || []));  // deja de compartir: copia propia
    else if (document.getElementById(`recambio-nombre-${index}-0`)) {
      recambios = leerFilas(index);
      if (!recambios) { alert('Por favor complete todos los campos de recambios correctamente'); return; }
    } else recambios = JSON.parse(JSON.stringify(actual.recambios || []));
    try {
      if (equipo !== actual.equipo) dependientes(actual, lista).forEach(e => { e.recambiosDe = equipo; });  // si se renombra el principal, los demás lo siguen
      const nuevo = { familia, zona, equipo, modelo, recambios }; if (destino) nuevo.recambiosDe = destino; if (notas) nuevo.notas = notas;
      { const _ant = (Array.isArray(actual.nombresAnteriores) ? actual.nombresAnteriores : []).slice(); if (_histNorm(equipo) !== _histNorm(actual.equipo)) _ant.push(actual.equipo); const _fin = _ant.filter(n => _histNorm(n) !== _histNorm(equipo)).slice(-10); if (_fin.length) nuevo.nombresAnteriores = _fin; }
      lista[index] = nuevo;
      window.equiposDb.equiposGuardados = lista; enlazar(lista);
      _equiposNav = { paso: 'equipo', familia, zona };
      await realDb.ref(`instalaciones/${INST()}/stock`).set(lista);
      const _rn = await _renombrarEquipoEnCascada(actual.equipo, equipo);
      if (_rn.errores.length) alert('El equipo se ha renombrado, pero no se pudo actualizar: ' + _rn.errores.join(', ') + '.\nPueden quedar elementos con el nombre anterior («' + actual.equipo + '»). Los mantenimientos aparecerán en el diagnóstico de equipos huérfanos.');
      guardarEquiposDb(); actualizarListaEquipos(); updateStockIcon();
      alert('Cambios guardados con éxito');
    } catch (error) { console.error('Error al guardar cambios:', error); alert('Error al guardar los cambios: ' + error.message); }
  };

  /* Selector «comparte recambios con…» dentro del formulario de edición de cada equipo */
  function inyectar() {
    try {
      if (!document.getElementById('cmpCss')) { const st = document.createElement('style'); st.id = 'cmpCss'; st.textContent = '.cmp-nota{font-size:.88rem;color:var(--text-secondary);margin:6px 0}.cmp-enlace{font-size:.9rem;margin:6px 0;color:var(--text-secondary)}'; document.head.appendChild(st); }
      const lista = eqs();
      document.querySelectorAll('.equipo-record').forEach(rec => {
        const idx = parseInt(rec.dataset.equipoIndex, 10), eq = lista[idx], form = rec.querySelector(`#edit-equipo-${idx}`);
        if (!eq || !form || rec.querySelector('.cmp-bloque')) return;
        const dep = dependientes(eq, lista), m = maestroDe(eq, lista);
        const cand = lista.map((e, i) => ({ e, i })).filter(({ e, i }) => e && i !== idx && !e.recambiosDe && e.equipo && e.equipo !== eq.equipo)
          .sort((a, b) => ((b.e.modelo === eq.modelo) - (a.e.modelo === eq.modelo)) || String(a.e.equipo).localeCompare(String(b.e.equipo)));
        const bloque = document.createElement('div'); bloque.className = 'form-group cmp-bloque';
        bloque.innerHTML = dep.length
          ? `<label>Recambios compartidos</label><p class="cmp-nota">Estos recambios también los usan: <b>${dep.map(d => esc(d.equipo)).join(', ')}</b>. Es una sola lista: los cambios hechos en cualquiera de ellos se aplican a todos.</p>`
          : `<label>¿Comparte los recambios con otro equipo idéntico?</label><select id="comparte-${idx}"><option value="">No, tiene recambios propios</option>${cand.map(({ e }) => `<option value="${esc(e.equipo)}"${m && m.equipo === e.equipo ? ' selected' : ''}>${esc(e.equipo)}${e.modelo === eq.modelo ? ' · mismo modelo' : ''}</option>`).join('')}</select><p class="cmp-nota">Si comparte, no hay que repetir los recambios: se usa el stock del otro equipo y el aviso sale una sola vez.</p>`;
        const grp = form.querySelector(`#recambios-list-${idx}`); const ancla = grp && grp.closest('.form-group');
        (ancla || form).insertAdjacentElement('beforebegin', bloque);
        // los equipos enlazados también pueden añadir recambios: se aplican a la lista común
        const info = dep.length ? `🔗 Recambios compartidos con: ${dep.map(d => esc(d.equipo)).join(', ')}` : (m ? `🔗 Recambios compartidos con <b>${esc(m.equipo)}</b>` : '');
        const lst = rec.querySelector('.spare-parts-list');
        if (info && lst && !rec.querySelector('.cmp-enlace')) lst.insertAdjacentHTML('beforebegin', `<p class="cmp-enlace">${info}</p>`);
      });
    } catch (e) { console.warn('Recambios compartidos (pantalla):', e); }
  }
  if (typeof window.actualizarListaEquipos === 'function') {
    const origLista = window.actualizarListaEquipos;
    window.actualizarListaEquipos = function () { const r = origLista.apply(this, arguments); if (r && typeof r.then === 'function') return r.then(v => { inyectar(); return v; }); inyectar(); return r; };
  }

  // La navegación por familia y zona pinta las fichas con _renderEquiposNav: ahí también hay que añadir el selector
  if (typeof window._renderEquiposNav === 'function') {
    const origNav = window._renderEquiposNav;
    window._renderEquiposNav = function () { const r = origNav.apply(this, arguments); inyectar(); return r; };
  }

  /* Al eliminar el equipo principal de un grupo: el primer dependiente pasa a ser el principal y conserva la lista de recambios */
  const eliminarOrig = window.eliminarEquipo;
  window.eliminarEquipo = async function (originalIndex) {
    const eq = eqs()[originalIndex];
    const deps = eq ? dependientes(eq) : [];
    if (!eq || !deps.length) return eliminarOrig.apply(this, arguments);
    const nuevo = deps[0];
    if (!confirm(`«${eq.equipo}» comparte sus recambios con: ${deps.map(d => d.equipo).join(', ')}.\n\nSi lo eliminas, «${nuevo.equipo}» pasa a ser el equipo principal y conserva la lista de recambios. ¿Continuar?`)) return;
    nuevo.recambios = JSON.parse(JSON.stringify(eq.recambios || []));
    delete nuevo.recambiosDe;
    deps.slice(1).forEach(d => { d.recambiosDe = nuevo.equipo; });
    enlazar();
    const confirmOrig = window.confirm; window.confirm = () => true;     // la función original ya no vuelve a preguntar
    const p = eliminarOrig.apply(this, arguments);
    window.confirm = confirmOrig;
    await p;
  };

  /* Alertas de stock: una vez por recambio compartido, con botón para pedirlo */
  async function pedir(item) {
    try {
      const adm = localStorage.getItem('usuarioRol') === 'admin', ref = realDb.ref(`compra/${INST()}/compra`), uid = (auth.currentUser && auth.currentUser.uid) || localStorage.getItem('usuarioUid') || '';
      const nombre = `${item.recambio} (${item.corto})`.slice(0, 80);
      const s = await ref.once('value'), ya = Object.values(s.val() || {}).some(x => x && ['solicitada', 'aceptada'].includes(x.estado || (x.comprado ? 'comprada' : 'aceptada')) && String(x.nombre).toLowerCase() === nombre.toLowerCase());
      if (ya) { alert('Ya está en la lista de la compra o pendiente de revisión.'); return; }
      const now = new Date().toISOString(), dato = { nombre, cantidad: '', urgente: Number(item.cantidad) === 0, autor: localStorage.getItem('usuarioNombre') || 'Usuario', uid, fecha: now, estado: adm ? 'aceptada' : 'solicitada' };
      if (adm) { dato.resueltoPor = dato.autor; dato.resueltoEn = now; }
      await ref.push(dato);
      alert(adm ? 'Añadido a la lista de la compra.' : 'Petición enviada. Administración la revisará.');
    } catch (e) { alert('No se pudo añadir a la compra: ' + e.message); }
  }
  window.showStockAlerts = function () {
    const content = _crearPopup('Alertas de Stock'), lista = eqs();
    if (!lista.length) { content.innerHTML = '<p>No hay datos de inventario disponibles</p>'; return; }
    const items = [];
    lista.forEach(eq => {
      if (!eq || maestroDe(eq, lista)) return;
      const dep = dependientes(eq, lista).map(d => d.equipo), titulo = dep.length ? `${eq.equipo} (compartido con ${dep.join(', ')})` : eq.equipo, corto = [eq.equipo, ...dep].join(', ');
      if (num(eq.cantidad) === 0) items.push({ titulo, corto, recambio: eq.recambio, cantidad: 0, minimo: 0 });
      (eq.recambios || []).forEach(r => { if (r && bajo(r)) items.push({ titulo, corto, recambio: r.nombre, cantidad: r.cantidad, minimo: Number(r.minimo) || 0 }); });
    });
    if (!items.length) { content.innerHTML = '<p>No hay items sin stock</p>'; return; }
    [...items].sort((a, b) => String(a.titulo).localeCompare(String(b.titulo))).forEach(item => {
      const div = document.createElement('div'); div.className = 'stock-info';
      div.innerHTML = `<h4>${esc(item.titulo)}</h4><p>Recambio: ${esc(item.recambio)}</p><p>Stock: ${esc(item.cantidad)}${item.minimo ? ` (aviso al llegar a ${esc(item.minimo)})` : ''}</p><button type="button" class="button">🛒 Añadir a la compra</button>`;
      div.querySelector('button').addEventListener('click', ev => { ev.target.disabled = true; pedir(item).finally(() => { ev.target.disabled = false; }); });
      content.appendChild(div);
    });
  };
  try { enlazar(); } catch (e) { /* aún sin datos */ }
})();

/* ===== COMPRA UNIFICADA DE TODAS LAS INSTALACIONES (añadir al final de app.js) ===== */
(function () {
  const CSS = `
#compraUnificadaScreen .cu-tabs{display:flex;gap:8px;margin:0 0 14px;flex-wrap:wrap}
#compraUnificadaScreen .cu-tab{padding:10px 16px;min-height:44px;background:var(--bg-card);color:var(--text-secondary);border:1px solid var(--border);border-radius:var(--radius-md);cursor:pointer}
#compraUnificadaScreen .cu-tab.activo{background:var(--blue-glow);border-color:var(--blue-dim);color:var(--text-primary);font-weight:700}
#compraUnificadaScreen .cu-nota{font-size:.92rem;color:var(--text-secondary);margin:8px 0;background:var(--bg-card);border-left:4px solid var(--blue-dim);padding:10px 12px;border-radius:var(--radius-md)}
#compraUnificadaScreen .cu-item{display:flex;align-items:center;gap:10px;padding:10px;margin:0 0 8px;background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius-md)}
#compraUnificadaScreen .cu-item.cu-urg{border-left:4px solid var(--red)}
#compraUnificadaScreen .cu-txt{flex:1;min-width:0;line-height:1.4}
#compraUnificadaScreen .cu-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
#compraUnificadaScreen .cu-chip{font-size:.82rem;background:var(--bg);border:1px solid var(--border);border-radius:12px;padding:2px 10px;color:var(--text-secondary)}
#compraUnificadaScreen .cu-tag{background:var(--red);color:#fff;font-size:.68rem;padding:2px 7px;border-radius:8px;margin-left:6px;font-weight:700}
#compraUnificadaScreen .cu-btn{min-width:44px;min-height:44px;background:transparent;border:1px solid var(--border);border-radius:var(--radius-md);color:var(--text-primary);cursor:pointer;font-size:1.1rem}
#compraUnificadaScreen .cu-cab{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:14px 0 8px;font-size:.95rem}
#compraUnificadaScreen .cu-vacio{font-size:.9rem;color:var(--text-muted);margin:8px 0}
#compraUnificadaScreen .cu-msg{min-height:20px;font-size:.88rem;margin:0 0 8px}`;
  const st = { all: {}, nombres: {}, modo: 'producto', ref: null };
  const admin = () => localStorage.getItem('usuarioRol') === 'admin';
  const miNombre = () => localStorage.getItem('usuarioNombre') || 'Usuario';
  const el = id => document.getElementById(id);
  const esc = s => _h(s);
  const est = i => i.estado || (i.comprado ? 'comprada' : 'aceptada');
  const norm = s => String(s || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
  function guardados() { try { return JSON.parse(localStorage.getItem('instalacionesNombres')) || {}; } catch (e) { return {}; } }
  const nombreInst = id => st.nombres[id] || guardados()[id] || id;
  function msg(t, ok) { const m = el('cuMsg'); if (!m) return; m.textContent = t; m.style.color = ok ? 'var(--green)' : 'var(--red)'; clearTimeout(msg._t); msg._t = setTimeout(() => { m.textContent = ''; }, 5000); }

  function elementos() {                       // todo lo aceptado y pendiente de comprar, de todas las instalaciones
    const out = [];
    Object.entries(st.all).forEach(([inst, nodo]) => Object.entries((nodo && nodo.compra) || {}).forEach(([id, it]) => {
      if (it && est(it) === 'aceptada' && norm(it.nombre)) out.push({ inst, id, nombre: it.nombre, cantidad: String(it.cantidad || '').trim(), urgente: !!it.urgente, autor: it.autor || '' });
    }));
    return out;
  }
  function grupos(items) {
    const mapa = new Map();
    items.forEach(x => { const k = norm(x.nombre); if (!mapa.has(k)) mapa.set(k, { nombre: x.nombre, urgente: false, partes: [] }); const g = mapa.get(k); g.urgente = g.urgente || x.urgente; g.partes.push(x); });
    return [...mapa.values()].sort((a, b) => (b.urgente - a.urgente) || a.nombre.localeCompare(b.nombre));
  }
  function total(g) { return g.partes.length > 1 && g.partes.every(p => /^\d+$/.test(p.cantidad)) ? g.partes.reduce((n, p) => n + parseInt(p.cantidad, 10), 0) : null; }

  function render() {
    const host = el('cuLista'); if (!host) return;
    const items = elementos(), adm = admin();
    const btn = (act, ic, t, data) => `<button type="button" class="cu-btn" data-act="${act}" ${data} title="${t}">${ic}</button>`;
    let h = `<div class="cu-cab"><b>${items.length} artículo${items.length === 1 ? '' : 's'} por comprar en ${new Set(items.map(i => i.inst)).size} instalación(es)</b><button type="button" class="button" data-act="compartir">📤 Compartir</button></div>`;
    if (!items.length) h += '<p class="cu-vacio">No hay nada aceptado pendiente de comprar ✅</p>';
    else if (st.modo === 'producto') {
      h += grupos(items).map(g => { const t = total(g), k = esc(norm(g.nombre));
        return `<div class="cu-item${g.urgente ? ' cu-urg' : ''}"><div class="cu-txt"><b>${esc(g.nombre)}</b>${g.urgente ? '<span class="cu-tag">URGENTE</span>' : ''}${t !== null ? ` · <b>total ${t}</b>` : ''}
          <div class="cu-chips">${g.partes.map(p => `<span class="cu-chip">${esc(nombreInst(p.inst))}${p.cantidad ? ': ' + esc(p.cantidad) : ''}</span>`).join('')}</div></div>${adm ? btn('comprado-grupo', '☐', 'Marcar como comprado en todas las instalaciones', `data-k="${k}"`) : ''}</div>`; }).join('');
    } else {
      const porInst = new Map(); items.forEach(i => { if (!porInst.has(i.inst)) porInst.set(i.inst, []); porInst.get(i.inst).push(i); });
      h += [...porInst.entries()].sort((a, b) => nombreInst(a[0]).localeCompare(nombreInst(b[0]))).map(([inst, arr]) => `<div class="cu-cab"><b>🏭 ${esc(nombreInst(inst))} (${arr.length})</b></div>` +
        arr.sort((a, b) => (b.urgente - a.urgente) || a.nombre.localeCompare(b.nombre)).map(i => `<div class="cu-item${i.urgente ? ' cu-urg' : ''}"><div class="cu-txt"><b>${esc(i.nombre)}</b>${i.cantidad ? ' · ' + esc(i.cantidad) : ''}${i.urgente ? '<span class="cu-tag">URGENTE</span>' : ''}</div>${adm ? btn('comprado-item', '☐', 'Marcar como comprado', `data-inst="${esc(i.inst)}" data-id="${esc(i.id)}"`) : ''}</div>`).join('')).join('');
    }
    host.innerHTML = h;
    document.querySelectorAll('#compraUnificadaScreen .cu-tab').forEach(b => b.classList.toggle('activo', b.dataset.modo === st.modo));
  }

  function textoCompartir() {
    const items = elementos(); if (!items.length) return '🛒 Nada pendiente de comprar';
    if (st.modo === 'producto') return '🛒 Compra unificada\n' + grupos(items).map(g => `- ${g.nombre}${total(g) !== null ? ` (total ${total(g)})` : ''}${g.urgente ? ' ⚠ URGENTE' : ''}: ` + g.partes.map(p => `${nombreInst(p.inst)}${p.cantidad ? ' ' + p.cantidad : ''}`).join(' · ')).join('\n');
    const por = new Map(); items.forEach(i => { if (!por.has(i.inst)) por.set(i.inst, []); por.get(i.inst).push(i); });
    return '🛒 Compra unificada\n' + [...por.entries()].map(([inst, arr]) => `${nombreInst(inst)}:\n` + arr.map(i => `  - ${i.nombre}${i.cantidad ? ' (' + i.cantidad + ')' : ''}${i.urgente ? ' ⚠' : ''}`).join('\n')).join('\n');
  }

  async function marcar(partes) {
    const now = new Date().toISOString(), porInst = {};
    partes.forEach(p => { (porInst[p.inst] = porInst[p.inst] || {})[`${p.id}/estado`] = 'comprada'; porInst[p.inst][`${p.id}/compradoPor`] = miNombre(); porInst[p.inst][`${p.id}/compradoEn`] = now; });
    for (const inst of Object.keys(porInst)) await realDb.ref(`compra/${inst}/compra`).update(porInst[inst]);
  }

  async function click(ev) {
    const t = ev.target.closest('[data-act],[data-modo]'); if (!t) return;
    if (t.dataset.modo) { st.modo = t.dataset.modo; return render(); }
    try {
      if (t.dataset.act === 'compartir') {
        const txt = textoCompartir();
        if (navigator.share) await navigator.share({ text: txt }); else { await navigator.clipboard.writeText(txt); msg('Lista copiada al portapapeles.', true); }
      } else if (t.dataset.act === 'comprado-grupo' && admin()) {
        const g = grupos(elementos()).find(x => norm(x.nombre) === norm(t.dataset.k) || esc(norm(x.nombre)) === t.dataset.k); if (!g) return;
        if (confirm(`¿Marcar «${g.nombre}» como comprado en ${g.partes.length} instalación(es)?`)) { await marcar(g.partes); msg('Marcado como comprado.', true); }
      } else if (t.dataset.act === 'comprado-item' && admin()) {
        await marcar([{ inst: t.dataset.inst, id: t.dataset.id }]); msg('Marcado como comprado.', true);
      }
    } catch (e) { if (e && e.name !== 'AbortError') msg('Error: ' + e.message, false); }
  }

  async function cargarNombres() {
    const ids = Object.keys(st.all).filter(id => !st.nombres[id] && !guardados()[id]);
    await Promise.all(ids.map(async id => { try { const s = await realDb.ref(`instalaciones/${id}/meta/nombre`).once('value'); if (s.val()) st.nombres[id] = s.val(); } catch (e) { /* sin permiso o inexistente */ } }));
  }
  function abrir() {
    mount(); showScreen('compraUnificadaScreen');
    if (st.ref) st.ref.off();
    st.ref = realDb.ref('compra');
    st.ref.on('value', async s => { st.all = s.val() || {}; await cargarNombres(); render(); },
      e => msg('No se pudo leer la compra de todas las instalaciones (' + e.message + '). Comprueba que las reglas de Firebase están actualizadas.', false));
  }

  function mount() {
    if (!el('cuStyles')) { const s = document.createElement('style'); s.id = 'cuStyles'; s.textContent = CSS; document.head.appendChild(s); }
    if (!el('compraUnificadaScreen')) {
      const scr = document.createElement('div'); scr.className = 'screen'; scr.id = 'compraUnificadaScreen';
      scr.innerHTML = `<h1 class="title">🧾 Compra de todas las instalaciones</h1>
        <p class="cu-nota">Reúne lo aceptado de todas las instalaciones para comprarlo en una sola visita. Las peticiones se siguen aprobando en la compra de cada instalación.</p>
        <div class="cu-tabs"><button type="button" class="cu-tab activo" data-modo="producto">Por producto</button><button type="button" class="cu-tab" data-modo="instalacion">Por instalación</button></div>
        <div id="cuMsg" class="cu-msg"></div><div id="cuLista"></div>
        <button type="button" class="button back-button" onclick="showScreen('menuScreen')">← Volver al menú</button>`;
      scr.addEventListener('click', click);
      const ref = el('menuScreen'); (ref && ref.parentNode ? ref.parentNode : document.body).appendChild(scr);
    }
    if (!el('menuCompraUnificadaBtn')) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'button back-button'; b.id = 'menuCompraUnificadaBtn'; b.textContent = '🧾 Compra de todas las instalaciones';
      b.addEventListener('click', abrir);
      const ref = el('menuCompraBtn'), otro = el('menuCuadranteBtn') || el('menuCentroOperativoBtn'), menu = el('menuScreen');
      if (ref) ref.insertAdjacentElement('afterend', b); else if (otro) otro.insertAdjacentElement('beforebegin', b); else if (menu) menu.appendChild(b);
    }
  }
  const arrancar = () => { try { mount(); } catch (e) { console.warn('Compra unificada:', e); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arrancar); else arrancar();
})();
/* ===== BUSCADOR DE EQUIPOS + ARREGLO «AÑADIR MANTENIMIENTO» DESDE EQUIPOS (añadir al final de app.js) ===== */
(function () {
  const el = id => document.getElementById(id);
  const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const MAX = 40;

  function buscar(texto) {
    const q = norm(texto).trim();
    if (q.length < 2) return null;
    const palabras = q.split(/\s+/);
    const lista = (window.equiposDb && window.equiposDb.equiposGuardados) || [];
    const out = [];
    lista.forEach((eq, i) => {
      if (!eq) return;
      const rec = (eq.recambios || []).map(r => r && (r.nombre + ' ' + (r.ubicacion || ''))).join(' ');
      const pajar = norm([eq.equipo, eq.modelo, eq.zona, eq.familia, eq.recambio, rec].join(' '));
      if (palabras.every(p => pajar.includes(p))) out.push({ eq, i });
    });
    return out;
  }

  function pintar() {
    const inp = el('equiposBuscador'), res = el('equiposResultados'), lista = el('listaEquiposGuardados');
    if (!inp || !res || !lista) return;
    const r = buscar(inp.value);
    if (r === null) { res.style.display = 'none'; res.innerHTML = ''; lista.style.display = ''; return; }
    lista.style.display = 'none';
    res.style.display = 'block';
    if (!r.length) { res.innerHTML = '<p class="eq-resultado-total">Sin resultados para «' + _h(inp.value.trim()) + '».</p>'; return; }
    res.innerHTML = '<p class="eq-resultado-total">' + r.length + ' resultado(s)' + (r.length > MAX ? ' (se muestran los primeros ' + MAX + ')' : '') + '</p>' +
      r.slice(0, MAX).map(x =>
        '<button type="button" class="eq-resultado" data-i="' + x.i + '"><strong>' + _h(x.eq.equipo || '(sin nombre)') + '</strong>' +
        (x.eq.modelo ? '<span>' + _h(x.eq.modelo) + '</span>' : '') +
        '<small>' + _h(x.eq.familia || '(Sin familia)') + ' › ' + _h(x.eq.zona || '(Sin zona)') + '</small></button>').join('');
  }

  function abrir(i) {
    const eq = window.equiposDb && window.equiposDb.equiposGuardados && window.equiposDb.equiposGuardados[i];
    if (!eq) return;
    const inp = el('equiposBuscador'); if (inp) inp.value = '';
    pintar();
    window._equiposNavIr('equipo', eq.familia || '(Sin familia)', eq.zona || '(Sin zona)');
    setTimeout(() => {
      const r = document.querySelector('#listaEquiposGuardados .equipo-record[data-equipo-index="' + i + '"]');
      if (!r) return;
      const d = r.querySelector('.eq-detail'); if (d) d.classList.add('eq-detail-open');
      r.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  }

  function iniciar() {
    const inp = el('equiposBuscador'), res = el('equiposResultados');
    if (inp && !inp.dataset.listo) {
      inp.dataset.listo = '1';
      inp.addEventListener('input', pintar);
      if (res) res.addEventListener('click', e => { const b = e.target.closest('.eq-resultado'); if (b) abrir(Number(b.dataset.i)); });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();

  // «+ Añadir mantenimiento» desde la ficha de un equipo: ahora lleva al formulario de Periodicidad y lo abre
  if (typeof _abrirPreventivoConEquipo === 'function') {
    window._abrirPreventivoConEquipo = function (nombreEquipo) {
      _origenAltaMantenimiento = { desde: 'equipos', equipo: nombreEquipo, familia: _equiposNav.familia, zona: _equiposNav.zona };
      showScreen('adminPeriodicidadScreen');
      const campo = el('equipoPeriodicidad'); if (campo) campo.value = nombreEquipo;
      const panel = el('periodicidadAlta'); if (panel) panel.open = true;
    };
  }
  // «Volver» de Periodicidad: a la ficha de origen si se llegó desde Equipos; si no, a Administración
  window.volverDePeriodicidad = function () {
    if (_origenAltaMantenimiento && _origenAltaMantenimiento.desde === 'equipos') {
      _origenAltaMantenimiento = null;
      showScreen('equiposScreen');
      return;
    }
    showScreen('adminScreen');
  };
})();

/* =============================================================================
   ALMACÉN GENERAL — recambios y consumibles (no ligados a un equipo)
   Datos: instalaciones/{INST}/almacen/{idArticulo} = {nombre, categoria, cantidad, minimo,
          unidad, ubicacion, notas, actualizado, por}. Se guarda artículo a artículo y se carga
          solo al entrar en la pantalla (sin escucha permanente, para no sumar descargas).
============================================================================= */
(function () {
  const el = id => document.getElementById(id);
  const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const esAdmin = () => localStorage.getItem('usuarioRol') === 'admin';
  const gestiona = () => (typeof puede === 'function' ? puede('almacen') : esAdmin());
  const quien = () => localStorage.getItem('usuarioNombre') || '';
  const ahora = () => new Date().toISOString();
  const ruta = () => 'instalaciones/' + INST() + '/almacen';
  const CATS = { recambio: 'Recambio', taller: 'Taller', laboratorio: 'Laboratorio', pintura: 'Pinturas', limpieza: 'Limpieza', electricidad: 'Electricidad', otro: 'Otros' };
  const uidAct = () => (typeof auth !== 'undefined' && auth.currentUser && auth.currentUser.uid) || localStorage.getItem('usuarioUid') || '';
  const PAGINA = 30;
  const SIN = 'Sin ubicación';

  let items = [];
  let compras = {};   // peticiones de compra de esta instalación (para saber qué artículos ya están pedidos)
  let instCargada = null;
  let cargadoEn = 0;
  let abierto = null;
  let grupoActual = null;
  let subActual = null;
  const filtro = { texto: '', cat: 'fam', fam: '', orden: 'nombre', limite: PAGINA };
  // Vista de la lista: compacta (por defecto) o cómoda; se recuerda en este dispositivo
  let compacta = (() => { try { return localStorage.getItem('almDensidad') !== 'comoda'; } catch (e) { return true; } })();
  // Dentro de una leja o contenedor todos los artículos comparten ubicación: no hace falta repetirla en cada fila
  const ubicImplicita = () => filtro.cat === 'ubic' && !!grupoActual && norm(filtro.texto).trim() === '';

  // Código canónico: MAYÚSCULAS, sin espacios alrededor del guion, y «/», «:» o «·» convertidos en «-».
  //   «L3»     → artículo grande, identificado solo por la leja
  //   «L3-C5»  → artículo pequeño dentro del contenedor C5 de la leja L3 (lo que va tras el primer guion es el contenedor)
  const normUbic = u => String(u || '').toUpperCase().replace(/[\/:·]/g, '-').replace(/\s*-\s*/g, '-').replace(/\s+/g, ' ').replace(/^-+|-+$/g, '').trim();
  const partes = a => { const u = normUbic(a.ubicacion); return u ? u.split('-') : []; };
  const grupoDe = a => partes(a)[0] || SIN;
  const subDe = a => partes(a).slice(1).join('-');
  const bajoMinimo = a => Number(a.minimo) > 0 && Number(a.cantidad) <= Number(a.minimo);
  const cmpNombre = (a, b) => norm(a.nombre).localeCompare(norm(b.nombre), undefined, { numeric: true });
  const ORDEN = {
    nombre: cmpNombre,
    ubicacion: (a, b) => (a.ubicacion ? 0 : 1) - (b.ubicacion ? 0 : 1) ||
      norm(a.ubicacion).localeCompare(norm(b.ubicacion), undefined, { numeric: true }) || cmpNombre(a, b),
    cantidad: (a, b) => Number(a.cantidad) - Number(b.cantidad) || cmpNombre(a, b)
  };

  const baseItems = () => filtro.fam ? items.filter(a => a.categoria === filtro.fam) : items;
  // Cantidad a pedir: la indicada en el artículo; si no hay, se repone hasta el doble del mínimo (mínimo 1)
  const sugerido = a => { const p = Number(a.pedido); return p > 0 ? p : Math.max(1, Math.ceil(Number(a.minimo || 0) * 2 - Number(a.cantidad || 0))); };
  const estCompra = c => c.estado || (c.comprado ? 'comprada' : 'aceptada');
  const fechaCorta = iso => String(iso || '').slice(0, 10).split('-').reverse().join('/');
  // Petición de compra enlazada con un artículo: la abierta (pendiente o aceptada) manda sobre la ya comprada
  function compraDe(a) {
    let mejor = null;
    Object.keys(compras).forEach(k => {
      const c = compras[k]; if (!c || c.almacenId !== a.id) return;
      const e = estCompra(c), abierta = e === 'solicitada' || e === 'aceptada';
      if (abierta) mejor = Object.assign({ id: k, e }, c);
      else if (e === 'comprada' && (!mejor || (mejor.e === 'comprada' && (c.compradoEn || '') > (mejor.compradoEn || '')))) mejor = Object.assign({ id: k, e }, c);
    });
    return mejor;
  }
  const abierta = a => { const c = compraDe(a); return !!c && (c.e === 'solicitada' || c.e === 'aceptada'); };
  // Comprada y aún sin recibir en el almacén
  const pendienteRecibir = a => { const c = compraDe(a); return !!c && c.e === 'comprada' && a.ultimaRecepcion !== c.id; };

  function filtrados() {
    const palabras = norm(filtro.texto).trim().split(/\s+/).filter(Boolean);
    return baseItems().filter(a => {
      if (filtro.cat === 'bajo') { if (!bajoMinimo(a)) return false; }
      if (filtro.cat === 'recibir' && !pendienteRecibir(a)) return false;
      
      if (!palabras.length) return true;
      const pajar = norm([a.nombre, a.ubicacion, a.notas, CATS[a.categoria]].join(' '));
      return palabras.every(p => pajar.includes(p));
    }).sort(ORDEN[filtro.orden] || cmpNombre);
  }

  // ── Pintado ────────────────────────────────────────────────────────────────
  function htmlEdicion(a) {
    const op = (v, t) => '<option value="' + v + '"' + (a.categoria === v ? ' selected' : '') + '>' + t + '</option>';
    return '<div class="alm-edicion form-grid">' +
      '<div class="form-group span-2"><label>Nombre</label><input type="text" data-f="nombre" maxlength="80" value="' + _h(a.nombre) + '"></div>' +
      '<div class="form-group"><label>Familia</label><select data-f="categoria">' + Object.keys(CATS).map(k => op(k, CATS[k])).join('') + '</select></div>' +
      '<div class="form-group"><label>Unidad</label><input type="text" data-f="unidad" maxlength="12" list="almacen-unidades" value="' + _h(a.unidad || 'ud') + '"></div>' +
      '<div class="form-group"><label>Cantidad</label><input type="number" data-f="cantidad" min="0" step="any" value="' + _h(a.cantidad) + '"></div>' +
      '<div class="form-group"><label>Mínimo (aviso)</label><input type="number" data-f="minimo" min="0" step="any" value="' + _h(a.minimo || 0) + '"></div>' +
      '<div class="form-group"><label>Cantidad a pedir</label><input type="number" data-f="pedido" min="0" step="any" placeholder="Vacío = 2× mínimo" value="' + _h(a.pedido || '') + '"></div>' +
      '<div class="form-group"><label>Ubicación</label><input type="text" data-f="ubicacion" maxlength="30" list="almacen-ubicaciones" placeholder="L3 o L3-C5" value="' + _h(a.ubicacion || '') + '"></div>' +
      '<div class="form-group span-2"><label>Notas</label><input type="text" data-f="notas" maxlength="200" value="' + _h(a.notas || '') + '"></div>' +
      '<button type="button" class="button" data-accion="guardar">Guardar cambios</button>' +
      '<button type="button" class="button back-button" data-accion="cerrar">Cancelar</button>' +
      '<button type="button" class="button back-button span-2" data-accion="pedir">🛒 Pedir reposición…</button>' +
      (gestiona() ? '<button type="button" class="button back-button span-2" data-accion="borrar">🗑 Eliminar artículo</button>' : '') +
      '<p class="alm-meta span-2">Última modificación: ' + _h(a.actualizado ? new Date(a.actualizado).toLocaleString() : '—') + (a.por ? ' · ' + _h(a.por) : '') + '</p>' +
      '</div>';
  }

  const cantNum = c => { const m = String(c.cantidad || '').match(/[\d.,]+/); return m ? Number(m[0].replace(',', '.')) || 1 : 1; };

  function htmlCompra(a) {
    const c = compraDe(a);
    if (c && c.e === 'solicitada') return '<small class="alm-compra">🛒 Pedida · pendiente de aprobar</small>';
    if (c && c.e === 'aceptada') return '<small class="alm-compra alm-compra-ok">🛒 En la lista de la compra · ' + _h(c.cantidad || '') + '</small>';
    const rec = c && c.e === 'comprada' && a.ultimaRecepcion === c.id;
    const comprada = c && c.e === 'comprada' ? '<small class="alm-compra alm-compra-ok">🛒 Comprada el ' + _h(fechaCorta(c.compradoEn)) + (rec ? ' · recibida ✓' : '') + '</small>' +
      (rec ? '' : '<button type="button" class="alm-pedir alm-recibir" data-accion="recibir">📦 Recibido: sumar ' + _h(cantNum(c)) + ' ' + _h(a.unidad || 'ud') + '</button>') : '';
    return comprada + (bajoMinimo(a) ? '<button type="button" class="alm-pedir" data-accion="pedir">🛒 Pedir ' + _h(sugerido(a)) + ' ' + _h(a.unidad || 'ud') + '</button>' : '');
  }

  function htmlFila(a) {
    const sub = (CATS[a.categoria] || '') + (Number(a.minimo) > 0 ? ' · mín. ' + a.minimo : '') + (compacta && !ubicImplicita() ? ' · ' + (a.ubicacion ? '📍 ' + a.ubicacion : 'sin ubicación') : '');
    return '<div class="alm-item' + (bajoMinimo(a) ? ' alm-bajo' : '') + '" data-id="' + _h(a.id) + '">' +
      '<div class="alm-fila">' +
        '<div class="alm-info" data-accion="abrir"><strong>' + _h(a.nombre) + '</strong><small>' + _h(sub) + '</small>' + htmlCompra(a) + '</div>' +
        (compacta ? '' : (a.ubicacion ? '<span class="alm-ubic">📍 ' + _h(a.ubicacion) + '</span>' : '<span class="alm-ubic alm-sin">Sin ubicación</span>')) +
        '<div class="alm-cant">' +
          '<button type="button" class="alm-btn" data-accion="menos" aria-label="Restar uno">−</button>' +
          '<span class="alm-num" data-accion="contar" title="Toca para fijar la cantidad contada">' + _h(a.cantidad) + '<small>' + _h(a.unidad || 'ud') + '</small></span>' +
          '<button type="button" class="alm-btn" data-accion="mas" aria-label="Sumar uno">+</button>' +
        '</div>' +
      '</div>' + (abierto === a.id ? htmlEdicion(a) : '') + '</div>';
  }

  function pintarCabecera() {
    const b = baseItems(), n = b.length, bajo = b.filter(bajoMinimo).length;
    const nGrupos = new Set(b.map(grupoDe)).size, nFam = Object.keys(CATS).length;
    const nRec = items.filter(pendienteRecibir).length;
    const chips = [['fam', 'Familias', nFam], ['todo', 'Todo', n], ['bajo', 'Por reponer', bajo], ...(nRec || filtro.cat === 'recibir' ? [['recibir', 'Por recibir', nRec]] : []), ['equipos', 'Recambios de equipos', window._almEqN == null ? '' : window._almEqN], ['ubic', 'Ubicaciones', nGrupos]];
    const cont = el('almacenChips');
    if (cont) cont.innerHTML = chips.map(c => '<button type="button" class="alm-chip' + (filtro.cat === c[0] ? ' alm-chip-on' : '') + ((c[0] === 'bajo' && c[2]) || (c[0] === 'equipos' && typeof window._almEqBajoN === 'function' && window._almEqBajoN() > 0) ? ' alm-chip-alerta' : '') + '" data-cat="' + c[0] + '">' + c[1] + (c[2] === '' ? '' : ' (' + c[2] + ')') + '</button>').join('');
    const est = el('almacenEstado');
    if (est) est.textContent = n + ' artículo(s)' + (bajo ? ' · ' + bajo + ' por reponer' : '') + (cargadoEn ? ' · cargado a las ' + new Date(cargadoEn).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
    const bd = el('almacenBtnDensidad');
    if (bd) { bd.textContent = compacta ? '▤ Vista compacta' : '☰ Vista cómoda'; bd.setAttribute('aria-pressed', compacta ? 'true' : 'false'); bd.title = 'Cambiar entre vista compacta y cómoda'; }
    pintarFamilias();
    poblarSelectFamilias();
    const av = el('almacenAvisoRecibir');
    if (av) av.innerHTML = filtro.cat === 'fam' && !filtro.fam && nRec ? '<button type="button" class="alm-aviso" data-accion="ir-recibir">📦 ' + nRec + ' pedido(s) por recibir · Ver</button>' : '';
    const dl = el('almacen-ubicaciones');
    if (dl) dl.innerHTML = [...new Set(items.map(a => normUbic(a.ubicacion)).filter(Boolean))].sort().map(u => '<option value="' + _h(u) + '">').join('');
  }

  // Chips de familia con contador (según la búsqueda y el modo actuales); sustituyen al desplegable «Familia»
  function conteoFamilias() {
    const fam = filtro.fam; filtro.fam = '';
    const l = filtrados(); filtro.fam = fam;
    const c = {}; l.forEach(a => { c[a.categoria] = (c[a.categoria] || 0) + 1; });
    return c;
  }
  function pintarFamilias() {
    const cont = el('almacenFamilias'); if (!cont) return;
    if (filtro.cat === 'equipos' || !items.length || (filtro.cat === 'fam' && norm(filtro.texto).trim() === '')) { cont.innerHTML = ''; return; }
    const c = conteoFamilias(), total = Object.keys(c).reduce((s, k) => s + c[k], 0);
    const chip = (v, txt, n) => '<button type="button" class="alm-fam' + (filtro.fam === v ? ' on' : '') + '" data-fam="' + v + '">' + _h(txt) + ' <b>' + n + '</b></button>';
    cont.innerHTML = chip('', 'Todas', total) + Object.keys(CATS).filter(k => c[k] || filtro.fam === k).map(k => chip(k, CATS[k], c[k] || 0)).join('');
  }

  // Filas con un separador por letra inicial (solo cuando la lista va ordenada por nombre y no es una leja/contenedor)
  function htmlFilas(ver) {
    const letras = filtro.orden === 'nombre' && !(filtro.cat === 'ubic' && norm(filtro.texto).trim() === '');
    let ant = '';
    return ver.map(a => {
      const c = norm(a.nombre).trim().charAt(0), L = /[a-z]/.test(c) ? c.toUpperCase() : '#';
      const sep = letras && L !== ant ? '<div class="alm-letra">' + L + '</div>' : '';
      ant = L; return sep + htmlFila(a);
    }).join('');
  }

  function resumen(lista, clave, conContenedores) {
    const m = new Map();
    lista.forEach(a => {
      const k = clave(a);
      const o = m.get(k) || { n: 0, bajo: 0, cs: new Set() };
      o.n++; if (bajoMinimo(a)) o.bajo++; if (conContenedores && subDe(a)) o.cs.add(subDe(a));
      m.set(k, o);
    });
    m.forEach(o => { o.conts = o.cs.size; });
    return m;
  }

  function htmlTarjetas(mapa, attr) {
    const claves = [...mapa.keys()].sort((x, y) => (x === SIN ? 1 : 0) - (y === SIN ? 1 : 0) || x.localeCompare(y, undefined, { numeric: true }));
    return '<div class="alm-grupos">' + claves.map(k => {
      const o = mapa.get(k);
      return '<button type="button" class="alm-grupo' + (o.bajo ? ' alm-grupo-alerta' : '') + '" data-' + attr + '="' + _h(k) + '"><strong>' + _h(k) + '</strong><span>' +
        o.n + ' artículo(s)' + (o.conts ? ' · ' + o.conts + ' contenedor(es)' : '') + '</span>' + (o.bajo ? '<em>' + o.bajo + ' bajo mínimo</em>' : '') + '</button>';
    }).join('') + '</div>';
  }

  // Entrada por familias: tarjetas con icono, nº de artículos y cuántos están por reponer
  const ICONO_FAM = { recambio: '🔩', taller: '🛠', laboratorio: '🧪', pintura: '🎨', limpieza: '🧽', electricidad: '⚡', otro: '📦' };
  function htmlTarjetasFam() {
    const m = resumen(items, a => a.categoria, false);
    return '<div class="alm-grupos alm-grupos-fam">' + Object.keys(CATS).map(k => {
      const o = m.get(k) || { n: 0, bajo: 0 };
      return '<button type="button" class="alm-grupo' + (o.bajo ? ' alm-grupo-alerta' : '') + '" data-fam="' + k + '"><strong>' + ICONO_FAM[k] + ' ' + _h(CATS[k]) + '</strong><span>' + o.n + ' artículo(s)</span>' + (o.bajo ? '<em>' + o.bajo + ' por reponer</em>' : '') + '</button>';
    }).join('') + '</div>';
  }
  function htmlNavFam(k, n) {
    return '<div class="alm-nav"><button type="button" class="alm-volver" data-accion="volver-fam">‹ Familias</button><strong>' + (ICONO_FAM[k] || '') + ' ' + _h(CATS[k] || k) + '</strong><span>' + n + ' artículo(s)</span></div>';
  }

  // ── Familias editables (solo el administrador las crea y elimina) ──────────────
  // CATS sigue siendo el objeto que usa todo el módulo; aquí se rellena desde Firebase (o con las de serie si aún no hay ninguna).
  const CATS_BASE = Object.assign({}, CATS), ICONO_BASE = Object.assign({}, ICONO_FAM);
  const rutaFam = () => 'instalaciones/' + INST() + '/almacenFamilias';
  function aplicarFamilias(v) {
    const lista = v && typeof v === 'object' ? Object.keys(v).filter(k => v[k] && v[k].n).sort((a, b) => (v[a].o || 0) - (v[b].o || 0)).map(k => [k, v[k].n, v[k].i || '📁']) : [];
    Object.keys(CATS).forEach(k => delete CATS[k]); Object.keys(ICONO_FAM).forEach(k => delete ICONO_FAM[k]);
    if (!lista.length) { Object.assign(CATS, CATS_BASE); Object.assign(ICONO_FAM, ICONO_BASE); }
    else lista.forEach(([k, n, i]) => { CATS[k] = n; ICONO_FAM[k] = i; });
    if (filtro.fam && !CATS[filtro.fam]) filtro.fam = '';
  }
  const listaFam = () => Object.keys(CATS).map(k => [k, CATS[k], ICONO_FAM[k] || '📁']);
  // Texto o clave → familia existente (importación CSV, formularios, datos antiguos)
  function famDeTexto(t) {
    t = norm(String(t || '')).trim();
    const k = Object.keys(CATS).find(x => norm(x) === t || norm(CATS[x]) === t);
    if (k) return k;
    const viejo = /^lab/.test(t) ? 'laboratorio' : /^pint/.test(t) ? 'pintura' : /^elec/.test(t) ? 'electricidad' : /^limp/.test(t) ? 'limpieza' : /^(tall|cons)/.test(t) ? 'taller' : /^otro/.test(t) ? 'otro' : 'recambio';
    return CATS[viejo] ? viejo : (CATS.otro ? 'otro' : Object.keys(CATS)[0]);
  }
  function poblarSelectFamilias() {
    const s = el('almacenNuevaFamilia'); if (!s) return;
    const ant = s.value;
    s.innerHTML = Object.keys(CATS).map(k => '<option value="' + _h(k) + '">' + _h(CATS[k]) + '</option>').join('');
    s.value = CATS[ant] ? ant : famDeTexto('');
  }
  async function guardarFamilias(lista) {
    const obj = {}; lista.forEach(([k, n, i], idx) => { obj[k] = { n, i, o: idx }; });
    await realDb.ref(rutaFam()).set(obj);
    aplicarFamilias(obj);
  }
  async function crearFamilia(nombre, icono) {
    nombre = String(nombre || '').trim().replace(/\s+/g, ' ');
    if (!nombre) throw new Error('Escribe un nombre para la familia.');
    if (nombre.length > 30) throw new Error('El nombre admite 30 caracteres como máximo.');
    if (Object.values(CATS).some(v => norm(v) === norm(nombre))) throw new Error('Ya existe una familia con ese nombre.');
    const base = norm(nombre).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'fam'; let k = base, n = 2;
    while (CATS[k]) k = base + '-' + n++;
    await guardarFamilias(listaFam().concat([[k, nombre, String(icono || '').trim().slice(0, 8) || '📁']]));
  }
  // Elimina una familia; sus artículos pasan antes a la familia de destino (primero se mueven, después se borra la familia)
  async function eliminarFamilia(k, destino) {
    if (Object.keys(CATS).length <= 1) throw new Error('Tiene que quedar al menos una familia.');
    const afectados = items.filter(a => a.categoria === k);
    if (afectados.length) {
      if (!CATS[destino] || destino === k) throw new Error('Elige la familia a la que pasar sus artículos.');
      const t = ahora(), upd = {};
      afectados.forEach(a => { upd[a.id + '/categoria'] = destino; upd[a.id + '/actualizado'] = t; upd[a.id + '/por'] = quien(); });
      await realDb.ref(ruta()).update(upd);
      afectados.forEach(a => { a.categoria = destino; a.actualizado = t; a.por = quien(); });
    }
    await guardarFamilias(listaFam().filter(f => f[0] !== k));
  }
  window.gestionarFamilias = function () {
    if (!esAdmin()) { alert('Solo el administrador puede gestionar las familias.'); return; }
    const c = _crearPopup('Familias del almacén');
    let pend = null, msg = '';
    const pintarDialogo = () => {
      const cuenta = k => items.filter(a => a.categoria === k).length;
      const otras = k => Object.keys(CATS).filter(x => x !== k).map(x => '<option value="' + _h(x) + '">' + _h(CATS[x]) + '</option>').join('');
      c.innerHTML = '<p class="txt-secondary-sm">Las familias organizan la entrada del almacén. Al eliminar una, sus artículos se pasan a otra.</p><div id="famFilas">'
        + listaFam().map(([k, nom, ico]) => '<div class="fam-fila"><span>' + _h(ico) + ' ' + _h(nom) + '</span><small>' + cuenta(k) + ' artículo(s)</small><button type="button" class="fam-del" data-k="' + _h(k) + '">🗑 Eliminar</button></div>').join('') + '</div>'
        + (pend ? '<div class="fam-confirm"><p>«' + _h(CATS[pend]) + '» tiene ' + cuenta(pend) + ' artículo(s). Pasarlos a:</p><select id="famDestino">' + otras(pend) + '</select><div><button type="button" class="button" id="famMover">Mover y eliminar</button> <button type="button" class="fam-no" id="famNo">Cancelar</button></div></div>' : '')
        + '<h4 class="alm-sec">Nueva familia</h4><div class="fam-alta"><input type="text" id="famIcono" maxlength="8" value="📁" aria-label="Icono"><input type="text" id="famNombre" maxlength="30" placeholder="Nombre (ej. EPIs)" aria-label="Nombre de la familia"><button type="button" class="button" id="famCrear">+ Crear</button></div><div id="famMsg">' + msg + '</div>';
    };
    const fin = (ok, texto) => { msg = '<p class="' + (ok ? 'doc-ok' : 'doc-error') + '">' + _h(texto) + '</p>'; pend = null; pintar(); pintarDialogo(); };
    c.addEventListener('click', async ev => {
      const del = ev.target.closest('.fam-del'), crear = ev.target.closest('#famCrear'), mover = ev.target.closest('#famMover'), no = ev.target.closest('#famNo');
      try {
        if (no) { pend = null; msg = ''; pintarDialogo(); return; }
        if (crear) { const nom = c.querySelector('#famNombre').value; await crearFamilia(nom, c.querySelector('#famIcono').value); fin(true, '✔ Familia creada.'); return; }
        if (del) {
          const k = del.dataset.k;
          if (Object.keys(CATS).length <= 1) { fin(false, 'Tiene que quedar al menos una familia.'); return; }
          if (items.some(a => a.categoria === k)) { pend = k; msg = ''; pintarDialogo(); return; }
          if (!confirm('¿Eliminar la familia «' + CATS[k] + '»?')) return;
          await eliminarFamilia(k, null); fin(true, '✔ Familia eliminada.'); return;
        }
        if (mover) { const k = pend; await eliminarFamilia(k, c.querySelector('#famDestino').value); fin(true, '✔ Familia eliminada y artículos movidos.'); }
      } catch (e) { fin(false, e.message); }
    });
    pintarDialogo();
  };

  function htmlNav(titulo, n, atras, acciones) {
    return '<div class="alm-nav"><button type="button" class="alm-volver" data-accion="volver">‹ ' + _h(atras) + '</button><strong>' + _h(titulo) + '</strong><span>' + n + ' artículo(s)</span>' +
      (acciones ? '<button type="button" class="alm-volver alm-accion" data-accion="anadir-aqui">+ Añadir aquí</button><button type="button" class="alm-volver alm-accion" data-accion="mover">✎ Mover / renombrar</button>' : '') + '</div>';
  }

  function pintarLista() {
    const cont = el('almacenLista'); if (!cont) return;
    const orden = el('almacenOrden') && el('almacenOrden').parentElement;
    // «Recambios de equipos» es una opción más del filtro: solo se ve cuando se selecciona
    const pe = el('almacenEquipos'), fam = el('almacenFamilia') && el('almacenFamilia').parentElement, modoEq = filtro.cat === 'equipos';
    if (pe) { pe.classList.toggle('alm-visible', modoEq); if (modoEq) pe.open = true; }
    if (fam) fam.style.display = modoEq ? 'none' : '';
    if (modoEq) { if (orden) orden.style.display = 'none'; cont.innerHTML = ''; return; }
    if (!items.length) { if (orden) orden.style.display = 'none'; cont.innerHTML = '<p class="alm-vacio">Aún no hay artículos en el almacén. Añade el primero con «+ Añadir artículo» o importa un CSV.</p>'; return; }
    const buscando = norm(filtro.texto).trim() !== '';
    const porUbic = !buscando && filtro.cat === 'ubic', porFam = !buscando && filtro.cat === 'fam';
    if (orden) orden.style.display = porUbic || (porFam && !filtro.fam) ? 'none' : '';
    if (porUbic && !grupoActual) { cont.innerHTML = htmlTarjetas(resumen(baseItems(), grupoDe, true), 'g'); return; }
    if (porFam && !filtro.fam) { cont.innerHTML = htmlTarjetasFam() + (esAdmin() ? '<button type="button" class="button alm-gestion" data-accion="gestion-fam">⚙ Gestionar familias</button>' : ''); return; }
    let l = filtrados(), cab = '', tarjetas = '', titulo = '';
    if (porUbic) {
      const enGrupo = l.filter(a => grupoDe(a) === grupoActual);
      if (!enGrupo.length) { grupoActual = null; subActual = null; pintarLista(); return; }
      const acciones = grupoActual !== SIN;
      if (subActual) {
        l = enGrupo.filter(a => subDe(a) === subActual).sort(ORDEN.ubicacion);
        if (!l.length) { subActual = null; pintarLista(); return; }
        cab = htmlNav(grupoActual + ' › ' + subActual, l.length, grupoActual, acciones);
      } else {
        l = enGrupo.filter(a => !subDe(a)).sort(ORDEN.ubicacion);
        const cs = resumen(enGrupo.filter(a => subDe(a)), subDe, false);
        cab = htmlNav(grupoActual, enGrupo.length, 'Ubicaciones', acciones);
        if (cs.size) { tarjetas = '<h4 class="alm-sec">Contenedores (' + cs.size + ')</h4>' + htmlTarjetas(cs, 's'); if (l.length) titulo = '<h4 class="alm-sec">En la leja (' + l.length + ')</h4>'; }
      }
    }
    if (porFam && filtro.fam) cab = htmlNavFam(filtro.fam, l.length);
    if (filtro.cat === 'recibir' && !buscando) cab = '<div class="alm-nav"><strong>📦 Pendiente de recibir</strong><span>' + l.length + ' artículo(s)</span></div>';
    if (filtro.cat === 'bajo' && !buscando) {
      const faltan = l.filter(a => !abierta(a)).length;
      cab = '<div class="alm-barra-rep"><span>' + l.length + ' por reponer' + (l.length - faltan ? ' · ' + (l.length - faltan) + ' ya pedidos' : '') + '</span>' +
        (faltan ? '<button type="button" class="button alm-pedir-todo" data-accion="pedir-todo">🛒 Pedir todo lo que falta (' + faltan + ')</button>' : '') + '</div>';
    }
    if (!l.length && !tarjetas) { cont.innerHTML = cab + '<p class="alm-vacio">' + (filtro.cat === 'bajo' ? 'No hay nada por reponer ✅' : filtro.cat === 'recibir' ? 'No queda nada por recibir ✅' : 'Sin resultados con esos filtros.') + '</p>'; return; }
    const ver = l.slice(0, filtro.limite);
    cont.innerHTML = cab + tarjetas + titulo + (compacta ? '<div class="alm-bloque">' + htmlFilas(ver) + '</div>' : htmlFilas(ver)) +
      (ver.length < l.length ? '<button type="button" class="button alm-mas" data-accion="mas-resultados">Mostrar más (' + (l.length - ver.length) + ' restantes)</button>' : '');
  }

  function pintar() { pintarCabecera(); pintarLista(); }

  function refrescarFila(a) {
    const fila = [...document.querySelectorAll('#almacenLista .alm-item')].find(r => r.dataset.id === a.id);
    if (fila) fila.outerHTML = htmlFila(a);
    pintarCabecera();
  }

  // ── Carga ──────────────────────────────────────────────────────────────────
  async function cargar(forzar) {
    if (instCargada !== INST()) { items = []; compras = {}; cargadoEn = 0; abierto = null; grupoActual = null; subActual = null; instCargada = INST(); }
    if (!forzar && cargadoEn && Date.now() - cargadoEn < 120000) { pintar(); return; }
    const est = el('almacenEstado'); if (est) est.textContent = 'Cargando…';
    try {
      const [sa, sc, sf] = await Promise.all([realDb.ref(ruta()).once('value'), realDb.ref('compra/' + INST() + '/compra').once('value').catch(() => null), realDb.ref(rutaFam()).once('value').catch(() => null)]);
      const v = sa.val() || {};
      compras = (sc && sc.val()) || {};
      aplicarFamilias(sf && sf.val());
      items = Object.keys(v).map(id => { const a = Object.assign({ id }, v[id]); if (!CATS[a.categoria]) a.categoria = famDeTexto(a.categoria === 'consumible' ? 'taller' : 'otro'); return a; });
      cargadoEn = Date.now();
    } catch (e) {
      if (est) est.textContent = 'No se pudo cargar el almacén: ' + e.message;
      return;
    }
    pintar();
  }
  window.almacenAlEntrar = async function () {
    // Al entrar en el Almacén se empieza siempre por las familias
    filtro.cat = 'fam'; filtro.fam = ''; filtro.texto = ''; filtro.limite = PAGINA; grupoActual = null; subActual = null; abierto = null;
    const _bq = el('almacenBuscador'), _sf = el('almacenFamilia'); if (_bq) _bq.value = ''; if (_sf) _sf.value = '';
    const antes = cargadoEn;
    await cargar(false);
    if (cargadoEn === antes) { await refrescarCompras(); pintar(); }   // los artículos siguen en caché, pero el estado de compra se lee siempre fresco
  };
  // Datos para el desplegable de Compra (usa la misma caché de 2 minutos)
  window.almacenDatos = async function () { await cargar(false); return { items: items.slice(), fam: CATS, bajo: bajoMinimo, sugerido }; };

  // ── Lectura del formulario (alta y edición) ────────────────────────────────
  function leerCampos(cont) {
    const g = f => { const e = cont.querySelector('[data-f="' + f + '"]'); return e ? e.value.trim() : ''; };
    const nombre = g('nombre');
    if (!nombre) { alert('Escribe el nombre del artículo'); return null; }
    const cantidad = Number(g('cantidad') || 0), minimo = Number(g('minimo') || 0);
    if (!(cantidad >= 0) || !(minimo >= 0)) { alert('La cantidad y el mínimo deben ser números iguales o mayores que 0'); return null; }
    return {
      nombre: nombre.slice(0, 80), categoria: CATS[g('categoria')] ? g('categoria') : famDeTexto(''),
      cantidad, minimo, pedido: Math.max(0, Number(g('pedido') || 0)) || 0, unidad: (g('unidad') || 'ud').slice(0, 12), ubicacion: normUbic(g('ubicacion')).slice(0, 30), notas: g('notas').slice(0, 200)
    };
  }

  // ── Acciones ───────────────────────────────────────────────────────────────
  async function anadir() {
    const cont = el('almacenAltaCuerpo'); if (!cont) return;
    const d = leerCampos(cont); if (!d) return;
    if (items.some(a => norm(a.nombre) === norm(d.nombre) && norm(a.ubicacion) === norm(d.ubicacion)) &&
        !confirm('Ya existe «' + d.nombre + '» en esa ubicación. ¿Añadir otro igual?')) return;
    d.actualizado = ahora(); d.por = quien();
    try {
      const r = realDb.ref(ruta()).push();
      await r.set(d);
      items.push(Object.assign({ id: r.key }, d));
      ['nombre', 'cantidad', 'minimo', 'pedido', 'notas'].forEach(f => { const e = cont.querySelector('[data-f="' + f + '"]'); if (e) e.value = ''; });
      const n = cont.querySelector('[data-f="nombre"]'); if (n) n.focus();
      pintar();
    } catch (e) { alert('No se pudo guardar: ' + e.message); }
  }

  async function ajustar(a, delta) {
    try {
      const estabaBajo = bajoMinimo(a);
      const r = await realDb.ref(ruta() + '/' + a.id + '/cantidad').transaction(c => Math.max(0, (Number(c) || 0) + delta));
      if (r.committed) {
        a.cantidad = r.snapshot.val(); a.actualizado = ahora(); a.por = quien();
        realDb.ref(ruta() + '/' + a.id).update({ actualizado: a.actualizado, por: a.por }).catch(() => {});
        if (delta < 0 && !estabaBajo && bajoMinimo(a) && !abierta(a)) setTimeout(() => pedir(a, 'Queda poco de «' + a.nombre + '» (' + a.cantidad + ' ' + (a.unidad || 'ud') + ').\n'), 50);
        refrescarFila(a);
      }
    } catch (e) { alert('No se pudo cambiar la cantidad: ' + e.message); }
  }

  async function contar(a) {
    const txt = prompt('Cantidad real de «' + a.nombre + '» (' + (a.unidad || 'ud') + '):', a.cantidad);
    if (txt === null) return;
    const n = Number(String(txt).replace(',', '.').trim());
    if (String(txt).trim() === '' || !isFinite(n) || n < 0) { alert('Escribe un número igual o mayor que 0'); return; }
    const nuevo = Math.round(n * 100) / 100;
    try {
      const estabaBajo = bajoMinimo(a);
      await realDb.ref(ruta() + '/' + a.id + '/cantidad').set(nuevo);
      a.cantidad = nuevo; a.actualizado = ahora(); a.por = quien();
      realDb.ref(ruta() + '/' + a.id).update({ actualizado: a.actualizado, por: a.por }).catch(() => {});
      if (!estabaBajo && bajoMinimo(a) && !abierta(a)) setTimeout(() => pedir(a, 'Queda poco de «' + a.nombre + '» (' + a.cantidad + ' ' + (a.unidad || 'ud') + ').\n'), 50);
      refrescarFila(a);
    } catch (e) { alert('No se pudo guardar la cantidad: ' + e.message); }
  }

  async function guardar(a, fila) {
    if (!gestiona()) return;
    const d = leerCampos(fila); if (!d) return;
    d.actualizado = ahora(); d.por = quien();
    const estabaBajo = bajoMinimo(a);
    try {
      await realDb.ref(ruta() + '/' + a.id).update(d); Object.assign(a, d); abierto = null; pintar();
      if (!estabaBajo && bajoMinimo(a) && !abierta(a)) setTimeout(() => pedir(a, 'Queda poco de «' + a.nombre + '» (' + a.cantidad + ' ' + (a.unidad || 'ud') + ').\n'), 50);
    }
    catch (e) { alert('No se pudo guardar: ' + e.message); }
  }

  async function borrar(a) {
    if (!gestiona()) return;
    if (!confirm('¿Eliminar «' + a.nombre + '» del almacén? No se puede deshacer.')) return;
    try { await realDb.ref(ruta() + '/' + a.id).remove(); items = items.filter(x => x.id !== a.id); abierto = null; pintar(); }
    catch (e) { alert('No se pudo eliminar: ' + e.message); }
  }

  function msg(t, ok) {
    const m = el('almacenMsg'); if (!m) return;
    m.textContent = t; m.style.color = ok ? 'var(--green)' : 'var(--red)';
    clearTimeout(msg._t); msg._t = setTimeout(() => { m.textContent = ''; }, 6000);
  }

  // Dato de compra: el administrador lo añade ya aceptado; el resto, como petición pendiente de aprobar
  function datoCompra(a, cant) {
    const adm = esAdmin(), now = ahora();
    const d = {
      nombre: String(a.nombre).slice(0, 80), cantidad: (cant + ' ' + (a.unidad || 'ud')).trim().slice(0, 30), urgente: Number(a.cantidad) <= 0,
      autor: quien() || 'Usuario', uid: uidAct(), fecha: now, estado: adm ? 'aceptada' : 'solicitada', almacenId: a.id, origen: 'almacen'
    };
    if (adm) { d.resueltoPor = quien(); d.resueltoEn = now; }
    return d;
  }

  // Lee de nuevo las peticiones de compra (la copia local puede estar desfasada si se borraron o cambiaron en la pantalla de Compra)
  async function refrescarCompras() {
    try { const sc = await realDb.ref('compra/' + INST() + '/compra').once('value'); compras = sc.val() || {}; } catch (e) { /* se conserva la copia local */ }
  }

  async function pedir(a, intro) {
    await refrescarCompras();
    const c = compraDe(a);
    if (c && (c.e === 'solicitada' || c.e === 'aceptada')) { alert('«' + a.nombre + '» ya tiene una petición abierta en Compra (pendiente de aprobar o en la lista).'); pintar(); return; }
    if (c && c.e === 'comprada' && !confirm('«' + a.nombre + '» ya se compró el ' + fechaCorta(c.compradoEn) + '. ¿Pedir otra vez?')) return;
    if (intro && !(c && c.e === 'comprada') && !confirm(intro + '¿Pedir ahora?')) return;
    const r = prompt('Cantidad a pedir de «' + a.nombre + '» (' + (a.unidad || 'ud') + '):', String(sugerido(a)));
    if (r === null) return;
    const q = Number(String(r).replace(',', '.'));
    if (!(q > 0)) { alert('Escribe una cantidad mayor que 0'); return; }
    try {
      const ref = realDb.ref('compra/' + INST() + '/compra').push();
      const d = datoCompra(a, q);
      await ref.set(d);
      compras[ref.key] = d;
      refrescarFila(a);
      msg(esAdmin() ? '«' + a.nombre + '» añadido a la lista de la compra.' : 'Petición enviada: administración la revisará.', true);
    } catch (e) { msg('No se pudo pedir: ' + e.message, false); }
  }

  async function recibir(a) {
    const c = compraDe(a); if (!c || c.e !== 'comprada') return;
    const r = prompt('Unidades recibidas de «' + a.nombre + '»:', String(cantNum(c)));
    if (r === null) return;
    const q = Number(String(r).replace(',', '.'));
    if (!(q > 0)) { alert('Escribe una cantidad mayor que 0'); return; }
    try {
      const res = await _recibirEnAlmacen(a.id, c.id, q);
      if (res.ya) {
        a.ultimaRecepcion = c.id; msg('Esta compra ya se había registrado como recibida.', false); pintar();
      } else {
        Object.assign(a, { cantidad: res.valor.cantidad, ultimaRecepcion: c.id, actualizado: res.valor.actualizado, por: res.valor.por });
        // la transacción ya guarda cantidad, recepción, fecha y autor
        refrescarFila(a);
        msg('+' + q + ' ' + (a.unidad || 'ud') + ' sumadas al stock de «' + a.nombre + '».', true);
        pintar();
      }
    } catch (e) { msg('No se pudo registrar la recepción: ' + e.message, false); }
  }

  async function pedirTodo() {
    await refrescarCompras();
    const l = filtrados().filter(a => bajoMinimo(a) && !abierta(a));
    if (!l.length) { msg('No hay nada pendiente de pedir.', false); return; }
    const yaComprados = l.filter(a => { const c = compraDe(a); return c && c.e === 'comprada'; }).length;
    if (!confirm('Se añadirán ' + l.length + ' artículo(s) ' + (esAdmin() ? 'a la lista de la compra' : 'como peticiones para que administración las apruebe') + ', con las cantidades sugeridas.' +
      (yaComprados ? '\n' + yaComprados + ' ya se compraron antes y siguen por debajo del mínimo.' : '') + '\n¿Continuar?')) return;
    try {
      const base = realDb.ref('compra/' + INST() + '/compra'), nuevas = {};
      l.forEach(a => { nuevas[base.push().key] = datoCompra(a, sugerido(a)); });
      await base.update(nuevas);
      Object.assign(compras, nuevas);
      pintar();
      msg(l.length + ' artículo(s) ' + (esAdmin() ? 'añadidos a la lista de la compra.' : 'enviados a administración para su aprobación.'), true);
    } catch (e) { msg('No se pudo pedir: ' + e.message, false); }
  }

  function codigoActual() { return subActual ? grupoActual + '-' + subActual : grupoActual; }

  function anadirAqui() {
    const det = el('almacenAlta'), cont = el('almacenAltaCuerpo'); if (!det || !cont) return;
    det.open = true;
    const u = cont.querySelector('[data-f="ubicacion"]'); if (u) u.value = codigoActual() || '';
    const n = cont.querySelector('[data-f="nombre"]'); if (n) n.focus();
    det.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function mover() {
    const prefijo = codigoActual(); if (!prefijo || grupoActual === SIN) return;
    const nuevo = normUbic(prompt('Nuevo código para «' + prefijo + '». Se aplicará a todos sus artículos:', prefijo) || '');
    if (!nuevo || nuevo === prefijo) return;
    const dentro = (u, p) => u === p || u.startsWith(p + '-');
    const afectados = items.filter(a => dentro(normUbic(a.ubicacion), prefijo));
    if (!afectados.length) return;
    const cambios = afectados.map(a => ({ a, nu: nuevo + normUbic(a.ubicacion).slice(prefijo.length) }));
    if (cambios.some(c => c.nu.length > 30)) { alert('El nuevo código es demasiado largo (máximo 30 caracteres con el contenedor).'); return; }
    const existe = items.some(a => !afectados.includes(a) && dentro(normUbic(a.ubicacion), nuevo));
    if (!confirm('Se cambiará la ubicación de ' + afectados.length + ' artículo(s): ' + prefijo + ' → ' + nuevo +
      (existe ? '\nYa existe esa ubicación: los artículos se unirán a ella.' : '') + '\n¿Continuar?')) return;
    const t = ahora(), upd = {};
    cambios.forEach(c => { upd[c.a.id + '/ubicacion'] = c.nu; upd[c.a.id + '/actualizado'] = t; upd[c.a.id + '/por'] = quien(); });
    try {
      await realDb.ref(ruta()).update(upd);
      cambios.forEach(c => { c.a.ubicacion = c.nu; c.a.actualizado = t; c.a.por = quien(); });
      const p = nuevo.split('-'); grupoActual = p[0]; subActual = p.slice(1).join('-') || null; abierto = null;
      pintar();
    } catch (e) { alert('No se pudo cambiar la ubicación: ' + e.message); }
  }

  // ── CSV ────────────────────────────────────────────────────────────────────
  function parseCSV(txt, sep) {
    const filas = []; let fila = [], cel = '', q = false;
    txt = txt.replace(/^\uFEFF/, '');
    for (let i = 0; i < txt.length; i++) {
      const c = txt[i];
      if (q) { if (c === '"') { if (txt[i + 1] === '"') { cel += '"'; i++; } else q = false; } else cel += c; }
      else if (c === '"') q = true;
      else if (c === sep) { fila.push(cel); cel = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; fila.push(cel); cel = ''; if (fila.some(x => x.trim())) filas.push(fila); fila = []; }
      else cel += c;
    }
    fila.push(cel); if (fila.some(x => x.trim())) filas.push(fila);
    return filas;
  }

  async function importarCSV() {
    const f = el('almacenCsvInput') && el('almacenCsvInput').files[0];
    if (!f) { alert('Selecciona un archivo CSV'); return; }
    const txt = await f.text();
    const primera = txt.split(/\r?\n/)[0] || '';
    const filas = parseCSV(txt, primera.split(';').length >= primera.split(',').length ? ';' : ',');
    if (filas.length && /^nombre$/i.test((filas[0][0] || '').trim())) filas.shift();
    const nuevos = [];
    filas.forEach(c => {
      const nombre = (c[0] || '').trim(); if (!nombre) return;
      const cantidad = Number(String(c[2] || '0').replace(',', '.')), minimo = Number(String(c[3] || '0').replace(',', '.'));
      nuevos.push({
        nombre: nombre.slice(0, 80), categoria: famDeTexto(c[1]),
        pedido: Math.max(0, Number(String(c[7] || '0').replace(',', '.')) || 0),
        cantidad: cantidad >= 0 ? cantidad : 0, minimo: minimo >= 0 ? minimo : 0, unidad: ((c[4] || '').trim() || 'ud').slice(0, 12),
        ubicacion: normUbic(c[5]).slice(0, 30), notas: (c[6] || '').trim().slice(0, 200), actualizado: ahora(), por: quien()
      });
    });
    if (!nuevos.length) { alert('No se encontraron artículos en el archivo.'); return; }
    if (nuevos.length > 1000) { alert('El archivo tiene ' + nuevos.length + ' filas; el máximo por importación es 1000.'); return; }
    if (!confirm('Se van a AÑADIR ' + nuevos.length + ' artículos (los existentes no se modifican). ¿Continuar?')) return;
    try {
      const upd = {}; nuevos.forEach(n => { upd[realDb.ref(ruta()).push().key] = n; });
      await realDb.ref(ruta()).update(upd);
      el('almacenCsvInput').value = '';
      await cargar(true);
      alert('Importados ' + nuevos.length + ' artículos.');
    } catch (e) { alert('No se pudo importar: ' + e.message); }
  }

  function exportarCSV() {
    const seguro = v => { let s = String(v == null ? '' : v); if (/^[=+\-@]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
    const cab = ['nombre', 'familia', 'cantidad', 'minimo', 'unidad', 'ubicacion', 'notas', 'pedido'];
    const lineas = [cab.join(';')].concat(items.slice().sort(cmpNombre).map(a => [a.nombre, a.categoria, a.cantidad, a.minimo, a.unidad, a.ubicacion, a.notas, a.pedido || ''].map(seguro).join(';')));
    const blob = new Blob(['\uFEFF' + lineas.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = 'almacen_' + INST() + '_' + _hoyISO() + '.csv';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ── Eventos ────────────────────────────────────────────────────────────────
  function iniciar() {
    const lista = el('almacenLista');
    if (!lista || lista.dataset.listo) return;
    lista.dataset.listo = '1';
    el('almacenBuscador').addEventListener('input', e => { filtro.texto = e.target.value; filtro.limite = PAGINA; pintar(); });
    const _ar = el('almacenAvisoRecibir');
    if (_ar) _ar.addEventListener('click', e => { if (e.target.closest('[data-accion="ir-recibir"]')) { filtro.cat = 'recibir'; filtro.fam = ''; filtro.limite = PAGINA; pintar(); } });
    const _bd = el('almacenBtnDensidad');
    if (_bd) _bd.addEventListener('click', () => { compacta = !compacta; try { localStorage.setItem('almDensidad', compacta ? 'compacta' : 'comoda'); } catch (e) { /* sin almacenamiento: dura solo esta sesión */ } pintar(); });
    el('almacenFamilia').addEventListener('change', e => { filtro.fam = e.target.value; filtro.limite = PAGINA; pintar(); });
    const _ff = el('almacenFamilias');
    if (_ff) _ff.addEventListener('click', e => { const b = e.target.closest('.alm-fam'); if (!b) return; filtro.fam = filtro.fam === b.dataset.fam ? '' : b.dataset.fam; const s = el('almacenFamilia'); if (s) s.value = filtro.fam; filtro.limite = PAGINA; pintar(); });
    el('almacenOrden').addEventListener('change', e => { filtro.orden = e.target.value; filtro.limite = PAGINA; pintarLista(); });
    el('almacenChips').addEventListener('click', e => { const b = e.target.closest('.alm-chip'); if (!b) return; filtro.cat = b.dataset.cat; filtro.limite = PAGINA; abierto = null; if (filtro.cat === 'ubic') { grupoActual = null; subActual = null; } if (filtro.cat === 'fam') { filtro.fam = ''; const s = el('almacenFamilia'); if (s) s.value = ''; } pintar(); });
    el('almacenBtnRefrescar').addEventListener('click', () => cargar(true));
    el('almacenBtnAnadir').addEventListener('click', anadir);
    el('almacenBtnImportar').addEventListener('click', importarCSV);
    el('almacenBtnExportar').addEventListener('click', exportarCSV);
    lista.addEventListener('click', e => {
      const gf = e.target.closest('.alm-grupo[data-fam]');
      if (gf) { filtro.fam = gf.dataset.fam; const s = el('almacenFamilia'); if (s) s.value = filtro.fam; filtro.limite = PAGINA; abierto = null; pintar(); return; }
      const g = e.target.closest('.alm-grupo');
      if (g) { if (g.dataset.s !== undefined) subActual = g.dataset.s; else { grupoActual = g.dataset.g; subActual = null; } filtro.limite = PAGINA; pintarLista(); return; }
      const b = e.target.closest('[data-accion]'); if (!b) return;
      if (b.dataset.accion === 'volver') { if (subActual) subActual = null; else grupoActual = null; abierto = null; pintarLista(); return; }
      if (b.dataset.accion === 'gestion-fam') { gestionarFamilias(); return; }
      if (b.dataset.accion === 'volver-fam') { filtro.fam = ''; const s = el('almacenFamilia'); if (s) s.value = ''; filtro.limite = PAGINA; abierto = null; pintar(); return; }
      if (b.dataset.accion === 'pedir-todo') { pedirTodo(); return; }
      if (b.dataset.accion === 'anadir-aqui') { anadirAqui(); return; }
      if (b.dataset.accion === 'mover') { mover(); return; }
      if (b.dataset.accion === 'mas-resultados') { filtro.limite += PAGINA; pintarLista(); return; }
      const fila = b.closest('.alm-item'); if (!fila) return;
      const a = items.find(x => x.id === fila.dataset.id); if (!a) return;
      switch (b.dataset.accion) {
        case 'abrir': abierto = abierto === a.id ? null : a.id; pintarLista(); break;
        case 'cerrar': abierto = null; pintarLista(); break;
        case 'mas': ajustar(a, 1); break;
        case 'menos': ajustar(a, -1); break;
        case 'contar': contar(a); break;
        case 'guardar': guardar(a, fila); break;
        case 'borrar': borrar(a); break;
        case 'pedir': pedir(a); break;
        case 'recibir': recibir(a); break;
      }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();

/* =============================================================================
   COMPRA: «ELEGIR DEL ALMACÉN O DE LOS RECAMBIOS» — desplegable con buscador (añadir al final de app.js)
   Rellena producto y cantidad del formulario de Compra y deja enlazada la petición con el
   artículo (almacenId) o con el equipo, para no duplicar pedidos y saber de dónde viene.
============================================================================= */
(function () {
  const CSS = `
#compraScreen .cp-elegir{margin:0 0 10px}#compraScreen .cp-elegir .button{width:100%;max-width:none}
.cpk-overlay{position:fixed;inset:0;z-index:1100;background:rgba(0,0,0,.7);display:flex;align-items:flex-start;justify-content:center;padding:16px;overflow:auto}
.cpk-dialog{background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius-md);padding:16px;max-width:560px;width:100%;margin-top:4vh}
.cpk-dialog h3{margin:0 0 10px}
.cpk-dialog input[type=search]{width:100%;box-sizing:border-box;min-height:44px;margin:0 0 10px}
.cpk-chips{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 10px}
.cpk-chip{min-height:40px;padding:8px 14px;border:1px solid var(--border);border-radius:999px;background:var(--bg-card);color:var(--text-secondary);font:inherit;font-size:.9rem;cursor:pointer}
.cpk-chip.on{background:var(--blue-dim);border-color:var(--blue);color:var(--text-primary)}
.cpk-lista{max-height:52vh;overflow:auto;margin:0 0 12px}
.cpk-item{display:flex;flex-direction:column;align-items:flex-start;gap:2px;width:100%;margin:0 0 8px;padding:10px 12px;text-align:left;background:var(--bg-surface);border:1px solid var(--border);border-radius:10px;color:var(--text-primary);font:inherit;cursor:pointer}
.cpk-item:hover:not(:disabled){background:var(--bg-hover)}
.cpk-item:disabled{opacity:.55;cursor:default}
.cpk-item small{color:var(--text-secondary)}
.cpk-item.cpk-bajo{border-color:var(--red)}
.cpk-item .cpk-rojo{color:var(--red)}
.cpk-item .cpk-verde{color:var(--green)}
.cpk-vacio{margin:10px 0;text-align:center;color:var(--text-secondary)}`;
  const MAX = 40;
  const el = id => document.getElementById(id);
  const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const FUENTES = [['todo', 'Todo'], ['alm', 'Almacén'], ['eq', 'Recambios de equipos'], ['bajo', 'Por reponer']];
  let datos = [];
  const filtro = { texto: '', fuente: 'todo' };

  // Reúne artículos del almacén y recambios de equipos (los equipos que comparten recambios no se repiten)
  async function reunir() {
    const out = [];
    try {
      const d = await window.almacenDatos();
      d.items.forEach(a => out.push({
        tipo: 'alm', id: a.id, nombre: a.nombre, unidad: a.unidad || 'ud', stock: Number(a.cantidad) || 0, minimo: Number(a.minimo) || 0,
        linea: [d.fam[a.categoria], a.ubicacion ? '📍 ' + a.ubicacion : ''].filter(Boolean).join(' · '), bajo: d.bajo(a), sugerido: d.sugerido(a)
      }));
    } catch (e) { console.warn('Compra: no se pudo leer el almacén', e); }
    const eqs = (window.equiposDb && window.equiposDb.equiposGuardados) || [];
    eqs.forEach(eq => {
      if (!eq || eq.recambiosDe) return;
      const comparten = eqs.filter(e => e && e.recambiosDe === eq.equipo).length;
      (eq.recambios || []).forEach(r => {
        if (!r || !r.nombre) return;
        const stock = Number(r.cantidad) || 0;
        out.push({
          tipo: 'eq', equipo: eq.equipo, nombre: (r.nombre + ' · ' + eq.equipo).slice(0, 80), unidad: 'ud', stock, minimo: Number(r.minimo) || 0,
          bajo: Number(r.minimo) > 0 ? stock <= Number(r.minimo) : stock <= 0, sugerido: Number(r.minimo) > 0 ? Math.max(1, Math.ceil(Number(r.minimo) * 2 - stock)) : 1,
          linea: 'Recambio de ' + eq.equipo + (eq.modelo ? ' (' + eq.modelo + ')' : '') + (comparten ? ' · compartido con ' + comparten + ' equipo(s)' : '')
        });
      });
    });
    return out;
  }

  const abiertas = () => Object.values((window._cpItems && window._cpItems()) || {})
    .filter(x => x && ['solicitada', 'aceptada'].includes(x.estado || (x.comprado ? 'comprada' : 'aceptada')));
  const yaPedido = (d, lista) => lista.some(x => (d.tipo === 'alm' && x.almacenId === d.id) || norm(x.nombre) === norm(d.nombre));

  function filtrados() {
    const palabras = norm(filtro.texto).trim().split(/\s+/).filter(Boolean);
    return datos.filter(d => {
      if (filtro.fuente === 'alm' && d.tipo !== 'alm') return false;
      if (filtro.fuente === 'eq' && d.tipo !== 'eq') return false;
      if (filtro.fuente === 'bajo' && !d.bajo) return false;
      if (!palabras.length) return true;
      const pajar = norm(d.nombre + ' ' + d.linea);
      return palabras.every(p => pajar.includes(p));
    }).sort((a, b) => (b.bajo ? 1 : 0) - (a.bajo ? 1 : 0) || norm(a.nombre).localeCompare(norm(b.nombre), undefined, { numeric: true }));
  }

  function pintar() {
    const cont = el('cpkLista'); if (!cont) return;
    const chips = el('cpkChips');
    if (chips) chips.innerHTML = FUENTES.map(f => '<button type="button" class="cpk-chip' + (filtro.fuente === f[0] ? ' on' : '') + '" data-f="' + f[0] + '">' + f[1] + '</button>').join('');
    const l = filtrados(), lista = abiertas();
    if (!l.length) { cont.innerHTML = '<p class="cpk-vacio">' + (datos.length ? 'Sin resultados. Puedes escribir el producto a mano en el formulario.' : 'No hay artículos que mostrar todavía.') + '</p>'; return; }
    cont.innerHTML = l.slice(0, MAX).map(d => {
      const ya = yaPedido(d, lista), i = datos.indexOf(d);
      return '<button type="button" class="cpk-item' + (d.bajo ? ' cpk-bajo' : '') + '" data-i="' + i + '"' + (ya ? ' disabled' : '') + '><strong>' + _h(d.nombre) + '</strong>' +
        '<small>' + _h(d.linea) + '</small>' +
        '<small>Stock: ' + _h(d.stock) + ' ' + _h(d.unidad) + (d.minimo ? ' · mínimo ' + _h(d.minimo) : '') +
        (d.bajo ? ' · <span class="cpk-rojo">' + (d.stock <= 0 ? 'agotado' : 'por reponer') + '</span>' : '') +
        (ya ? ' · <span class="cpk-verde">✓ ya está en la lista</span>' : '') + '</small></button>';
    }).join('') + (l.length > MAX ? '<p class="cpk-vacio">Mostrando ' + MAX + ' de ' + l.length + '. Afina la búsqueda.</p>' : '');
  }

  function cerrar() { const o = el('cpkOverlay'); if (o) o.remove(); document.removeEventListener('keydown', teclas); }
  function teclas(e) { if (e.key === 'Escape') cerrar(); }

  function elegir(d) {
    const nom = el('cpNombre'), can = el('cpCant'), urg = el('cpUrg');
    if (!nom || !can) { cerrar(); return; }
    nom.value = d.nombre.slice(0, 80);
    can.value = (d.sugerido + ' ' + d.unidad).trim().slice(0, 30);
    if (urg) urg.checked = d.stock <= 0;
    window._cpVinculo = { nombre: nom.value.trim(), datos: d.tipo === 'alm' ? { almacenId: d.id, origen: 'almacen' } : { origen: 'recambio-equipo', equipo: d.equipo } };
    cerrar();
    const m = el('cpMsg');
    if (m) { m.textContent = 'Revisa la cantidad y pulsa «Pedir».'; m.style.color = 'var(--green)'; clearTimeout(elegir._t); elegir._t = setTimeout(() => { m.textContent = ''; }, 6000); }
    can.focus(); if (can.select) can.select();
  }

  async function abrir() {
    cerrar();
    if (!el('cpkStyles')) { const st = document.createElement('style'); st.id = 'cpkStyles'; st.textContent = CSS; document.head.appendChild(st); }
    filtro.texto = ''; filtro.fuente = 'todo';
    const ov = document.createElement('div'); ov.className = 'cpk-overlay'; ov.id = 'cpkOverlay';
    ov.innerHTML = '<div class="cpk-dialog"><h3>Elegir artículo</h3>' +
      '<input type="search" id="cpkBuscar" placeholder="🔍 Buscar por nombre, ubicación o equipo…" autocomplete="off">' +
      '<div class="cpk-chips" id="cpkChips"></div><div class="cpk-lista" id="cpkLista"><p class="cpk-vacio">Cargando…</p></div>' +
      '<button type="button" class="button back-button" id="cpkCerrar">Cerrar</button></div>';
    document.body.appendChild(ov);
    ov.addEventListener('click', e => { if (e.target === ov) cerrar(); });
    el('cpkCerrar').addEventListener('click', cerrar);
    el('cpkBuscar').addEventListener('input', e => { filtro.texto = e.target.value; pintar(); });
    el('cpkChips').addEventListener('click', e => { const b = e.target.closest('.cpk-chip'); if (b) { filtro.fuente = b.dataset.f; pintar(); } });
    el('cpkLista').addEventListener('click', e => { const b = e.target.closest('.cpk-item'); if (b && !b.disabled && datos[Number(b.dataset.i)]) elegir(datos[Number(b.dataset.i)]); });
    document.addEventListener('keydown', teclas);
    el('cpkBuscar').focus();
    datos = await reunir();
    pintar();
  }

  window.cpElegirAlmacen = abrir;
})();

/* =============================================================================
   ALMACÉN: RECAMBIOS DE EQUIPOS (panel dentro de la pantalla Almacén) — añadir al final de app.js
   Enseña los recambios de cada equipo con su stock, ubicación y mínimo. Se busca con el mismo
   buscador del almacén. Los datos siguen guardándose en el equipo (nodo stock); aquí solo se
   añaden dos campos opcionales a cada recambio: ubicacion y minimo.
============================================================================= */
(function () {
  const el = id => document.getElementById(id);
  const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const normUbic = u => String(u || '').toUpperCase().replace(/[\/:·]/g, '-').replace(/\s*-\s*/g, '-').replace(/\s+/g, ' ').replace(/^-+|-+$/g, '').trim();
  const esAdmin = () => localStorage.getItem('usuarioRol') === 'admin';
  const PAGINA = 30;
  let limite = PAGINA, buscaba = false;
  // Por reponer: si tiene mínimo, cuando llega a él; si no, cuando se agota
  const bajo = r => Number(r.minimo) > 0 && Number(r.cantidad) <= Number(r.minimo);
  const buscador = () => el('almacenBuscador');
  // Recambios de equipos por reponer (con mínimo definido), sin depender de la búsqueda: lo usa el chip del Almacén
  window._almEqBajoN = () => filas().filter(x => Number(x.r.minimo) > 0 && bajo(x.r)).length;

  // Recambios de los equipos que no comparten (los que comparten se editan desde su equipo principal)
  function filas() {
    const out = [], eqs = (window.equiposDb && window.equiposDb.equiposGuardados) || [];
    eqs.forEach((eq, i) => {
      if (!eq || eq.recambiosDe) return;
      (eq.recambios || []).forEach((r, j) => { if (r && r.nombre) out.push({ eq, i, r, j }); });
    });
    return out;
  }
  function visibles() {
    const q = norm(buscador() ? buscador().value : '').trim().split(/\s+/).filter(Boolean);
    return filas().filter(x => {
      const p = norm([x.r.nombre, x.r.ubicacion, x.eq.equipo, x.eq.modelo, x.eq.familia, x.eq.zona].join(' '));
      return q.every(w => p.includes(w));
    });
  }

  function htmlFila(x) {
   const { eq, i, r, j } = x, b = bajo(r), adm = (typeof puede === 'function' ? puede('equipos') : esAdmin());
    return '<div class="alm-item' + (b ? ' alm-bajo' : '') + '" data-i="' + i + '" data-j="' + j + '"><div class="alm-fila">' +
      '<div class="alm-info"><strong>' + _h(r.nombre) + '</strong><small>' + _h(eq.equipo) + (eq.modelo ? ' (' + _h(eq.modelo) + ')' : '') + ' · ' + _h(eq.familia || '') + ' › ' + _h(eq.zona || '') + '</small></div>' +
      (r.ubicacion ? '<span class="alm-ubic">📍 ' + _h(r.ubicacion) + '</span>' : '<span class="alm-ubic alm-sin">Sin ubicación</span>') +
      '<div class="alm-cant">' + (adm ? '<button type="button" class="alm-btn" data-a="menos" aria-label="Restar una unidad">−</button>' : '') +
        '<span class="alm-num"' + (adm ? ' data-a="contar" title="Toca para fijar la cantidad contada"' : '') + '>' + _h(r.cantidad) + '<small>ud' + (Number(r.minimo) > 0 ? ' · mín. ' + _h(r.minimo) : '') + '</small></span>' +
        (adm ? '<button type="button" class="alm-btn" data-a="sumar" aria-label="Sumar una unidad">+</button>' : '') + '</div></div>' +
      '<div class="alm-nav" style="padding:0 12px 10px">' +
        (adm ? '<button type="button" class="alm-volver" data-a="ub">📍 Ubicación</button><button type="button" class="alm-volver" data-a="min">Mínimo</button>' : '') +
        (b ? '<button type="button" class="alm-volver" data-a="pedir">🛒 Pedir</button>' : '') +
        (adm ? '<button type="button" class="alm-volver" data-a="ver">Ver equipo</button>' : '') + '</div></div>';
  }

  function pintar() {
    const cont = el('almacenEquiposLista'), tit = el('almacenEquiposTitulo'); if (!cont || !tit) return;
    const l = visibles(), nb = l.filter(x => Number(x.r.minimo) > 0 && bajo(x.r)).length;
    tit.textContent = 'Recambios de equipos (' + l.length + (nb ? ' · ' + nb + ' por reponer' : '') + ')';
    window._almEqN = l.length; const _ce = document.querySelector('#almacenChips [data-cat="equipos"]'); if (_ce) { _ce.textContent = 'Recambios de equipos (' + l.length + ')'; _ce.classList.toggle('alm-chip-alerta', window._almEqBajoN() > 0); }
    cont.innerHTML = l.length
      ? l.slice(0, limite).map(htmlFila).join('') + (l.length > limite ? '<button type="button" class="button alm-mas" data-a="mas">Mostrar más (' + (l.length - limite) + ' restantes)</button>' : '')
      : '<p class="alm-vacio">Ningún recambio de equipo' + (buscador() && buscador().value.trim() ? ' coincide con la búsqueda' : ' todavía') + '.</p>';
  }

  function msg(t, ok) {
    const m = el('almacenMsg'); if (!m) return;
    m.textContent = t; m.style.color = ok ? 'var(--green)' : 'var(--red)';
    clearTimeout(msg._t); msg._t = setTimeout(() => { m.textContent = ''; }, 6000);
  }
  const guardar = async () => { await realDb.ref('instalaciones/' + INST() + '/stock').set(window.equiposDb.equiposGuardados); guardarEquiposDb(); };

  // Escribe la cantidad en todas las copias del recambio (el principal y los equipos que comparten su lista)
  async function escribirCantidad(x, nueva) {
    const upd = {};
    window.equiposDb.equiposGuardados.forEach((e, k) => { if (e && e.recambios === x.eq.recambios) upd[k + '/recambios/' + x.j + '/cantidad'] = nueva; });
    await realDb.ref('instalaciones/' + INST() + '/stock').update(upd);
    x.r.cantidad = nueva;
    guardarEquiposDb();
  }
  async function ajustar(x, delta) {
    const antes = Number(x.r.cantidad) || 0, nuevo = Math.max(0, antes + delta);
    if (nuevo === antes) return;
    const estabaBajo = bajo(x.r);
    try {
      await escribirCantidad(x, nuevo);
      pintar();
      if (delta < 0 && !estabaBajo && bajo(x.r) && confirm('Queda poco de «' + x.r.nombre + '» en ' + x.eq.equipo + ' (' + x.r.cantidad + ' ud).\n¿Pedir ahora?')) accion('pedir', x);
    } catch (e) { msg('No se pudo cambiar la cantidad: ' + e.message, false); }
  }
  async function contar(x) {
    const txt = prompt('Cantidad real de «' + x.r.nombre + '» en ' + x.eq.equipo + ':', x.r.cantidad);
    if (txt === null) return;
    const n = Number(String(txt).replace(',', '.').trim());
    if (String(txt).trim() === '' || !isFinite(n) || n < 0) { alert('Escribe un número igual o mayor que 0'); return; }
    const nuevo = Math.round(n), estabaBajo = bajo(x.r);
    if (nuevo === (Number(x.r.cantidad) || 0)) return;
    try {
      await escribirCantidad(x, nuevo);
      pintar();
      if (!estabaBajo && bajo(x.r) && confirm('Queda poco de «' + x.r.nombre + '» en ' + x.eq.equipo + ' (' + x.r.cantidad + ' ud).\n¿Pedir ahora?')) accion('pedir', x);
    } catch (e) { msg('No se pudo guardar la cantidad: ' + e.message, false); }
  }

  async function accion(a, x) {
    const { eq, i, r } = x;
    try {
      if (a === 'menos' || a === 'sumar' || a === 'contar') {
        if (!(typeof puede === 'function' ? puede('equipos') : esAdmin())) return;
        if (a === 'contar') await contar(x); else await ajustar(x, a === 'menos' ? -1 : 1);
      } else if (a === 'ub') {
        const v = prompt('Ubicación en almacén de «' + r.nombre + '» (L3 o L3-C5; vacío = quitar):', r.ubicacion || '');
        if (v === null) return;
        const u = normUbic(v).slice(0, 30); if (u) r.ubicacion = u; else delete r.ubicacion;
        await guardar(); pintar();
      } else if (a === 'min') {
        const v = prompt('Mínimo de «' + r.nombre + '» (aviso de reposición; 0 = sin mínimo):', r.minimo || 0);
        if (v === null) return;
        const m = Number(String(v).replace(',', '.'));
        if (!(m >= 0)) { alert('Escribe un número igual o mayor que 0'); return; }
        if (m > 0) r.minimo = m; else delete r.minimo;
        await guardar(); pintar();
      } else if (a === 'ver') {
        showScreen('equiposScreen'); window._equiposNavIr('equipo', eq.familia || '(Sin familia)', eq.zona || '(Sin zona)');
        setTimeout(() => {
          const f = document.querySelector('#listaEquiposGuardados .equipo-record[data-equipo-index="' + i + '"]');
          if (!f) return; const d = f.querySelector('.eq-detail'); if (d) d.classList.add('eq-detail-open'); f.scrollIntoView({ block: 'start' });
        }, 120);
      } else if (a === 'pedir') {
        const nombre = (r.nombre + ' · ' + eq.equipo).slice(0, 80);
        const sug = Number(r.minimo) > 0 ? Math.max(1, Math.ceil(Number(r.minimo) * 2 - Number(r.cantidad || 0))) : 1;
        const q = prompt('Cantidad a pedir de «' + nombre + '»:', String(sug));
        if (q === null) return;
        const n = Number(String(q).replace(',', '.'));
        if (!(n > 0)) { alert('Escribe una cantidad mayor que 0'); return; }
        const sc = await realDb.ref('compra/' + INST() + '/compra').once('value');
        if (Object.values(sc.val() || {}).some(c => c && norm(c.nombre) === norm(nombre) && ['solicitada', 'aceptada'].includes(c.estado || 'aceptada'))) { msg('«' + nombre + '» ya está en la lista de la compra.', false); return; }
        const adm = esAdmin(), now = new Date().toISOString(), quien = localStorage.getItem('usuarioNombre') || 'Usuario';
        const d = { nombre, cantidad: String(n).slice(0, 30), urgente: Number(r.cantidad) <= 0, autor: quien,
          uid: (typeof auth !== 'undefined' && auth.currentUser && auth.currentUser.uid) || localStorage.getItem('usuarioUid') || '',
          fecha: now, estado: adm ? 'aceptada' : 'solicitada', origen: 'recambio-equipo', equipo: eq.equipo };
        if (adm) { d.resueltoPor = quien; d.resueltoEn = now; }
        await realDb.ref('compra/' + INST() + '/compra').push(d);
        msg(adm ? '«' + nombre + '» añadido a la lista de la compra.' : 'Petición enviada: administración la revisará.', true);
      }
    } catch (e) { msg('No se pudo completar: ' + e.message, false); }
  }

  function iniciar() {
    const cont = el('almacenEquiposLista');
    if (!cont || cont.dataset.listo) return;
    cont.dataset.listo = '1';
    cont.addEventListener('click', e => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      if (b.dataset.a === 'mas') { limite += PAGINA; pintar(); return; }
      const f = b.closest('.alm-item'); if (!f) return;
      const x = filas().find(y => y.i === Number(f.dataset.i) && y.j === Number(f.dataset.j));
      if (x) accion(b.dataset.a, x);
    });
    if (buscador()) buscador().addEventListener('input', () => {
      limite = PAGINA; pintar();
      const hay = buscador().value.trim() !== '';
      if (hay && !buscaba && visibles().length) el('almacenEquipos').open = true;   // se abre al empezar a buscar
      buscaba = hay;
    });
    const antes = window.almacenAlEntrar;
    window.almacenAlEntrar = function () { if (antes) antes.apply(this, arguments); limite = PAGINA; pintar(); };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();

/* Contador «por reponer» en el botón Almacén del menú: artículos del almacén + recambios de equipos bajo su mínimo */
(function () {
  async function contarPorReponer() {
    const b = document.getElementById('menuAlmacenBtn'); if (!b) return;
    try {
      if (typeof window.almacenDatos !== 'function') return;
      const d = await window.almacenDatos();                       // usa la caché de 2 minutos del almacén
      let n = d.items.filter(a => d.bajo(a)).length;
      const eqs = (window.equiposDb && window.equiposDb.equiposGuardados) || [];
      eqs.forEach(eq => {
        if (!eq || eq.recambiosDe) return;                         // los equipos con recambios compartidos cuentan una vez
        (eq.recambios || []).forEach(r => {
          if (!r || !r.nombre) return;
          const s = Number(r.cantidad) || 0, m = Number(r.minimo) || 0;
          if (m > 0 && s <= m) n++;
        });
      });
      b.textContent = '📦 Almacén' + (n ? ' (' + n + ')' : '');
      b.title = n ? n + ' por reponer' : '';
    } catch (e) { /* sin acceso al almacén: se deja el botón como está */ }
  }
  if (typeof window.showScreen === 'function') {
    const mostrar = window.showScreen;
    window.showScreen = function (id) {
      const r = mostrar.apply(this, arguments);
      if (id === 'menuScreen') setTimeout(contarPorReponer, 0);
      return r;
    };
  }
})();

/* =============================================================================
   AUDITORÍA DE ACTIVOS (v2)
   - Los nombres se comparan sin tildes, mayúsculas ni espacios de más
   - Correctivos de 12 meses: partes de avería ya cerrados (historial del equipo) + los abiertos
   - Detecta mantenimientos de equipos que ya no existen (renombrados o borrados)
   - Pantalla en secciones plegables; se ejecuta sola al entrar y muestra la hora de los datos
============================================================================= */
(function () {
  const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const esc = s => (typeof _h === 'function' ? _h(s) : String(s == null ? '' : s));
  const ORDEN = { rojo: 0, amarillo: 1, verde: 2 };
  const ICONO = { rojo: '🔴', amarillo: '🟡', verde: '🟢' };
  const TEXTO = { rojo: 'Rojo', amarillo: 'Amarillo', verde: 'Verde' };

  const st = document.createElement('style');
  st.textContent = `
.aud-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:10px 0 14px}
.aud-kpi{padding:12px;text-align:center;background:var(--bg-surface);border:1px solid var(--border);border-radius:var(--radius-md)}
.aud-kpi b{display:block;font-size:1.6rem;line-height:1.2}
.aud-kpi span{font-size:.82rem;color:var(--text-secondary)}
.aud-kpi.aud-aviso{border-color:var(--red)}
.aud-sec{margin-bottom:10px;background:var(--bg-surface);border:1px solid var(--border);border-radius:var(--radius-md)}
.aud-fila{display:flex;justify-content:space-between;gap:12px;margin:0 0 6px}
.aud-n{margin-left:auto;font-size:.9rem;padding:2px 10px;border-radius:999px;background:var(--bg-card);color:var(--text-secondary)}
.aud-n.aud-hay{background:var(--blue-dim);color:var(--text-primary)}`;
  document.head.appendChild(st);

  function datos() {
    const equipos = (window.equiposDb?.equiposGuardados || []).filter(e => e && e.equipo);
    const mants   = (db.mantenimientosPeriodicos || []).filter(Boolean);
    const averias = (db.workOrdersAverias || []).filter(Boolean);
    const hist    = db.historialEquipos || {};
    const hace1y  = Date.now() - 365 * 86400000;
    const nombres = {};                                   // clave normalizada → nombre para mostrar
    const recordar = (k, n) => { if (k && !nombres[k]) nombres[k] = String(n).trim(); };
    equipos.forEach(e => recordar(norm(e.equipo), e.equipo));
    const existentes = new Set(Object.keys(nombres));

    // Correctivos de los últimos 12 meses: cerrados (historial del equipo) + abiertos
    const corr = {};
    const sumar = (mapa, nombre) => { const k = norm(nombre); if (!k) return; recordar(k, nombre); mapa[k] = (mapa[k] || 0) + 1; };
    Object.keys(hist).forEach(nombre => {
      const lista = Array.isArray(hist[nombre]) ? hist[nombre] : Object.values(hist[nombre] || {});
      lista.forEach(h => {
        if (!h || (h.tipo !== 'averia' && h.tipo !== 'correctivo')) return;
        const t = new Date(h.fecha).getTime();
        if (!isNaN(t) && t >= hace1y) sumar(corr, nombre);
      });
    });
    averias.forEach(w => {
      if (!w.equipo) return;
      const t = new Date(w.fecha || w.fechaInicio || w.fechaProgramada).getTime();
      if (isNaN(t) || t >= hace1y) sumar(corr, w.equipo);
    });

    // Mantenimientos programados por equipo
    const porEq = {}, venc = {}, dup = {}, vistos = {}, huerfanos = {};
    let totalVenc = 0;
    mants.forEach(m => {
      const k = norm(m.equipo); if (!k) return;
      recordar(k, m.equipo);
      porEq[k] = (porEq[k] || 0) + 1;
      if (esMantenimientoVencido(m)) { venc[k] = (venc[k] || 0) + 1; totalVenc++; }
      const clave = k + '|' + norm(m.accion) + '|' + m.periodicidad;
      if (vistos[clave]) (dup[k] = dup[k] || new Set()).add(m.accion || '(sin acción)'); else vistos[clave] = 1;
      if (m.tipo !== 'trabajo' && !existentes.has(k)) huerfanos[k] = (huerfanos[k] || 0) + 1;
    });

    const sinMant     = equipos.filter(e => !porEq[norm(e.equipo)]);
    const incompletos = equipos.filter(e => !e.modelo || !e.familia || !e.zona);
    const salud = equipos.map(e => {
      const k = norm(e.equipo), c = corr[k] || 0, v = venc[k] || 0, n = dup[k] ? dup[k].size : 0;
      const s = (v >= 3 || n > 1 || c > 5) ? 'rojo' : (v >= 1 || n >= 1 || c >= 3) ? 'amarillo' : 'verde';
      return { e, nombre: String(e.equipo).trim(), s, c, v, d: n, m: porEq[k] || 0 };
    }).sort((a, b) => ORDEN[a.s] - ORDEN[b.s] || b.v - a.v || b.c - a.c);
    const top = mapa => Object.entries(mapa).map(([k, n]) => [nombres[k] || k, n]).sort((a, b) => b[1] - a[1]).slice(0, 10);
    return {
      equipos, mants, salud, sinMant, incompletos, totalVenc,
      topCorr: top(corr), topVenc: top(venc),
      duplicados: Object.entries(dup).map(([k, set]) => [nombres[k] || k, [...set]]),
      huerfanos: Object.entries(huerfanos).map(([k, n]) => [nombres[k] || k, n]).sort((a, b) => b[1] - a[1])
    };
  }

  const fila  = (a, b) => `<p class="txt-secondary-sm aud-fila"><span>${esc(a)}</span>${b === undefined ? '' : `<strong>${esc(b)}</strong>`}</p>`;
  const vacio = t => `<p class="txt-muted-sm">${t}</p>`;
  const sec   = (titulo, n, cuerpo, abierto) =>
    `<details class="plegable aud-sec"${abierto ? ' open' : ''}><summary>${titulo}<span class="aud-n${n ? ' aud-hay' : ''}">${n}</span></summary><div class="plegable-cuerpo">${cuerpo}</div></details>`;
  const kpi   = (n, t, aviso) => `<div class="aud-kpi${aviso ? ' aud-aviso' : ''}"><b>${n}</b><span>${t}</span></div>`;

  function render() {
    const el = document.getElementById('auditoriaActivosResult'); if (!el) return;
    const d = datos();
    const cuenta = s => d.salud.filter(x => x.s === s).length;
    const problemas = d.salud.filter(x => x.s !== 'verde');
    const hora = new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
    el.innerHTML =
      `<p class="txt-muted-sm">Datos a las ${hora} · ${d.equipos.length} equipos · ${d.mants.length} mantenimientos programados</p>` +
      `<div class="aud-kpis">` +
        kpi(d.equipos.length - d.sinMant.length, 'Equipos con mantenimiento') +
        kpi(d.sinMant.length, 'Sin mantenimiento', d.sinMant.length > 0) +
        kpi(d.totalVenc, 'Mantenimientos vencidos', d.totalVenc > 0) +
        kpi(cuenta('rojo'), '🔴 Críticos', cuenta('rojo') > 0) +
        kpi(cuenta('amarillo'), '🟡 Atención') +
        kpi(d.huerfanos.length, 'Sin equipo asociado', d.huerfanos.length > 0) +
      `</div>` +
      sec('🏥 Equipos que requieren atención', problemas.length,
        problemas.length
          ? `<p class="txt-muted-sm">C = correctivos 12 meses · V = vencidos · D = duplicados</p>` + problemas.map(x => fila(`${ICONO[x.s]} ${x.nombre}`, `C:${x.c} V:${x.v} D:${x.d}`)).join('') + vacio(`Resto: ${cuenta('verde')} equipos en verde.`)
          : vacio('Todos los equipos en verde ✅'), problemas.length > 0) +
      sec('⏰ Más mantenimientos vencidos', d.topVenc.length, d.topVenc.length ? d.topVenc.map(([n, c]) => fila(n, c)).join('') : vacio('Ninguno vencido ✅')) +
      sec('🔧 Más correctivos (12 meses)', d.topCorr.length, d.topCorr.length ? d.topCorr.map(([n, c]) => fila(n, c)).join('') : vacio('Sin datos')) +
      sec('📭 Equipos sin mantenimiento programado', d.sinMant.length,
        d.sinMant.length ? d.sinMant.map(e => fila(e.equipo, e.zona || '')).join('') : vacio('Todos tienen mantenimiento ✅')) +
      sec('🔗 Mantenimientos sin equipo asociado', d.huerfanos.length,
        d.huerfanos.length
          ? vacio('El nombre no coincide con ningún equipo (equipo renombrado o escrito distinto). Edita el mantenimiento y elige el equipo correcto.') + d.huerfanos.map(([n, c]) => fila(n, c)).join('')
          : vacio('Todos los mantenimientos tienen equipo ✅')) +
      sec('⚠️ Posibles duplicados', d.duplicados.length,
        d.duplicados.length ? d.duplicados.map(([n, acc]) => fila(n, acc.join(', '))).join('') : vacio('Sin duplicados detectados ✅')) +
      sec('📋 Equipos con datos incompletos', d.incompletos.length,
        d.incompletos.length
          ? d.incompletos.map(e => fila(e.equipo, 'sin ' + [!e.modelo && 'modelo', !e.familia && 'familia', !e.zona && 'zona'].filter(Boolean).join(', '))).join('')
          : vacio('Todos completos ✅'));
  }

  function exportar() {
    const d = datos();
    if (!d.salud.length) { alert('No hay datos para exportar.'); return; }
    const filas = d.salud.map(x => ({
      Equipo: x.nombre, Estado: TEXTO[x.s], Familia: x.e.familia || '', Zona: x.e.zona || '', Modelo: x.e.modelo || '',
      'Mantenimientos': x.m, 'Correctivos 12m': x.c, 'Vencidos': x.v, 'Duplicados': x.d
    }));
    _descargarLocal(crearExcelBlob(filas, 'Auditoría Activos'), `auditoria_activos_${_hoyISO()}.xlsx`);
  }

  window.renderAuditoriaActivos = render;
  window.exportarAuditoriaXLSX  = exportar;
  window._auditoriaDatos        = datos;

  // Al entrar en la pantalla se ejecuta sola (antes mostraba el resultado de la última vez)
  if (typeof window.showScreen === 'function') {
    const mostrar = window.showScreen;
    window.showScreen = function (id) {
      const r = mostrar.apply(this, arguments);
      if (id === 'adminAuditoriaScreen') setTimeout(render, 0);
      return r;
    };
  }
})();

/* Cuadrante, pestaña «Generar año»: las secciones largas pasan a paneles plegables.
   Solo se reorganiza el HTML ya montado (los ids y los botones siguen donde estaban). */
(function () {
  function plegarGenerar() {
    const panel = document.querySelector('#cuadranteScreen .cq-panel[data-panel="generar"]');
    if (!panel || panel.dataset.plegado) return;
    panel.dataset.plegado = '1';
    let cuerpo = null, primero = true;
    Array.from(panel.children).forEach(n => {
      if (n.matches('h4.cq-sub')) {
        const d = document.createElement('details'); d.className = 'plegable'; if (primero) { d.open = true; primero = false; }
        const s = document.createElement('summary'); s.textContent = n.textContent;
        cuerpo = document.createElement('div'); cuerpo.className = 'plegable-cuerpo';
        d.append(s, cuerpo); panel.insertBefore(d, n); n.remove();
      } else if (cuerpo && n.querySelector('[data-act="generar"]')) {
        cuerpo = null;                              // el botón «Generar año» y el borrador quedan fuera de los paneles
      } else if (cuerpo) {
        cuerpo.appendChild(n);
      }
    });
  }
  if (typeof window.showScreen === 'function') {
    const mostrar = window.showScreen;
    window.showScreen = function (id) {
      const r = mostrar.apply(this, arguments);
      if (id === 'cuadranteScreen') setTimeout(plegarGenerar, 0);
      return r;
    };
  }
})();

/* =============================================================================
   MENÚ: «Mis gestiones» y «Compras» agrupan los botones de gestión personal y de compras.
   Los botones originales siguen existiendo (ocultos): las fichas nuevas los pulsan por dentro,
   así que sus permisos y su comportamiento no cambian.
============================================================================= */
(function () {
  const el = id => document.getElementById(id);
  const limpiar = t => String(t || '').replace(/^[^\p{L}\p{N}]+/u, '').trim();
  const visible = o => !!o && o.isConnected && o.style.display !== 'none';
  let fichaMis, fichaCompras, gridMis, gridCompras, gridMenu;
  const enlazados = new Set();

  function crearFicha(icono, etiqueta) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'menu-btn';
    const i = document.createElement('span'); i.className = 'icon'; i.textContent = icono;
    b._texto = document.createTextNode(' ' + etiqueta);
    b.append(i, b._texto);
    return b;
  }
  function crearPantalla(id, titulo, sub) {
    const s = document.createElement('div'); s.className = 'screen'; s.id = id;
    s.innerHTML = `<h1 class="title">${titulo}</h1><p class="title-sub">${sub}</p><div class="menu-grid hub-grid"></div>` +
                  `<button type="button" class="button back-button" onclick="showScreen('menuScreen')">← Volver al menú</button>`;
    el('menuScreen').parentNode.appendChild(s);
    return s.querySelector('.hub-grid');
  }
  function actualizarHubs() {
    const hay = g => [...g.children].some(f => f.style.display !== 'none');
    if (fichaMis)     fichaMis.style.display     = hay(gridMis) ? '' : 'none';
    if (fichaCompras) fichaCompras.style.display = hay(gridCompras) ? '' : 'none';
  }

  // Ficha que reproduce un botón existente: mismo texto, misma visibilidad, mismo clic
  function enlazar(destino, icono, etiqueta, idOrigen, conTexto) {
    const origen = el(idOrigen); if (!origen || enlazados.has(idOrigen)) return;
    enlazados.add(idOrigen);
    const ficha = crearFicha(icono, etiqueta); destino.appendChild(ficha);
    const sync = () => {
      ficha.style.display = visible(origen) ? '' : 'none';
      if (conTexto) ficha._texto.nodeValue = ' ' + limpiar(origen.textContent);
      actualizarHubs();
    };
    ficha.addEventListener('click', () => origen.click());
    new MutationObserver(sync).observe(origen, { attributes: true, attributeFilter: ['style'], childList: true, characterData: true, subtree: true });
    sync();
  }

  function estructura() {
    const menu = el('menuScreen'); if (!menu || gridMenu) return false;
    gridMis     = crearPantalla('misGestionesScreen', '👤 Mis gestiones', 'Tu horario, tus cambios y tus variables');
    gridCompras = crearPantalla('comprasHubScreen',   '🛒 Compras',       'Peticiones y compra conjunta');
    gridMenu = document.createElement('div'); gridMenu.className = 'menu-grid menu-grid-gestion'; gridMenu.id = 'menuGestionGrid';
    const grupo = menu.querySelector('.menu-grupo-gestion');
    if (grupo) grupo.insertAdjacentElement('afterend', gridMenu); else menu.appendChild(gridMenu);
    fichaMis = crearFicha('👤', 'Mis gestiones');  fichaMis.addEventListener('click', () => showScreen('misGestionesScreen'));
    fichaCompras = crearFicha('🛒', 'Compras');     fichaCompras.addEventListener('click', () => showScreen('comprasHubScreen'));
    return true;
  }

  function enganchar() {
    if (!gridMenu) return;
    // Orden de las fichas del menú: Almacén, Centro operativo, Mis gestiones, Compras, Administración
    enlazar(gridMenu, '📦', 'Almacén', 'menuAlmacenBtn', true);                      // el texto lleva el contador «por reponer»
    enlazar(gridMenu, '🖥️', 'Centro operativo', 'menuCentroOperativoBtn', false);
    if (!fichaMis.isConnected) { gridMenu.appendChild(fichaMis); gridMenu.appendChild(fichaCompras); }
    enlazar(gridMenu, '⚙️', 'Administración', 'menuAdminBtn', false);
    enlazar(gridMis, '📆', 'Cuadrante', 'menuCuadranteBtn', false);
    enlazar(gridMis, '🔄', 'Cambios de turno', 'menuCambiosTurnoBtn', false);
    enlazar(gridCompras, '🛒', 'Compra y sugerencias', 'menuCompraBtn', false);
    enlazar(gridCompras, '🧾', 'Compra de todas las instalaciones', 'menuCompraUnificadaBtn', false);
    actualizarHubs();
    // «Volver» de las pantallas originales: a su pantalla intermedia, no al menú
    const volver = (id, hub) => { const s = el(id); if (s) s.querySelectorAll('.back-button[onclick*="menuScreen"]').forEach(b => b.setAttribute('onclick', `showScreen('${hub}')`)); };
    ['cuadranteScreen', 'cambiosTurnoScreen'].forEach(id => volver(id, 'misGestionesScreen'));
    ['compraScreen', 'compraUnificadaScreen'].forEach(id => volver(id, 'comprasHubScreen'));
  }

  // Punto de enlace para añadir más fichas a «Mis gestiones» (lo usará el módulo de Variables)
  window._hubMisGestiones = function (icono, etiqueta, accion) {
    if (!gridMis) return null;
    const f = crearFicha(icono, etiqueta); f.addEventListener('click', accion); gridMis.appendChild(f); actualizarHubs(); return f;
  };

  const arrancar = () => {
    try { estructura(); enganchar(); setTimeout(() => { try { enganchar(); } catch (e) {} }, 1500); }   // segunda pasada por si algún módulo monta tarde
    catch (e) { console.warn('Menú: no se pudo agrupar', e); }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arrancar); else arrancar();
})();

/* =============================================================================
   VARIABLES DEL TRABAJADOR: horas normales / festivas / nocturnas, dietas, retén, turnicidad,
   kilómetros y otros. Una hoja por mes (como la de papel), que el trabajador envía a jefatura y
   el administrador revisa, retoca y exporta a Excel.
   Datos: variables/{uid}/{AAAA-MM}  y  variablesConfig/conceptos (columnas, las define el administrador)
============================================================================= */
(function () {
  const el  = id => document.getElementById(id);
  const esc = s => (typeof _h === 'function' ? _h(s) : String(s == null ? '' : s));
  const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  const DIAS_SEM = ['D', 'L', 'M', 'X', 'J', 'V', 'S'];
  const ESTADOS = { borrador: 'Borrador', enviado: 'Enviado a jefatura', revisado: 'Revisado', devuelto: 'Devuelto para corregir' };
  const BASE = [
    { id: 'desc',  nombre: 'Descripción',      tipo: 'texto' },
    { id: 'hn',    nombre: 'Horas normales',   tipo: 'num' },
    { id: 'hf',    nombre: 'Horas festivas',   tipo: 'num' },
    { id: 'hnoc',  nombre: 'Horas nocturnas',  tipo: 'num' },
    { id: 'diet',  nombre: 'Dietas',           tipo: 'num' },
    { id: 'ret',   nombre: 'Días retén',       tipo: 'check' },
    { id: 'tur',   nombre: 'Días turnicidad',  tipo: 'check' },
    { id: 'km',    nombre: 'Kilómetros',       tipo: 'num' },
    { id: 'otros', nombre: 'Otros',            tipo: 'texto' }
  ];

  const esAdmin   = () => localStorage.getItem('usuarioRol') === 'admin';
  const miUid     = () => localStorage.getItem('usuarioUid') || '';
  const miNombre  = () => localStorage.getItem('usuarioNombre') || 'Usuario';
  const clave     = (a, m) => a + '-' + String(m + 1).padStart(2, '0');
  const nDias     = (a, m) => new Date(a, m + 1, 0).getDate();
  const kDia      = d => 'd' + String(d).padStart(2, '0');
  const refMes    = (uid, mes) => realDb.ref('variables/' + uid + '/' + mes);
  const fmt       = n => (Math.round(n * 100) / 100).toLocaleString('es-ES');
  const narrow    = () => !!(window.matchMedia && window.matchMedia('(max-width: 760px)').matches);

  let conceptosCache = null;
  const hoy = new Date();
  const S = { a: hoy.getFullYear(), m: hoy.getMonth(), uid: '', nombre: '', datos: { dias: {} }, dia: hoy.getDate(), volver: 'misGestionesScreen', admin: false };
  let pendientes = {}, temporizador = null, cargaId = 0;

  /* ---------- conceptos (columnas) ---------- */
  async function conceptos(forzar) {
    if (conceptosCache && !forzar) return conceptosCache;
    let lista = null;
    try { const v = (await realDb.ref('variablesConfig/conceptos').once('value')).val(); lista = Array.isArray(v) ? v.filter(Boolean) : (v ? Object.values(v) : null); } catch (e) { /* sin config: se usan los de base */ }
    conceptosCache = (lista && lista.length) ? lista : BASE.map(c => ({ ...c }));
    return conceptosCache;
  }
  const activos = () => (conceptosCache || BASE).filter(c => c.activo !== false);

  /* ---------- carga y cálculo ---------- */
  function normalizar(d) {
    d = d || {}; d.dias = d.dias || {};
    Object.keys(d.dias).forEach(k => { if (!d.dias[k]) delete d.dias[k]; });
    return d;
  }
  async function cargarMes(uid, a, m) {
    const v = (await refMes(uid, clave(a, m)).once('value')).val();
    return normalizar(v);
  }
  function totales(datos, cols) {
    const t = {};
    cols.forEach(c => {
      if (c.tipo === 'texto') return;
      t[c.id] = Object.values(datos.dias || {}).reduce((s, dia) => s + (c.tipo === 'check' ? (dia[c.id] ? 1 : 0) : (Number(dia[c.id]) || 0)), 0);
    });
    return t;
  }
  const soloLectura = () => !S.admin && (S.datos.estado === 'enviado' || S.datos.estado === 'revisado');

  /* ---------- guardado ---------- */
  function programarGuardado() { estadoGuardado('Guardando…'); clearTimeout(temporizador); temporizador = setTimeout(guardar, 700); }
  function estadoGuardado(t) { const e = el('vrGuardado'); if (e) e.textContent = t; }
  async function guardar() {
    const cambios = pendientes; pendientes = {};
    if (!Object.keys(cambios).length) return;
    const upd = { ...cambios, actualizado: Date.now() };
    if (!S.datos.estado) { upd.estado = 'borrador'; S.datos.estado = 'borrador'; }
    try { await refMes(S.uid, clave(S.a, S.m)).update(upd); estadoGuardado('Guardado ✓'); }
    catch (e) { Object.assign(pendientes, cambios); estadoGuardado('⚠ No se pudo guardar'); console.warn('Variables:', e); }
  }
  function valorDe(c, bruto) {
    if (c.tipo === 'check') return bruto ? true : null;
    if (c.tipo === 'num') { const s = String(bruto).trim().replace(',', '.'); if (s === '') return null; const n = Number(s); return isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null; }
    const s = String(bruto).trim().slice(0, 120); return s === '' ? null : s;
  }
  function poner(dia, c, bruto) {
    if (soloLectura()) return;
    const v = valorDe(c, bruto), k = kDia(dia);
    S.datos.dias[k] = S.datos.dias[k] || {};
    if (v === null) delete S.datos.dias[k][c.id]; else S.datos.dias[k][c.id] = v;
    if (!Object.keys(S.datos.dias[k]).length) delete S.datos.dias[k];
    pendientes['dias/' + k + '/' + c.id] = v;
    programarGuardado(); pintarTotales();
  }

  /* ---------- pantalla del trabajador (y del administrador revisando) ---------- */
  function css() {
    if (el('vrStyles')) return;
    const st = document.createElement('style'); st.id = 'vrStyles';
    st.textContent = `
#variablesScreen, #variablesAdminScreen { max-width: 1100px; }
.vr-barra { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 0 0 12px; }
.vr-mes { display: flex; align-items: center; gap: 6px; }
.vr-mes b { min-width: 150px; text-align: center; font-size: 1.1rem; }
.vr-flecha { min-width: 44px; min-height: 44px; background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius-md); color: var(--text-primary); cursor: pointer; font-size: 1.2rem; }
.vr-chip { padding: 3px 12px; border-radius: 999px; font-size: .8rem; font-weight: 700; background: var(--bg-card); border: 1px solid var(--border); color: var(--text-secondary); }
.vr-chip.vr-enviado { border-color: #b7791f; color: #f0a500; } .vr-chip.vr-revisado { border-color: #2e7d32; color: #4caf50; } .vr-chip.vr-devuelto { border-color: var(--red); color: var(--red); }
.vr-guardado { font-size: .82rem; color: var(--text-muted); margin-left: auto; }
.vr-resumen { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 8px; margin: 0 0 14px; }
.vr-kpi { padding: 8px 10px; text-align: center; background: var(--bg-surface); border: 1px solid var(--border); border-radius: var(--radius-md); }
.vr-kpi b { display: block; font-size: 1.25rem; } .vr-kpi span { font-size: .75rem; color: var(--text-secondary); }
.vr-aviso { padding: 10px 12px; margin: 0 0 12px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--bg-surface); font-size: .88rem; color: var(--text-secondary); }
.vr-tabla { width: 100%; border-collapse: separate; border-spacing: 0; background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius-md); }
.vr-tabla th, .vr-tabla td { padding: 4px 6px; border-bottom: 1px solid var(--border); text-align: center; font-size: .85rem; }
.vr-tabla thead th { background: var(--bg-surface); font-size: .75rem; text-transform: uppercase; letter-spacing: .03em; color: var(--text-secondary); }
.vr-tabla .vr-dia { text-align: left; white-space: nowrap; width: 64px; } .vr-tabla .vr-dia small { color: var(--text-muted); margin-left: 4px; }
.vr-tabla tr.vr-finde td, .vr-tabla tr.vr-finde th.vr-dia { background: rgba(255,255,255,.04); }
.vr-tabla input[type=number], .vr-tabla input[type=text] { width: 100%; min-width: 54px; box-sizing: border-box; min-height: 34px; padding: 2px 6px; }
.vr-tabla input[type=text] { min-width: 150px; text-align: left; }
.vr-tabla input[type=checkbox] { width: 20px; height: 20px; }
.vr-tabla tfoot th { background: var(--bg-surface); font-weight: 700; }
.vr-wrap { overflow: auto; max-height: 70vh; max-height: calc(100dvh - 200px); min-height: 200px; }
.vr-wrap .vr-tabla thead th { position: sticky; top: 0; z-index: 2; }
.vr-wrap .vr-tabla thead th:first-child { left: 0; z-index: 3; }
.vr-wrap .vr-tabla tbody th.vr-dia { position: sticky; left: 0; z-index: 1; background: var(--bg-card); }
.vr-wrap .vr-tabla tr.vr-finde th.vr-dia { background: linear-gradient(rgba(255,255,255,.04), rgba(255,255,255,.04)), var(--bg-card); }
.vr-chips { display: flex; gap: 6px; overflow-x: auto; padding: 4px 0 10px; }
.vr-chipdia { flex: 0 0 auto; min-width: 42px; min-height: 42px; background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius-md); color: var(--text-primary); cursor: pointer; line-height: 1.1; }
.vr-chipdia small { display: block; font-size: .65rem; color: var(--text-muted); } .vr-chipdia.vr-fin { background: rgba(255,255,255,.05); }
.vr-chipdia.vr-sel { border-color: var(--blue-dim); background: var(--blue-glow); } .vr-chipdia.vr-lleno { box-shadow: inset 0 -3px 0 var(--green); }
.vr-dia-card { padding: 14px; background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius-md); margin: 0 0 12px; }
.vr-dia-card h3 { margin: 0 0 10px; } .vr-campos { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 12px; }
.vr-campos .vr-ancho { grid-column: 1 / -1; } .vr-campos label { display: block; font-size: .8rem; color: var(--text-secondary); margin: 0 0 3px; }
.vr-campos input[type=number], .vr-campos input[type=text] { width: 100%; box-sizing: border-box; min-height: 42px; }
.vr-campos .vr-check { display: flex; align-items: center; gap: 8px; min-height: 42px; font-size: .95rem; color: var(--text-primary); }
.vr-campos .vr-check input { width: 22px; height: 22px; }
.vr-acciones { display: flex; flex-wrap: wrap; gap: 8px; margin: 14px 0 0; }
.vr-fila { display: flex; align-items: center; gap: 10px; padding: 10px; margin: 0 0 8px; background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius-md); flex-wrap: wrap; }
.vr-fila .vr-nom { flex: 1 1 160px; font-weight: 600; } .vr-fila .vr-tot { flex: 2 1 260px; font-size: .8rem; color: var(--text-secondary); }
.vr-conc { display: flex; gap: 8px; align-items: center; margin: 0 0 6px; flex-wrap: wrap; } .vr-conc input[type=text] { flex: 1 1 160px; min-height: 38px; }
.vr-conc .vr-tipo { font-size: .75rem; color: var(--text-muted); min-width: 52px; }
@media (max-width: 760px) { .vr-mes b { min-width: 120px; } .vr-guardado { width: 100%; margin-left: 0; } }`;
    document.head.appendChild(st);
  }

  function crearPantallas() {
    if (el('variablesScreen')) return;
    const menu = el('menuScreen'); if (!menu) return;
    const mk = (id, html) => { const s = document.createElement('div'); s.className = 'screen'; s.id = id; s.innerHTML = html; menu.parentNode.appendChild(s); return s; };
    const sc = mk('variablesScreen', `<h1 class="title">📝 Variables</h1><p class="title-sub" id="vrSub"></p><div id="vrCont"></div><button type="button" class="button back-button" id="vrVolver">← Volver</button>`);
    sc.addEventListener('click', clic); sc.addEventListener('input', cambio); sc.addEventListener('change', cambio);
    el('vrVolver').addEventListener('click', () => { guardar(); showScreen(S.volver); if (S.volver === 'variablesAdminScreen') pintarAdmin(); });
    const ad = mk('variablesAdminScreen', `<h1 class="title">📝 Variables del mes</h1><p class="title-sub">Revisión por administración</p><div id="vaCont"></div><button type="button" class="button back-button" onclick="showScreen('adminScreen')">← Volver a Administración</button>`);
    ad.addEventListener('click', clicAdmin); ad.addEventListener('change', cambioAdmin);
  }

  async function abrir(uid, nombre, volver, esRev) {
    css(); crearPantallas();
    clearTimeout(temporizador); await guardar();
    Object.assign(S, { uid, nombre, volver, admin: esAdmin() && !!esRev });
    el('vrSub').textContent = esRev ? 'Hoja de ' + nombre + ' (revisión)' : 'Tu hoja del mes: se guarda sola y la envías a jefatura a final de mes';
    showScreen('variablesScreen');
    await cargarYPintar();
  }
  const abrirMio = () => abrir(miUid(), miNombre(), 'misGestionesScreen', false);

  async function cargarYPintar() {
    const id = ++cargaId, c = el('vrCont');
    c.innerHTML = '<p class="txt-muted-sm">Cargando…</p>';
    try {
      await conceptos();
      const datos = await cargarMes(S.uid, S.a, S.m);
      if (id !== cargaId) return;
      S.datos = datos; pendientes = {};
      const n = nDias(S.a, S.m);
      if (!(S.a === hoy.getFullYear() && S.m === hoy.getMonth())) S.dia = 1; else S.dia = Math.min(S.dia || hoy.getDate(), n);
      pintar();
    } catch (e) { c.innerHTML = '<p class="txt-muted-sm">No se pudo cargar la hoja. Comprueba la conexión e inténtalo de nuevo.</p>'; console.warn('Variables:', e); }
  }

  function celdaTabla(c, k, v, ro) {
    const dis = ro ? ' disabled' : '';
    if (c.tipo === 'check') return `<input type="checkbox" data-d="${k}" data-c="${esc(c.id)}"${v ? ' checked' : ''}${dis} aria-label="${esc(c.nombre)}">`;
    if (c.tipo === 'num')   return `<input type="number" inputmode="decimal" step="0.25" min="0" data-d="${k}" data-c="${esc(c.id)}" value="${v == null ? '' : (v === true ? 1 : esc(v))}"${dis} aria-label="${esc(c.nombre)}">`;
    return `<input type="text" maxlength="120" data-d="${k}" data-c="${esc(c.id)}" value="${(v == null || v === true) ? '' : esc(v)}"${dis} aria-label="${esc(c.nombre)}">`;
  }
  function vistaTabla(cols, ro) {
    const n = nDias(S.a, S.m);
    const filas = Array.from({ length: n }, (_, i) => {
      const d = i + 1, k = kDia(d), dow = new Date(S.a, S.m, d).getDay(), dia = S.datos.dias[k] || {};
      return `<tr class="${dow === 0 || dow === 6 ? 'vr-finde' : ''}"><th class="vr-dia" scope="row">${d}<small>${DIAS_SEM[dow]}</small></th>${cols.map(c => `<td>${celdaTabla(c, k, dia[c.id], ro)}</td>`).join('')}</tr>`;
    }).join('');
    return `<div class="vr-wrap"><table class="vr-tabla"><thead><tr><th>Día</th>${cols.map(c => `<th>${esc(c.nombre)}</th>`).join('')}</tr></thead><tbody>${filas}</tbody>` +
           `<tfoot><tr><th>Total</th>${cols.map(c => `<th data-tot="${esc(c.id)}"></th>`).join('')}</tr></tfoot></table></div>`;
  }
  function vistaDia(cols, ro) {
    const n = nDias(S.a, S.m), d = S.dia, k = kDia(d), dia = S.datos.dias[k] || {}, dow = new Date(S.a, S.m, d).getDay();
    const chips = Array.from({ length: n }, (_, i) => {
      const x = i + 1, w = new Date(S.a, S.m, x).getDay();
      return `<button type="button" class="vr-chipdia${w === 0 || w === 6 ? ' vr-fin' : ''}${x === d ? ' vr-sel' : ''}${S.datos.dias[kDia(x)] ? ' vr-lleno' : ''}" data-ir="${x}">${x}<small>${DIAS_SEM[w]}</small></button>`;
    }).join('');
    const campos = cols.map(c => {
      const v = dia[c.id], dis = ro ? ' disabled' : '';
      if (c.tipo === 'check') return `<div class="vr-check"><input type="checkbox" id="vrc_${esc(c.id)}" data-d="${k}" data-c="${esc(c.id)}"${v ? ' checked' : ''}${dis}><label for="vrc_${esc(c.id)}" style="margin:0;font-size:.95rem;color:var(--text-primary)">${esc(c.nombre)}</label></div>`;
      const ancho = c.tipo === 'texto' ? ' vr-ancho' : '';
      return `<div class="${ancho.trim()}"><label>${esc(c.nombre)}</label>${celdaTabla(c, k, v, ro)}</div>`;
    }).join('');
    return `<div class="vr-chips">${chips}</div><div class="vr-dia-card"><h3>${d} de ${MESES[S.m]} · ${['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][dow]}</h3><div class="vr-campos">${campos}</div></div>`;
  }

  function pintar() {
    const c = el('vrCont'); if (!c) return;
    const cols = activos(), ro = soloLectura(), est = S.datos.estado || 'borrador';
    const aviso = ro
      ? `<div class="vr-aviso">${est === 'revisado' ? 'Esta hoja ya ha sido revisada por administración.' : 'Hoja enviada a jefatura el ' + (S.datos.enviadoEn ? new Date(S.datos.enviadoEn).toLocaleDateString('es-ES') : '—') + '. Si necesitas corregir algo, pide a administración que la devuelva.'}</div>`
      : (est === 'devuelto' ? '<div class="vr-aviso">Administración te ha devuelto la hoja para que la corrijas. Cuando esté, vuelve a enviarla.</div>' : '');
    const acciones = S.admin
      ? `<div class="vr-acciones"><button type="button" class="button" data-act="revisado">✔ Marcar como revisada</button><button type="button" class="button back-button" data-act="devolver">↩ Devolver al trabajador</button><button type="button" class="button back-button" data-act="excel">⬇ Excel de esta hoja</button></div>`
      : (!ro ? `<div class="vr-acciones"><button type="button" class="button" data-act="enviar">📤 Enviar a jefatura</button></div>` : '');
    c.innerHTML =
      `<div class="vr-barra"><div class="vr-mes"><button type="button" class="vr-flecha" data-mes="-1" aria-label="Mes anterior">‹</button><b>${MESES[S.m]} ${S.a}</b><button type="button" class="vr-flecha" data-mes="1" aria-label="Mes siguiente">›</button></div>` +
      `<span class="vr-chip vr-${est}">${ESTADOS[est] || est}</span><span class="vr-guardado" id="vrGuardado"></span></div>` +
      aviso + `<div class="vr-resumen" id="vrResumen"></div>` + (narrow() ? vistaDia(cols, ro) : vistaTabla(cols, ro)) + acciones;
    pintarTotales();
  }
  function pintarTotales() {
    const cols = activos(), t = totales(S.datos, cols), r = el('vrResumen'); if (!r) return;
    r.innerHTML = cols.filter(c => c.tipo !== 'texto').map(c => `<div class="vr-kpi"><b>${fmt(t[c.id] || 0)}</b><span>${esc(c.nombre)}</span></div>`).join('');
    document.querySelectorAll('#vrCont [data-tot]').forEach(th => { const c = cols.find(x => x.id === th.dataset.tot); th.textContent = c && c.tipo !== 'texto' ? fmt(t[c.id] || 0) : ''; });
  }

  function cambio(e) {
    const i = e.target; if (!i.dataset || !i.dataset.c) return;
    const c = activos().find(x => x.id === i.dataset.c); if (!c) return;
    poner(parseInt(String(i.dataset.d).replace(/\D/g, ''), 10), c, c.tipo === 'check' ? i.checked : i.value);
  }
  async function clic(e) {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.mes) { clearTimeout(temporizador); await guardar(); const m = S.m + Number(b.dataset.mes); S.a += Math.floor(m / 12); S.m = ((m % 12) + 12) % 12; await cargarYPintar(); return; }
    if (b.dataset.ir) { S.dia = Number(b.dataset.ir); pintar(); return; }
    const act = b.dataset.act; if (!act) return;
    clearTimeout(temporizador); await guardar();
    const mes = clave(S.a, S.m), ahora = Date.now();
    try {
      if (act === 'enviar') {
        if (!confirm('¿Enviar la hoja de ' + MESES[S.m] + ' ' + S.a + ' a jefatura?\nDespués no podrás modificarla salvo que administración la devuelva.')) return;
        await refMes(S.uid, mes).update({ estado: 'enviado', enviadoEn: ahora, actualizado: ahora }); S.datos.estado = 'enviado'; S.datos.enviadoEn = ahora;
      } else if (act === 'revisado') {
        await refMes(S.uid, mes).update({ estado: 'revisado', revisadoEn: ahora, actualizado: ahora }); S.datos.estado = 'revisado';
      } else if (act === 'devolver') {
        if (!confirm('¿Devolver la hoja a ' + S.nombre + ' para que la corrija?')) return;
        await refMes(S.uid, mes).update({ estado: 'devuelto', actualizado: ahora }); S.datos.estado = 'devuelto';
      } else if (act === 'excel') { await conceptos(); descargar(libroDe([{ nombre: S.nombre, datos: S.datos }]), 'variables_' + S.nombre + '_' + mes + '.xlsx'); return; }
      await realDb.ref('variablesIdx/' + mes + '/' + S.uid).set({ estado: S.datos.estado, nombre: S.nombre, ts: ahora }).catch(() => {});
      pintar();
    } catch (err) { alert('No se pudo completar la acción: ' + err.message); }
  }

  /* ---------- exportación a Excel (misma disposición que la hoja de papel) ---------- */
  function hojaDe(nombre, datos, cols) {
    const n = nDias(S.a, S.m), t = totales(datos, cols);
    const aoa = [['TRABAJADOR', nombre, '', 'MES', MESES[S.m] + ' ' + S.a], [], ['DIA', ...cols.map(c => c.nombre.toUpperCase())]];
    for (let d = 1; d <= n; d++) {
      const dia = (datos.dias || {})[kDia(d)] || {};
      aoa.push([d, ...cols.map(c => c.tipo === 'check' ? (dia[c.id] ? 'X' : '') : (dia[c.id] == null ? '' : dia[c.id]))]);
    }
    aoa.push(['TOTAL', ...cols.map(c => c.tipo === 'texto' ? '' : (t[c.id] || 0))]);
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{ wch: 8 }, ...cols.map(c => ({ wch: c.tipo === 'texto' ? 28 : 16 }))];
    return ws;
  }
  function libroDe(filas) {
    const cols = activos(), wb = XLSX.utils.book_new(), usados = new Set();
    if (filas.length > 1) {
      const resumen = [['TRABAJADOR', 'ESTADO', ...cols.filter(c => c.tipo !== 'texto').map(c => c.nombre.toUpperCase())]];
      filas.forEach(f => { const t = totales(f.datos, cols); resumen.push([f.nombre, ESTADOS[f.datos.estado] || 'Sin datos', ...cols.filter(c => c.tipo !== 'texto').map(c => t[c.id] || 0)]); });
      const wr = XLSX.utils.aoa_to_sheet(resumen); wr['!cols'] = [{ wch: 28 }, { wch: 22 }, ...cols.map(() => ({ wch: 16 }))];
      XLSX.utils.book_append_sheet(wb, wr, 'RESUMEN'); usados.add('RESUMEN');
    }
    filas.forEach(f => {
      let nom = String(f.nombre).replace(/[\\/?*\[\]:]/g, ' ').slice(0, 28) || 'Hoja', x = nom, i = 2;
      while (usados.has(x.toUpperCase())) x = nom.slice(0, 26) + ' ' + i++;
      usados.add(x.toUpperCase());
      XLSX.utils.book_append_sheet(wb, hojaDe(f.nombre, f.datos, cols), x);
    });
    return wb;
  }
  function descargar(wb, nombre) {
    const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    _descargarLocal(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), nombre);
  }

  /* ---------- administración: listado del mes, revisión y conceptos ---------- */
  let listado = [];
  async function pintarAdmin() {
    css(); crearPantallas();
    const c = el('vaCont'); if (!c) return;
    c.innerHTML = '<p class="txt-muted-sm">Cargando…</p>';
    try {
      await conceptos();
      const us = (await realDb.ref('usuarios').once('value')).val() || {};
      const activosU = Object.entries(us).filter(([, u]) => u && u.estado === 'activo').map(([uid, u]) => ({ uid, nombre: u.nombre || u.email || uid })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
      listado = await Promise.all(activosU.map(async u => ({ ...u, datos: await cargarMes(u.uid, S.a, S.m).catch(() => normalizar(null)) })));
      const cols = activos();
      const filas = listado.map((f, i) => {
        const t = totales(f.datos, cols), est = f.datos.estado || '', tiene = Object.keys(f.datos.dias).length > 0;
        const resumen = tiene ? cols.filter(x => x.tipo !== 'texto' && t[x.id]).map(x => esc(x.nombre) + ': <b>' + fmt(t[x.id]) + '</b>').join(' · ') : 'Sin datos';
        return `<div class="vr-fila"><span class="vr-nom">${esc(f.nombre)}</span><span class="vr-chip ${est ? 'vr-' + est : ''}">${est ? ESTADOS[est] : 'Sin empezar'}</span><span class="vr-tot">${resumen || 'Sin importes'}</span><button type="button" class="button" data-abrir="${i}">Abrir</button></div>`;
      }).join('') || '<p class="txt-muted-sm">No hay usuarios activos.</p>';
      c.innerHTML =
        `<div class="vr-barra"><div class="vr-mes"><button type="button" class="vr-flecha" data-mes="-1" aria-label="Mes anterior">‹</button><b>${MESES[S.m]} ${S.a}</b><button type="button" class="vr-flecha" data-mes="1" aria-label="Mes siguiente">›</button></div>` +
        `<button type="button" class="button" data-act="todo">⬇ Excel del mes (todos)</button></div>` + filas +
        `<details class="plegable" style="margin-top:14px"><summary>⚙️ Conceptos (columnas de la hoja)</summary><div class="plegable-cuerpo" id="vaConceptos"></div></details>`;
      pintarConceptos();
    } catch (e) { c.innerHTML = '<p class="txt-muted-sm">No se pudo cargar el listado.</p>'; console.warn('Variables:', e); }
  }
  async function abrirAdmin() { if (!esAdmin()) return; showScreen('variablesAdminScreen'); await pintarAdmin(); }
  async function clicAdmin(e) {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.mes) { const m = S.m + Number(b.dataset.mes); S.a += Math.floor(m / 12); S.m = ((m % 12) + 12) % 12; await pintarAdmin(); return; }
    if (b.dataset.abrir) { const f = listado[Number(b.dataset.abrir)]; if (f) abrir(f.uid, f.nombre, 'variablesAdminScreen', true); return; }
    if (b.dataset.act === 'todo') { const con = listado.filter(f => Object.keys(f.datos.dias).length); if (!con.length) { alert('Todavía no hay datos de este mes.'); return; } descargar(libroDe(con.map(f => ({ nombre: f.nombre, datos: f.datos }))), 'variables_' + clave(S.a, S.m) + '.xlsx'); return; }
    if (b.dataset.cmov) { moverConcepto(Number(b.dataset.cmov), Number(b.dataset.dir)); return; }
    if (b.dataset.cadd) { anadirConcepto(); return; }
    if (b.dataset.crestab) { restablecerBase(); return; }
    if (b.dataset.cdel) { quitarConcepto(Number(b.dataset.cdel)); return; }
    if (b.dataset.cguardar) { await guardarConceptos(); return; }
  }
  function cambioAdmin(e) {
    const i = e.target, k = i.dataset && i.dataset.cidx; if (k === undefined) return;
    const c = (conceptosCache || [])[Number(k)]; if (!c) return;
    if (i.dataset.cn !== undefined) c.nombre = i.value.trim().slice(0, 40) || c.nombre;
    if (i.dataset.ca !== undefined) c.activo = i.checked;
    if (i.dataset.ct !== undefined && c.tipo !== i.value) {
      if (!confirm('¿Cambiar «' + c.nombre + '» a este tipo? Los datos ya escritos no se borran, pero se interpretan con el tipo nuevo (un número mayor que 0 cuenta como casilla marcada y una casilla marcada cuenta como 1).')) { pintarConceptos(); return; }
      c.tipo = i.value;
    }
  }
  function pintarConceptos() {
    const h = el('vaConceptos'); if (!h) return;
    const lista = conceptosCache || BASE;
    h.innerHTML = '<p class="txt-muted-sm">Cambia el nombre, el tipo (número, casilla o texto) o desactiva una columna. Para cambiar el orden usa las flechas ↑↓: mueven la columna entera. Las columnas desactivadas no se muestran, pero sus datos se conservan.</p>' +
      lista.map((c, i) => `<div class="vr-conc"><button type="button" class="vr-flecha" style="min-width:38px;min-height:38px" data-cmov="${i}" data-dir="-1" aria-label="Subir">↑</button><button type="button" class="vr-flecha" style="min-width:38px;min-height:38px" data-cmov="${i}" data-dir="1" aria-label="Bajar">↓</button>` +
        `<input type="text" maxlength="40" value="${esc(c.nombre)}" data-cidx="${i}" data-cn><select data-cidx="${i}" data-ct aria-label="Tipo de columna" style="min-height:38px"><option value="num"${c.tipo === 'num' ? ' selected' : ''}>Número (horas…)</option><option value="check"${c.tipo === 'check' ? ' selected' : ''}>Casilla (✓)</option><option value="texto"${c.tipo === 'texto' ? ' selected' : ''}>Texto</option></select>` +
        `<label class="vr-chkl" style="display:flex;gap:4px;align-items:center;font-size:.85rem"><input type="checkbox" data-cidx="${i}" data-ca${c.activo === false ? '' : ' checked'}> Activa</label>` +
        (BASE.some(b => b.id === c.id) ? '' : `<button type="button" class="vr-flecha" style="min-width:38px;min-height:38px" data-cdel="${i}" aria-label="Quitar">🗑</button>`) + '</div>').join('') +
      '<div class="vr-acciones"><button type="button" class="button back-button" data-cadd="1">+ Añadir concepto</button><button type="button" class="button back-button" data-crestab="1">Restablecer columnas base</button><button type="button" class="button" data-cguardar="1">Guardar conceptos</button></div>';
  }
  function restablecerBase() {
    if (!confirm('¿Restablecer las columnas base (nombre, tipo y orden originales)? Se conservan las que hayas añadido, al final, y ningún dato se borra. No se guarda hasta que pulses «Guardar conceptos».')) return;
    const propios = (conceptosCache || []).filter(c => !BASE.some(b => b.id === c.id));
    conceptosCache = BASE.map(c => ({ ...c })).concat(propios);
    pintarConceptos();
  }
  function moverConcepto(i, dir) { const l = conceptosCache; const j = i + dir; if (!l || j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; pintarConceptos(); }
  function anadirConcepto() {
    const nombre = (prompt('Nombre del nuevo concepto (por ejemplo, «Pluses»):') || '').trim().slice(0, 40); if (!nombre) return;
    const t = (prompt('Tipo: 1 = número · 2 = casilla (X) · 3 = texto', '1') || '').trim();
    const tipo = t === '2' ? 'check' : t === '3' ? 'texto' : 'num';
    (conceptosCache = conceptosCache || BASE.map(c => ({ ...c }))).push({ id: 'c' + Date.now().toString(36), nombre, tipo }); pintarConceptos();
  }
  function quitarConcepto(i) { if (conceptosCache && !BASE.some(b => b.id === conceptosCache[i].id) && confirm('¿Quitar «' + conceptosCache[i].nombre + '»? Sus datos ya escritos se conservan en la base de datos, pero dejarán de verse.')) { conceptosCache.splice(i, 1); pintarConceptos(); } }
  async function guardarConceptos() {
    try { await realDb.ref('variablesConfig/conceptos').set(conceptosCache.map(c => ({ id: c.id, nombre: c.nombre, tipo: c.tipo, activo: c.activo !== false }))); alert('Conceptos guardados.'); await pintarAdmin(); }
    catch (e) { alert('No se pudo guardar: ' + e.message); }
  }

  /* ---------- fichas de acceso ---------- */
  function fichaMisGestiones(n) {
    const f = typeof window._hubMisGestiones === 'function' ? window._hubMisGestiones('📝', 'Variables', abrirMio) : null;
    if (!f && n < 10) setTimeout(() => fichaMisGestiones(n + 1), 400);
  }
  function fichaAdmin() {
    const g = document.querySelector('#adminScreen .menu-grid'); if (!g || el('variablesAdminBtn')) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'menu-btn'; b.id = 'variablesAdminBtn';
    b.innerHTML = '<span class="icon">📝</span> Variables'; b.addEventListener('click', abrirAdmin); g.appendChild(b);
  }
  window._variables = { abrirMio, abrirAdmin, _totales: totales, _libroDe: libroDe };
  const arrancar = () => { try { css(); crearPantallas(); fichaAdmin(); fichaMisGestiones(0); } catch (e) { console.warn('Variables: no se pudo montar', e); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arrancar); else arrancar();
})();

/* =============================================================================
   VARIABLES · AVISOS
   - Administrador: nº de hojas «enviadas» pendientes de revisar (mes actual y anterior), en el menú y en Administración.
   - Trabajador: en los últimos 5 días del mes y en los 3 primeros del siguiente, si su hoja está sin enviar.
   Lectura mínima: variablesIdx/{mes} (unos bytes) o su propio estado del mes, solo al abrir el menú.
============================================================================= */
(function () {
  const clave = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  const rol = () => localStorage.getItem('usuarioRol');
  const botones = sel => [...document.querySelectorAll(sel)];
  const poner = (b, texto) => { if (!b) return; if (b._texto) b._texto.nodeValue = ' ' + texto; else if (b.lastChild) b.lastChild.nodeValue = ' ' + texto; };
  const fichaPorTexto = (sel, t) => botones(sel).find(b => (b.textContent || '').includes(t));

  async function pendientesAdmin() {
    try {
      const hoy = new Date(), meses = [clave(hoy), clave(new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1))];
      const snaps = await Promise.all(meses.map(m => realDb.ref('variablesIdx/' + m).once('value')));
      return snaps.reduce((n, s) => n + Object.values(s.val() || {}).filter(x => x && x.estado === 'enviado').length, 0);
    } catch (e) { return 0; }
  }
  async function sinEnviar() {
    try {
      const hoy = new Date(), dia = hoy.getDate(), ultimo = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0).getDate();
      const objetivo = dia >= ultimo - 4 ? hoy : (dia <= 3 ? new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1) : null);
      const uid = localStorage.getItem('usuarioUid'); if (!objetivo || !uid) return false;
      const e = (await realDb.ref('variables/' + uid + '/' + clave(objetivo) + '/estado').once('value')).val();
      return e === 'borrador' || e === 'devuelto';            // solo si ya la ha empezado (o se la han devuelto)
    } catch (e) { return false; }
  }

  async function actualizar() {
    const adminTile = fichaPorTexto('#menuGestionGrid .menu-btn', 'Administración');
    if (rol() === 'admin') {
      const n = await pendientesAdmin();
      poner(adminTile, 'Administración' + (n ? ' (' + n + ')' : ''));
      poner(document.getElementById('variablesAdminBtn'), 'Variables' + (n ? ' (' + n + ' por revisar)' : ''));
    } else poner(adminTile, 'Administración');
    const aviso = await sinEnviar();
    poner(fichaPorTexto('#menuGestionGrid .menu-btn', 'Mis gestiones'), 'Mis gestiones' + (aviso ? ' ⚠' : ''));
    poner(fichaPorTexto('#misGestionesScreen .menu-btn', 'Variables'), 'Variables' + (aviso ? ' ⚠ sin enviar' : ''));
  }

  if (typeof window.showScreen === 'function') {
    const mostrar = window.showScreen;
    window.showScreen = function (id) {
      const r = mostrar.apply(this, arguments);
      if (id === 'menuScreen' || id === 'misGestionesScreen' || id === 'adminScreen') setTimeout(actualizar, 300);
      return r;
    };
  }
})();

/* =============================================================================
   Cambios de turno y Planificación: las secciones largas pasan a paneles plegables.
   Recuerdan qué paneles tenías abiertos aunque la pantalla se vuelva a pintar.
============================================================================= */
(function () {
  const clave = t => String(t).replace(/\s*\(\d+\)\s*$/, '').trim();
  function crear(titulo, abierto) {
    const d = document.createElement('details'); d.className = 'plegable'; d.dataset.t = titulo; d.open = !!abierto;
    const s = document.createElement('summary'); s.textContent = titulo;
    const c = document.createElement('div'); c.className = 'plegable-cuerpo'; d.append(s, c);
    return [d, c];
  }
  function observar(idHost, transformar) {
    const host = document.getElementById(idHost); if (!host || host._plg) return; host._plg = true;
    const memoria = new Map();
    const abrirPor = (titulo, defecto) => (memoria.has(clave(titulo)) ? memoria.get(clave(titulo)) : defecto);
    const obs = new MutationObserver(() => { obs.disconnect(); try { transformar(host, abrirPor); } finally { obs.observe(host, { childList: true }); } });
    host.addEventListener('toggle', e => { const d = e.target; if (d.matches && d.matches('details.plegable') && d.dataset.t) memoria.set(clave(d.dataset.t), d.open); }, true);
    obs.observe(host, { childList: true });
    transformar(host, abrirPor);
  }
  // Cambios de turno: cada título .ct-sec con las filas que le siguen
  function porTitulos(host, abrirPor) {
    const hijos = Array.from(host.children);
    if (!hijos.some(n => n.classList.contains('ct-sec'))) return;
    let cuerpo = null;
    hijos.forEach(n => {
      if (n.classList.contains('ct-sec')) {
        const t = n.textContent.trim(), m = /\((\d+)\)/.exec(t);
        const [d, c] = crear(t, abrirPor(t, /^Pedir/.test(t) || (m && Number(m[1]) > 0)));
        host.insertBefore(d, n); n.remove(); cuerpo = c;
      } else if (cuerpo) cuerpo.appendChild(n);
    });
  }
  // Planificación: cada .panel-sec (título + filas)
  function porSecciones(host, abrirPor) {
    Array.from(host.children).forEach(sec => {
      if (!sec.classList.contains('panel-sec')) return;
      const tit = sec.querySelector(':scope > p'); if (!tit) return;
      const t = tit.textContent.trim(), filas = sec.querySelectorAll('p').length - 1;
      const [d, c] = crear(t, abrirPor(t, /vencid/i.test(t) && filas > 0));
      tit.remove(); while (sec.firstChild) c.appendChild(sec.firstChild);
      host.insertBefore(d, sec); sec.remove();
    });
  }
  const montar = () => { try { observar('ctContenido', porTitulos); observar('planificacionResult', porSecciones); } catch (e) { console.warn('Plegables:', e); } };
  const arrancar = () => { montar(); setTimeout(montar, 1500); };          // segunda pasada por si Cambios de turno se monta tarde
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arrancar); else arrancar();
})();

/* ── Pendientes de administración (todas las instalaciones): avisos en el menú, solo sesión de administrador ──
   Escucha consultas filtradas (tamaño mínimo) de cada instalación y pinta la franja «Pendientes de revisar». */
(function () {
  const S = { ok: false, refs: [], insts: {}, chips: [], n: { compras: {}, sugs: {}, cambios: 0, usuarios: 0 } };
  const el = id => document.getElementById(id);
  const esAdmin = () => localStorage.getItem('usuarioRol') === 'admin';
  const activa = () => localStorage.getItem('instalacionActiva');

  function parar() { S.refs.forEach(r => { try { r.off(); } catch (e) {} }); S.refs = []; S.ok = false; S.n = { compras: {}, sugs: {}, cambios: 0, usuarios: 0 }; }
  function escuchar(ref, alContar) {
    S.refs.push(ref);
    ref.on('value', s => { alContar(s); pintar(); }, e => console.warn('Pendientes:', e.message));
  }
  function textoBoton(id, base, n) { const b = el(id); if (b && esAdmin()) { const t = base + (n ? ' (' + n + ')' : ''); if (b.textContent !== t) b.textContent = t; } }

  function lista() {
    const act = activa(), ids = Object.keys(S.insts).sort((a, b) => (b === act) - (a === act)), varias = ids.length > 1, l = [];
    ids.forEach(id => {
      const nom = varias ? ' · ' + (S.insts[id].nombre || id) : '';
      if (S.n.compras[id]) l.push({ k: 'compras', id, n: S.n.compras[id], t: '🛒 Compras por aceptar' + nom, btn: 'menuCompraBtn' });
      if (S.n.sugs[id]) l.push({ k: 'sugs', id, n: S.n.sugs[id], t: '💡 Sugerencias' + nom, btn: 'menuCompraBtn' });
    });
    if (S.n.cambios) l.push({ k: 'cambios', n: S.n.cambios, t: '🔄 Cambios de turno', btn: 'menuCambiosTurnoBtn' });
    if (S.n.usuarios) l.push({ k: 'usuarios', n: S.n.usuarios, t: '👥 Usuarios por aprobar' });
    return l;
  }

  function pintar() {
    const menu = el('menuScreen'); if (!menu) return;
    const act = activa();
    textoBoton('menuCompraBtn', '🛒 Compra y sugerencias', (S.n.compras[act] || 0) + (S.n.sugs[act] || 0));
    textoBoton('menuCambiosTurnoBtn', '🔄 Cambios de turno', S.n.cambios);
    let b = el('adminPendientes');
    S.chips = (esAdmin() && S.ok) ? lista() : [];
    if (!S.chips.length) { if (b) b.style.display = 'none'; return; }
    if (!b) {
      if (!el('adminPendientesCss')) {
        const st = document.createElement('style'); st.id = 'adminPendientesCss';
        st.textContent = '#adminPendientes{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 14px;padding:10px 12px;border-radius:12px;background:var(--bg-card);border:1px solid var(--border,rgba(255,255,255,.12))}' +
          '#adminPendientes strong{flex:1 1 100%;font-size:.9rem}' +
          '.adm-pend-chip{min-height:40px;padding:6px 12px;border-radius:999px;border:1px solid #f0a500;background:rgba(240,165,0,.12);color:var(--text-primary);cursor:pointer;font:inherit}' +
          '.adm-pend-chip b{margin-left:4px;color:#f0a500}';
        document.head.appendChild(st);
      }
      b = document.createElement('div'); b.id = 'adminPendientes';
      const sub = menu.querySelector('.title-sub');
      if (sub) sub.insertAdjacentElement('afterend', b); else menu.insertBefore(b, menu.firstChild.nextSibling);
      b.addEventListener('click', e => {
        const bt = e.target.closest('.adm-pend-chip'); if (!bt) return;
        const c = S.chips[Number(bt.dataset.i)]; if (!c) return;
        if (c.k === 'usuarios') { showScreen('adminUsuariosScreen'); return; }
        if (c.id && c.id !== activa()) {   // otra instalación: se cambia a ella y se abre el apartado al recargar
          sessionStorage.setItem('adminPendIr', c.btn);
          seleccionarInstalacion(c.id, { nombre: (S.insts[c.id] || {}).nombre || c.id }); return;
        }
        const btn = el(c.btn); if (btn) btn.click();
      });
    }
    b.style.display = '';
    b.innerHTML = '<strong>Pendientes de revisar</strong>' +
      S.chips.map((c, i) => '<button type="button" class="adm-pend-chip" data-i="' + i + '">' + c.t + ' <b>' + c.n + '</b></button>').join('');
  }

  function irPendiente() {
    const id = sessionStorage.getItem('adminPendIr'); if (!id) return;
    sessionStorage.removeItem('adminPendIr');
    setTimeout(() => { const b = el(id); if (b) b.click(); }, 500);
  }

  async function iniciar() {
    const act = activa();
    if (!esAdmin() || typeof realDb === 'undefined' || !act || act === 'default') { parar(); pintar(); return; }
    irPendiente();
    if (S.ok) { pintar(); return; }
    S.ok = true;
    try { S.insts = (await realDb.ref('instalacionesMeta').once('value')).val() || {}; } catch (e) { S.insts = {}; }
    if (!S.ok) return;   // se cerró sesión mientras se leía
    if (!S.insts[act]) S.insts[act] = { nombre: act };
    Object.keys(S.insts).forEach(id => {
      escuchar(realDb.ref(`compra/${id}/compra`).orderByChild('estado').equalTo('solicitada'), s => { S.n.compras[id] = s.numChildren(); });
      escuchar(realDb.ref(`sugerencias/${id}`).limitToLast(50), s => { let n = 0; s.forEach(c => { if (!(c.val() || {}).revisada) n++; }); S.n.sugs[id] = n; });
    });
    escuchar(realDb.ref('cambiosTurno').orderByChild('estado').equalTo('pendiente_admin'), s => { S.n.cambios = s.numChildren(); });
    escuchar(realDb.ref('usuarios').orderByChild('estado').equalTo('pendiente'), s => { S.n.usuarios = s.numChildren(); });
  }

  const _sc = window.showScreen;
  window.showScreen = function (id) {
    const r = _sc.apply(this, arguments);
    if (id === 'menuScreen') iniciar(); else if (id === 'mainScreen') { parar(); pintar(); }
    return r;
  };
})();;