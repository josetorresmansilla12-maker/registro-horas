"use strict";

// ---------- Storage genérico ----------

function rhLoadList(key) {
  try {
    var raw = localStorage.getItem(key);
    if (!raw) return [];
    var parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    console.error("No se pudieron leer los datos guardados:", e);
    return [];
  }
}

function rhSaveList(key, list) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
    rhInvalidarCache();
    if (typeof rhSyncAlGuardar === "function") rhSyncAlGuardar(key);
    return true;
  } catch (e) {
    console.error("Error al guardar:", e);
    if (e && e.name === "QuotaExceededError") {
      alert('El almacenamiento del navegador está lleno. Usa "Exportar a Excel" para respaldar tus datos.');
    } else {
      alert("Ocurrió un error al guardar los datos.");
    }
    return false;
  }
}

// ---------- Caché de lectura ----------
//
// Las estadísticas consultan cientos de días y cada consulta por fecha volvía
// a leer y parsear todo el localStorage. Se guarda una copia ya parseada que
// se invalida con cada escritura (o si otra pestaña cambia los datos). Solo
// la usan las consultas de lectura; rhLoadRegistros() etc. siguen devolviendo
// una lista nueva que se puede modificar sin riesgo.

var rhCacheVersion = 0;
var rhCache = {};

function rhInvalidarCache() {
  rhCacheVersion++;
}

window.addEventListener("storage", rhInvalidarCache);

function rhCachedList(key) {
  var c = rhCache[key];
  if (!c || c.version !== rhCacheVersion) {
    c = { version: rhCacheVersion, list: rhLoadList(key) };
    rhCache[key] = c;
  }
  return c;
}

// ---------- Registros diarios ----------

function rhLoadRegistros() {
  return rhLoadList(RH_REGISTROS_KEY);
}

function rhSaveRegistros(list) {
  return rhSaveList(RH_REGISTROS_KEY, list);
}

function rhGetRegistroByFecha(fecha) {
  var c = rhCachedList(RH_REGISTROS_KEY);
  if (!c.porFecha) {
    c.porFecha = {};
    c.list.forEach(function (r) {
      if (!c.porFecha[r.fecha]) c.porFecha[r.fecha] = r;
    });
  }
  return c.porFecha[fecha] || null;
}

// Crea o reemplaza el registro de una fecha (una sola entrada por día).
function rhUpsertRegistro(registro) {
  var list = rhLoadRegistros();
  var idx = list.findIndex(function (r) { return r.fecha === registro.fecha; });
  if (idx === -1) {
    registro.id = registro.id || rhUid();
    list.push(registro);
  } else {
    registro.id = list[idx].id;
    list[idx] = registro;
  }
  list.sort(function (a, b) { return rhCompareISO(a.fecha, b.fecha); });
  rhSaveRegistros(list);
  return registro;
}

function rhDeleteRegistro(id) {
  var list = rhLoadRegistros();
  var item = list.find(function (r) { return r.id === id; });
  if (item) rhPapeleraAgregar("registro", item);
  rhSaveRegistros(list.filter(function (r) { return r.id !== id; }));
}

// ---------- Licencias / ausencias justificadas ----------

function rhLoadLicencias() {
  return rhLoadList(RH_LICENCIAS_KEY);
}

function rhSaveLicencias(list) {
  return rhSaveList(RH_LICENCIAS_KEY, list);
}

function rhUpsertLicencia(licencia) {
  var list = rhLoadLicencias();
  var idx = list.findIndex(function (l) { return l.id === licencia.id; });
  if (idx === -1) {
    licencia.id = licencia.id || rhUid();
    list.push(licencia);
  } else {
    list[idx] = licencia;
  }
  list.sort(function (a, b) { return rhCompareISO(a.fechaInicio, b.fechaInicio); });
  rhSaveLicencias(list);
  return licencia;
}

function rhDeleteLicencia(id) {
  var list = rhLoadLicencias();
  var item = list.find(function (l) { return l.id === id; });
  if (item) rhPapeleraAgregar("licencia", item);
  rhSaveLicencias(list.filter(function (l) { return l.id !== id; }));
}

// Si dos períodos se cruzan (ej. un feriado dentro de una semana de
// vacaciones), manda el más corto: es el que describe mejor ese día.
function rhLicenciaForDate(iso) {
  var encontradas = rhCachedList(RH_LICENCIAS_KEY).list.filter(function (l) {
    return rhIsDateInRange(iso, l.fechaInicio, l.fechaFin);
  });
  if (encontradas.length < 2) return encontradas[0] || null;
  function largo(l) { return rhParseISO(l.fechaFin) - rhParseISO(l.fechaInicio); }
  return encontradas.reduce(function (a, b) { return largo(b) < largo(a) ? b : a; });
}

function rhTipoLicenciaLabel(tipo) {
  var t = RH_TIPOS_LICENCIA.find(function (x) { return x.id === tipo; });
  return t ? t.label : "Otro";
}

// Por defecto una licencia/feriado ajusta la meta (no cuenta como
// incumplimiento). El campo es explícitamente `false` solo cuando la
// jefatura decide que ese día sí debe cumplirse igual.
function rhLicenciaAjustaMeta(licencia) {
  return !!licencia && licencia.ajustaMeta !== false;
}

// Un día laboral queda excluido de la meta (no suma ni resta al balance)
// cuando lo cubre una licencia/feriado que ajusta meta, o cuando se registró
// como "no convocado" (la oficina pidió no asistir). Centraliza esa decisión
// para que balance, meta ajustada y estadísticas coincidan siempre.
function rhDiaAjustaMeta(iso) {
  var licencia = rhLicenciaForDate(iso);
  if (licencia && rhLicenciaAjustaMeta(licencia)) return true;
  return rhRegistroExcluyeMeta(rhGetRegistroByFecha(iso));
}

// Etiqueta de "por qué este día no tiene horas": el estado del registro
// (ej. "Aún no contratado", o un "No convocado" antiguo de un solo día) si
// existe; si no, la licencia que cubre esa fecha (feriado, no convocado,
// licencia médica, etc.) — pero solo en días laborales, para que un fin de
// semana que quede dentro de un rango de licencia (por comodidad al elegir
// las fechas) no se muestre como "No convocado"/"Feriado" sin necesidad,
// ya que de por sí no era un día que tocara trabajar. "" si no aplica nada.
// Si ese día igual tiene horas trabajadas, no se rotula como "No convocado"
// o licencia (sería contradictorio en un informe); un feriado trabajado sí
// conserva su rótulo.
function rhEstadoOLicenciaLabel(iso) {
  var registro = rhGetRegistroByFecha(iso);
  var estadoLabel = rhRegistroEstadoLabel(registro);
  if (estadoLabel) return estadoLabel;
  var config = rhLoadConfig();
  var esLaboral = config.diasLaborales.indexOf(rhParseISO(iso).getDay()) !== -1;
  if (!esLaboral) return "";
  var licencia = rhLicenciaForDate(iso);
  if (!licencia) return "";
  if (rhRegistroMinutes(registro) > 0) return licencia.tipo === "feriado" ? "Feriado" : "";
  return rhTipoLicenciaLabel(licencia.tipo);
}

// Texto de las jornadas de un día para tablas/informes: los horarios si hubo
// horas trabajadas; si no, el motivo (feriado, "no convocado", licencia…) en
// vez de un simple "—".
function rhFormatJornadasDia(iso) {
  var registro = rhGetRegistroByFecha(iso);
  if (rhRegistroMinutes(registro) > 0) return rhFormatJornadasRegistro(registro);
  return rhEstadoOLicenciaLabel(iso) || rhFormatJornadasRegistro(registro);
}

// ---------- Proyectos / funciones asignadas ----------

function rhLoadProyectos() {
  return rhLoadList(RH_PROYECTOS_KEY);
}

function rhSaveProyectos(list) {
  return rhSaveList(RH_PROYECTOS_KEY, list);
}

function rhUpsertProyecto(proyecto) {
  var list = rhLoadProyectos();
  var idx = list.findIndex(function (p) { return p.id === proyecto.id; });
  if (idx === -1) {
    proyecto.id = proyecto.id || rhUid();
    list.push(proyecto);
  } else {
    list[idx] = proyecto;
  }
  list.sort(function (a, b) { return rhCompareISO(b.fecha, a.fecha); });
  rhSaveProyectos(list);
  return proyecto;
}

function rhDeleteProyecto(id) {
  var list = rhLoadProyectos();
  var item = list.find(function (p) { return p.id === id; });
  if (item) rhPapeleraAgregar("proyecto", item);
  rhSaveProyectos(list.filter(function (p) { return p.id !== id; }));
}

// ---------- Configuración ----------

// Devuelve la configuración (cacheada hasta la próxima escritura): tratarla
// como solo lectura; para cambiarla, armar un objeto nuevo y rhSaveConfig.
var rhConfigCache = null;

function rhLoadConfig() {
  if (rhConfigCache && rhConfigCache.version === rhCacheVersion) return rhConfigCache.config;
  var merged;
  try {
    var raw = localStorage.getItem(RH_CONFIG_KEY);
    var parsed = raw ? JSON.parse(raw) : {};
    merged = Object.assign({}, RH_CONFIG_DEFAULT, parsed);
    merged.horarioBase = Object.assign(
      {},
      RH_CONFIG_DEFAULT.horarioBase,
      parsed.horarioBase || {}
    );
    merged.horarioBase.bloque1 = Object.assign({}, RH_CONFIG_DEFAULT.horarioBase.bloque1, (parsed.horarioBase || {}).bloque1 || {});
    merged.horarioBase.bloque2 = Object.assign({}, RH_CONFIG_DEFAULT.horarioBase.bloque2, (parsed.horarioBase || {}).bloque2 || {});
    merged.diasLaborales = Array.isArray(parsed.diasLaborales) ? parsed.diasLaborales : RH_CONFIG_DEFAULT.diasLaborales.slice();
    merged.contratoCambios = Array.isArray(parsed.contratoCambios) ? parsed.contratoCambios : [];
    merged.actividades = Array.isArray(parsed.actividades)
      ? rhNormalizarActividades(parsed.actividades)
      : RH_ACTIVIDADES_DEFAULT.slice();
  } catch (e) {
    console.error("No se pudo leer la configuración:", e);
    merged = Object.assign({}, RH_CONFIG_DEFAULT, { actividades: RH_ACTIVIDADES_DEFAULT.slice() });
  }
  rhConfigCache = { version: rhCacheVersion, config: merged };
  return merged;
}

function rhSaveConfig(config) {
  try {
    localStorage.setItem(RH_CONFIG_KEY, JSON.stringify(config));
    rhInvalidarCache();
    if (typeof rhSyncAlGuardar === "function") rhSyncAlGuardar(RH_CONFIG_KEY);
    return true;
  } catch (e) {
    console.error("Error al guardar configuración:", e);
    alert("Ocurrió un error al guardar la configuración.");
    return false;
  }
}

// Jornadas del horario normal (mañana, tarde y día completo) con su duración:
// sirven para ocupar horas libres y para decir cuántos días libres alcanzan.
function rhJornadasNorma(config) {
  config = config || rhLoadConfig();
  var b1 = config.horarioBase.bloque1;
  var b2 = config.horarioBase.bloque2;
  var m1 = rhBlockMinutes(b1);
  var m2 = rhBlockMinutes(b2);
  return {
    manana: { id: "manana", nombre: "Mañana", horario: rhFormatBloque(b1), minutos: m1 },
    tarde: { id: "tarde", nombre: "Tarde", horario: rhFormatBloque(b2), minutos: m2 },
    completa: { id: "completa", nombre: "Día completo", horario: rhFormatBloque(b1) + " y " + rhFormatBloque(b2), minutos: m1 + m2 }
  };
}

// Fecha desde la que se cuentan horas esperadas (inicio de tu contrato / del
// seguimiento): la configurada a mano, o si no existe, la del registro más
// antiguo, o si tampoco hay, hoy. Se busca el más antiguo en vez de tomar el
// primero de la lista porque una importación puede dejarla desordenada.
function rhBalanceStartDate() {
  var config = rhLoadConfig();
  if (config.fechaInicioBalance) return config.fechaInicioBalance;
  var c = rhCachedList(RH_REGISTROS_KEY);
  if (c.inicio === undefined) {
    c.inicio = c.list.reduce(function (min, r) {
      return !min || rhCompareISO(r.fecha, min) < 0 ? r.fecha : min;
    }, null);
  }
  return c.inicio || rhTodayISO();
}

// ---------- Cálculo de horas esperadas / trabajadas ----------
//
// Una sola regla, día por día, para todas las vistas (cuota del mes, balance,
// semanas, informe), así los números siempre coinciden entre sí:
//  - Cada día hábil "espera" la meta diaria = horas semanales ÷ días
//    laborales por semana (con tu contrato: 20 h ÷ 5 = 4 h).
//  - No se espera nada en días no laborales (sábado/domingo), en días
//    cubiertos por un feriado, "no convocado" o licencia que ajusta la meta,
//    en días "aún no contratado", ni antes del inicio del seguimiento.
//  - Toda hora trabajada suma, sin importar el día.
//  - Un día libre (pagado con horas a favor) no se espera, y en cambio se
//    descuentan del saldo las horas libres ocupadas ese día.
//  - Un día de enfermedad tampoco se espera; sus horas se descuentan del
//    saldo solo si la jefatura te las descuenta (si no, o si está por
//    confirmar, no se descuenta nada).
// La meta de un mes es la suma de lo esperado en sus días: un mes con 22 días
// hábiles pide 88 h y uno con 21 pide 84 h (antes era un 86,67 h fijo).

// Horas semanales del contrato vigentes en una fecha: las de base, o las del
// último cambio de contrato que ya regía ese día. Así, si el contrato sube de
// 20 h a 22 h desde cierta fecha, los meses anteriores no se recalculan.
function rhHorasSemanalesEn(iso, config) {
  config = config || rhLoadConfig();
  var horas = Number(config.metaSemanal) || 0;
  var desde = "";
  (config.contratoCambios || []).forEach(function (c) {
    if (!c || !c.desde || rhCompareISO(c.desde, iso) > 0) return;
    if (rhCompareISO(c.desde, desde) >= 0) {
      desde = c.desde;
      horas = Number(c.horasSemanales) || 0;
    }
  });
  return horas;
}

// Horas por día hábil (en minutos) vigentes en una fecha (hoy si no se indica).
function rhMetaDiariaMinutos(config, iso) {
  var diasPorSemana = config.diasLaborales.length || 5;
  return rhHoursToMinutes(rhHorasSemanalesEn(iso || rhTodayISO(), config)) / diasPorSemana;
}

function rhEsDiaLaboral(iso, config) {
  return (config || rhLoadConfig()).diasLaborales.indexOf(rhParseISO(iso).getDay()) !== -1;
}

// Minutos que se esperaba trabajar en un día puntual (0 si no correspondía).
function rhMinutosEsperadosDia(iso, config) {
  config = config || rhLoadConfig();
  if (!rhEsDiaLaboral(iso, config)) return 0;
  if (rhCompareISO(iso, rhBalanceStartDate()) < 0) return 0;
  if (rhDiaAjustaMeta(iso)) return 0;
  return rhMetaDiariaMinutos(config, iso);
}

// Meta (minutos esperados) de un rango completo, incluidos los días futuros.
function rhMetaEnRango(start, end) {
  var config = rhLoadConfig();
  return rhDaysBetweenInclusive(start, end).reduce(function (sum, iso) {
    return sum + rhMinutosEsperadosDia(iso, config);
  }, 0);
}

function rhMetaSemanalAjustada(fechaIso) {
  var range = rhWeekRange(fechaIso);
  return rhMetaEnRango(range.start, range.end);
}

function rhMetaMensualAjustada(mesIso) {
  var range = rhMonthRange(mesIso);
  return rhMetaEnRango(range.start, range.end);
}

// Minutos trabajados en un rango de fechas (según los registros existentes).
function rhWorkedMinutesInRange(start, end) {
  var total = 0;
  rhCachedList(RH_REGISTROS_KEY).list.forEach(function (r) {
    if (rhIsDateInRange(r.fecha, start, end)) total += rhRegistroMinutes(r);
  });
  return total;
}

// Balance de un período (horas trabajadas − horas esperadas − horas libres
// ocupadas) contado solo hasta hoy: lo que aún no pasa todavía no se debe
// (un día libre agendado para más adelante se descuenta cuando llegue). Hoy
// se cuenta como esperado solo si ya tiene horas registradas, para no figurar
// "debiendo" la jornada que está en curso.
function rhBalancePeriodo(start, end, config) {
  config = config || rhLoadConfig();
  var today = rhTodayISO();
  var inicio = rhBalanceStartDate();
  var desde = rhCompareISO(start, inicio) < 0 ? inicio : start;
  var hasta = rhCompareISO(end, today) < 0 ? end : today;
  var res = {
    esperadoMin: 0, trabajadoMin: 0, libresMin: 0, diasLibres: 0,
    enfermoMin: 0, diasEnfermo: 0, pendienteMin: 0, diasPendientes: 0, sinDescuentoDias: 0,
    balanceMin: 0, desde: desde, hasta: hasta
  };
  if (rhCompareISO(desde, hasta) > 0) return res;

  rhDaysBetweenInclusive(desde, hasta).forEach(function (iso) {
    var registro = rhGetRegistroByFecha(iso);
    var trabajado = rhRegistroMinutes(registro);
    var libre = rhDiaLibreMinutos(registro);
    res.trabajadoMin += trabajado;
    if (libre > 0) {
      res.libresMin += libre;
      res.diasLibres++;
    }
    var enf = rhEnfermo(registro);
    if (enf && enf.cobro === "descuenta") {
      res.enfermoMin += Number(enf.minutos) || 0;
      res.diasEnfermo++;
    } else if (enf && enf.cobro === "pendiente") {
      res.pendienteMin += Number(enf.minutos) || 0;
      res.diasPendientes++;
    } else if (enf) {
      res.sinDescuentoDias++;
    }
    if (iso === today && trabajado === 0) return;
    res.esperadoMin += rhMinutosEsperadosDia(iso, config);
  });
  res.descuentosMin = res.libresMin + res.enfermoMin;
  res.balanceMin = res.trabajadoMin - res.esperadoMin - res.descuentosMin;
  return res;
}

function rhBalanceMes(mesIso) {
  var range = rhMonthRange(mesIso);
  return rhBalancePeriodo(range.start, range.end);
}

// Balance acumulado: desde el inicio del seguimiento hasta hoy. Es igual a la
// suma de los balances de cada mes.
// `config` (opcional) permite calcular con otra configuración sin guardarla,
// por ejemplo para mostrar cómo quedaría el saldo con otro contrato.
function rhCalcularBalance(config) {
  return rhBalancePeriodo(rhBalanceStartDate(), rhTodayISO(), config);
}

// Cuenta los días hábiles (dentro de un rango) cubiertos por una licencia,
// feriado o "no convocado" (por licencia, o por un registro suelto de antes de
// que "no convocado" se pudiera marcar por rango de fechas).
function rhContarDiasEspeciales(start, end) {
  var config = rhLoadConfig();
  var feriados = 0;
  var noConvocados = 0;
  var licencias = 0;
  rhDaysBetweenInclusive(start, end).forEach(function (iso) {
    if (!rhEsDiaLaboral(iso, config)) return;
    var l = rhLicenciaForDate(iso);
    if (l) {
      if (l.tipo === "feriado") feriados++;
      else if (l.tipo === "no_convocado") noConvocados++;
      else licencias++;
      return;
    }
    if (rhRegistroEsNoConvocado(rhGetRegistroByFecha(iso))) noConvocados++;
  });
  return { feriados: feriados, noConvocados: noConvocados, licencias: licencias, total: feriados + noConvocados + licencias };
}

// ---------- Estado de cada día (tablas, calendario e informe) ----------
//
// `clave` agrupa el estado para colores y conteos; `rojo` marca los días que
// en un calendario irían en rojo (fines de semana y feriados).
function rhEstadoDia(iso, config, today) {
  config = config || rhLoadConfig();
  today = today || rhTodayISO();
  var registro = rhGetRegistroByFecha(iso);
  var minutos = rhRegistroMinutes(registro);
  var laboral = rhEsDiaLaboral(iso, config);
  var licencia = rhLicenciaForDate(iso);
  var esFeriado = !!(licencia && licencia.tipo === "feriado");
  var esNoConvocado = !!(licencia && licencia.tipo === "no_convocado") || rhRegistroEsNoConvocado(registro);
  var dow = rhParseISO(iso).getDay();

  var e = {
    iso: iso,
    registro: registro,
    minutos: minutos,
    laboral: laboral,
    licencia: licencia,
    rojo: !laboral || esFeriado,
    feriado: esFeriado,
    conflicto: false,
    clave: "",
    label: ""
  };

  e.libre = rhDiaLibre(registro);
  e.enfermo = rhEnfermo(registro);

  if (registro && registro.estado === RH_ESTADO_NO_CONTRATADO) {
    e.clave = "sin_contrato"; e.label = "Aún no contratado";
  } else if (minutos > 0) {
    // Cualquier día trabajado cuenta como cumplido, sin importar las horas.
    e.clave = "cumplido"; e.label = "Cumplido";
    e.conflicto = !!(laboral && licencia && !esFeriado && rhLicenciaAjustaMeta(licencia));
  } else if (e.enfermo) {
    e.clave = "enfermo"; e.label = "Enfermo";
  } else if (e.libre) {
    e.clave = "dia_libre"; e.label = rhDiaLibreNombre(e.libre);
  } else if (esFeriado) {
    e.clave = "feriado"; e.label = "Feriado";
  } else if (!laboral) {
    e.clave = "no_laboral"; e.label = dow === 0 || dow === 6 ? "Fin de semana" : "No laboral";
  } else if (esNoConvocado) {
    e.clave = "no_convocado"; e.label = "No convocado";
  } else if (licencia) {
    e.clave = "licencia"; e.label = rhTipoLicenciaLabel(licencia.tipo);
  } else if (rhCompareISO(iso, rhBalanceStartDate()) < 0) {
    e.clave = "fuera"; e.label = "—";
  } else if (rhCompareISO(iso, today) > 0) {
    e.clave = "futuro"; e.label = "Próximo";
  } else if (iso === today) {
    e.clave = "hoy"; e.label = "Hoy";
  } else {
    e.clave = "sin_registro"; e.label = "Sin registro";
  }
  return e;
}

// Clases CSS de la fila de un día en las tablas: fines de semana y feriados en
// rojo (como en un calendario) y "no convocado"/licencias en ámbar.
function rhClaseFilaDia(estado) {
  var clases = [];
  if (estado.rojo) clases.push("dia-rojo");
  if (estado.feriado) clases.push("fila-feriado");
  else if (estado.clave === "no_convocado") clases.push("fila-no-convocado");
  else if (estado.clave === "licencia") clases.push("fila-licencia");
  else if (estado.clave === "dia_libre") clases.push("fila-dia-libre");
  else if (estado.clave === "enfermo") clases.push("fila-enfermo");
  return clases.join(" ");
}

// ---------- Días libres (horas a favor ocupadas) ----------

// Registros con horas libres ocupadas, de más antiguo a más nuevo (todos, o
// solo los de un rango).
function rhDiasLibresLista(start, end) {
  return rhCachedList(RH_REGISTROS_KEY).list.filter(function (r) {
    return rhDiaLibre(r) && (!start || rhIsDateInRange(r.fecha, start, end));
  }).sort(function (a, b) { return rhCompareISO(a.fecha, b.fecha); });
}

// Saldo para ocupar días libres: el saldo total hasta hoy, menos lo ya
// agendado para días que todavía no llegan.
function rhSaldoParaLibres() {
  var b = rhCalcularBalance();
  var hoy = rhTodayISO();
  var agendados = rhDiasLibresLista().filter(function (r) { return rhCompareISO(r.fecha, hoy) > 0; });
  var agendadoMin = agendados.reduce(function (s, r) { return s + rhDiaLibreMinutos(r); }, 0);
  // Días de enfermedad futuros que ya sabes que te descuentan.
  rhCachedList(RH_REGISTROS_KEY).list.forEach(function (r) {
    if (rhCompareISO(r.fecha, hoy) > 0) agendadoMin += rhEnfermoDescuentoMin(r);
  });
  return {
    saldoMin: b.balanceMin,
    agendados: agendados,
    agendadoMin: agendadoMin,
    disponibleMin: b.balanceMin - agendadoMin
  };
}

// Pone o quita horas libres en varios días de una vez (una sola escritura).
// `cambios`: [{ fecha, diaLibre }] con diaLibre = { jornada, minutos, motivo }
// o null para quitarlo. Un día que solo existía por su día libre se elimina.
function rhGuardarDiasLibres(cambios) {
  var list = rhLoadRegistros();
  cambios.forEach(function (c) {
    var idx = list.findIndex(function (r) { return r && r.fecha === c.fecha; });
    var r = idx === -1 ? null : list[idx];
    if (c.diaLibre) {
      if (r) {
        list[idx] = Object.assign({}, r, { diaLibre: c.diaLibre });
        delete list[idx].enfermo;
      } else {
        list.push({ id: rhUid(), fecha: c.fecha, bloques: [], nota: "", diaLibre: c.diaLibre });
      }
      return;
    }
    if (!r) return;
    var sin = Object.assign({}, r);
    delete sin.diaLibre;
    list[idx] = rhRegistroVacio(sin) ? null : sin;
  });
  list = list.filter(Boolean).sort(function (a, b) { return rhCompareISO(a.fecha, b.fecha); });
  return rhSaveRegistros(list);
}

// Un registro sin horarios, nota, actividades, estado, día libre ni enfermedad
// ya no aporta nada y se puede eliminar.
function rhRegistroVacio(r) {
  return rhRegistroBloques(r).length === 0 && !(r.nota || "").trim() && rhRegistroActividades(r).length === 0 &&
    !r.estado && !rhDiaLibre(r) && !rhEnfermo(r);
}

// Marca o quita días de enfermedad en varios días de una vez (una sola
// escritura). `cambios`: [{ fecha, enfermo }] con enfermo = { cobro, jornada,
// minutos, motivo } o null para quitarlo. Un día de enfermedad no puede ser
// a la vez día libre: si lo era, se reemplaza.
function rhGuardarEnfermos(cambios) {
  var list = rhLoadRegistros();
  cambios.forEach(function (c) {
    var idx = list.findIndex(function (r) { return r && r.fecha === c.fecha; });
    var r = idx === -1 ? null : list[idx];
    if (c.enfermo) {
      if (r) {
        var nuevo = Object.assign({}, r, { enfermo: c.enfermo });
        delete nuevo.diaLibre;
        list[idx] = nuevo;
      } else {
        list.push({ id: rhUid(), fecha: c.fecha, bloques: [], nota: "", enfermo: c.enfermo });
      }
      return;
    }
    if (!r) return;
    var sin = Object.assign({}, r);
    delete sin.enfermo;
    list[idx] = rhRegistroVacio(sin) ? null : sin;
  });
  list = list.filter(Boolean).sort(function (a, b) { return rhCompareISO(a.fecha, b.fecha); });
  return rhSaveRegistros(list);
}

// Días de enfermedad (todos o los de un rango), de más antiguo a más nuevo.
function rhDiasEnfermoLista(start, end) {
  return rhCachedList(RH_REGISTROS_KEY).list.filter(function (r) {
    return rhEnfermo(r) && (!start || rhIsDateInRange(r.fecha, start, end));
  }).sort(function (a, b) { return rhCompareISO(a.fecha, b.fecha); });
}

// Días de un rango que conviene revisar:
//  - feriados nacionales en día hábil que aún no están marcados,
//  - días con horas dentro de un período "no convocado"/licencia (ese día no
//    debería tener horas, o el período no debería incluirlo),
//  - días hábiles ya pasados sin ningún registro ni justificación.
function rhDiasPorRevisar(start, end) {
  var config = rhLoadConfig();
  var today = rhTodayISO();
  var inicio = rhBalanceStartDate();
  var items = [];
  rhDaysBetweenInclusive(start, end).forEach(function (iso) {
    if (rhCompareISO(iso, inicio) < 0) return;
    var e = rhEstadoDia(iso, config, today);
    var nombreFeriado = RH_FERIADOS_CHILE[iso];
    if (nombreFeriado && e.laboral && !rhDiaAjustaMeta(iso)) {
      items.push({ tipo: "feriado", iso: iso, nombre: nombreFeriado });
    } else if (e.conflicto) {
      items.push({ tipo: "conflicto", iso: iso, minutos: e.minutos, licencia: e.licencia });
    } else if (e.clave === "sin_registro" && !e.registro) {
      items.push({ tipo: "sin_registro", iso: iso });
    } else if (e.enfermo && e.enfermo.cobro === "pendiente") {
      items.push({ tipo: "enfermo_pendiente", iso: iso, enfermo: e.enfermo });
    }
  });
  return items;
}

// ---------- Papelera (registros/licencias/proyectos eliminados) ----------
//
// Nada se borra directo: rhDeleteRegistro/Licencia/Proyecto guardan una copia
// acá antes de eliminar, para poder deshacer un borrado por error. Se
// purgan solas pasados RH_PAPELERA_DIAS días.

function rhLoadPapelera() {
  return rhLoadList(RH_PAPELERA_KEY);
}

function rhSavePapelera(list) {
  return rhSaveList(RH_PAPELERA_KEY, list);
}

function rhPapeleraAgregar(tipo, item) {
  var list = rhLoadPapelera();
  list.unshift({ id: rhUid(), tipo: tipo, item: item, eliminadoEn: Date.now() });
  rhSavePapelera(list);
}

function rhPapeleraAgregarMuchos(tipo, items) {
  if (!items || items.length === 0) return;
  var list = rhLoadPapelera();
  var nuevos = items.map(function (item) {
    return { id: rhUid(), tipo: tipo, item: item, eliminadoEn: Date.now() };
  });
  rhSavePapelera(nuevos.concat(list));
}

// Elimina de la papelera lo que ya pasó su fecha de vencimiento. Se llama al
// iniciar la app; devuelve cuántos se purgaron.
function rhPapeleraPurgarVencidos() {
  var limite = Date.now() - RH_PAPELERA_DIAS * 24 * 60 * 60 * 1000;
  var list = rhLoadPapelera();
  var vigentes = list.filter(function (e) { return e.eliminadoEn >= limite; });
  if (vigentes.length !== list.length) rhSavePapelera(vigentes);
  return list.length - vigentes.length;
}

function rhPapeleraVenceEn(entry) {
  var vencePor = entry.eliminadoEn + RH_PAPELERA_DIAS * 24 * 60 * 60 * 1000;
  var diasRestantes = Math.ceil((vencePor - Date.now()) / (24 * 60 * 60 * 1000));
  return Math.max(0, diasRestantes);
}

// Un registro (jornada) es único por fecha: si ya existe uno para la fecha
// del que se quiere restaurar, restaurar lo reemplazaría en silencio.
function rhPapeleraTieneConflicto(entry) {
  if (entry.tipo !== "registro") return false;
  return !!rhGetRegistroByFecha(entry.item.fecha);
}

function rhPapeleraRestaurar(papelId) {
  var list = rhLoadPapelera();
  var entry = list.find(function (e) { return e.id === papelId; });
  if (!entry) return false;

  if (entry.tipo === "registro") {
    var restaurado = Object.assign({}, entry.item);
    delete restaurado.id; // rhUpsertRegistro asigna uno nuevo si hace falta
    rhUpsertRegistro(restaurado);
  } else if (entry.tipo === "licencia") {
    rhUpsertLicencia(Object.assign({}, entry.item));
  } else if (entry.tipo === "proyecto") {
    rhUpsertProyecto(Object.assign({}, entry.item));
  }

  rhSavePapelera(list.filter(function (e) { return e.id !== papelId; }));
  return true;
}

function rhPapeleraEliminarDefinitivo(papelId) {
  rhSavePapelera(rhLoadPapelera().filter(function (e) { return e.id !== papelId; }));
}

function rhPapeleraVaciar() {
  rhSavePapelera([]);
}
