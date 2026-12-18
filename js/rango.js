"use strict";

// ---------- Marcar varios días a la vez ----------
//
// Un extra para las pocas veces en que hay que marcar un período completo
// (ej. una semana libre, de vacaciones o con licencia) sin ir día por día.
// Lo que ya tiene su propia ventana (horas libres y enfermedad) se abre ahí
// con las fechas puestas; lo demás se guarda directo desde aquí, con un botón
// "Deshacer" por si te equivocas. Los sábados y domingos (y los días que no
// trabajas según la configuración) se saltan solos.

var RH_RANGO_MAX_DIAS = 366;

var RH_RANGO_OPCIONES = [
  { id: "libre", nombre: "🌴 Libre", desc: "Con tus horas a favor" },
  { id: "enfermo", nombre: "🤒 Enfermo", desc: "Anotas si te las descuentan" },
  { id: "vacaciones", nombre: "🏖️ Vacaciones", desc: "No descuenta horas", licencia: true },
  { id: "medica", nombre: "🩺 Licencia médica", desc: "No descuenta horas", licencia: true },
  { id: "permiso", nombre: "📝 Permiso especial", desc: "No descuenta horas", licencia: true },
  { id: "feriado", nombre: "📅 Feriado", desc: "No descuenta horas", licencia: true },
  { id: "no_convocado", nombre: "🚫 No me convocaron", desc: "No descuenta horas", licencia: true },
  { id: "no_contratado", nombre: "🪪 Aún no contratado", desc: "Días antes de tu contrato" },
  { id: "horario", nombre: "🕘 Horario normal", desc: "Trabajé mi horario de siempre" },
  { id: "quitar", nombre: "🧹 Quitar marcas", desc: "Libre, enfermo o no contratado" }
];

var rangoModal = rhEl("rango-modal");
var rangoDesde = rhEl("rango-desde");
var rangoHasta = rhEl("rango-hasta");
var rangoOpciones = rhEl("rango-opciones");
var rangoDetalleWrap = rhEl("rango-detalle-wrap");
var rangoDetalle = rhEl("rango-detalle");
var rangoCuenta = rhEl("rango-cuenta");
var rangoResumen = rhEl("rango-resumen");
var rangoAplicar = rhEl("rango-aplicar");

var rhRango = { opcion: "libre" };

function rhRangoOpcion(id) {
  return RH_RANGO_OPCIONES.find(function (o) { return o.id === id; }) || RH_RANGO_OPCIONES[0];
}

// "lun 22/12/2026"
function rhRangoFechaLarga(iso) {
  return rhDayOfWeekLabel(iso, true).toLowerCase() + " " + rhFormatDateDisplay(iso);
}

// Hasta 6 elementos se nombran todos; si hay más, los primeros y "y N más".
function rhRangoLista(textos) {
  if (textos.length <= 6) return textos.join(", ");
  return textos.slice(0, 5).join(", ") + " y " + (textos.length - 5) + " más";
}

// Fechas del período elegido: todas y las que son días laborales.
function rhRangoFechas() {
  var desde = rangoDesde.value;
  var hasta = rangoHasta.value || desde;
  var f = { desde: desde, hasta: hasta, todas: [], laborales: [], excede: false };
  if (!desde || !hasta || rhCompareISO(hasta, desde) < 0) return f;
  var todas = rhDaysBetweenInclusive(desde, hasta);
  if (todas.length > RH_RANGO_MAX_DIAS) {
    f.excede = true;
    return f;
  }
  var config = rhLoadConfig();
  f.todas = todas;
  f.laborales = todas.filter(function (iso) { return rhEsDiaLaboral(iso, config); });
  return f;
}

// Marcas de un día que "Quitar marcas" puede deshacer.
function rhRangoMarcasDia(reg) {
  var m = [];
  if (rhDiaLibre(reg)) m.push("🌴 libre");
  if (rhEnfermo(reg)) m.push("🤒 enfermo");
  var estado = rhRegistroEstadoLabel(reg);
  if (estado) m.push(estado.toLowerCase());
  return m;
}

// Cambia varios registros de una vez (una sola escritura). `cambiar(r)`
// modifica una copia del registro de cada fecha; con `crear`, las fechas sin
// registro parten de uno vacío. Un registro que queda sin nada se elimina.
function rhRangoEditarRegistros(fechas, cambiar, crear) {
  var list = rhLoadRegistros();
  var pos = {};
  list.forEach(function (r, i) {
    if (r && pos[r.fecha] === undefined) pos[r.fecha] = i;
  });
  fechas.forEach(function (iso) {
    var i = pos[iso];
    var r;
    if (i === undefined) {
      if (!crear) return;
      r = { id: rhUid(), fecha: iso, bloques: [], nota: "" };
      list.push(r);
      i = pos[iso] = list.length - 1;
    } else {
      r = Object.assign({}, list[i]);
      list[i] = r;
    }
    cambiar(r);
    if (rhRegistroVacio(r)) list[i] = null;
  });
  list = list.filter(Boolean).sort(function (a, b) { return rhCompareISO(a.fecha, b.fecha); });
  return rhSaveRegistros(list);
}

function rhRangoQuitarLibreYEnfermo(r) {
  delete r.diaLibre;
  delete r.enfermo;
}

// Qué se hará con las fechas y la opción elegidas: el texto que se muestra
// antes de confirmar y la función que lo guarda (devuelve el mensaje final).
function rhRangoPlan() {
  var f = rhRangoFechas();
  var op = rhRangoOpcion(rhRango.opcion);
  var plan = { f: f, op: op, lineas: [], boton: "Marcar", listo: false, directo: false, aplicar: null };
  function linea(texto, clase) { plan.lineas.push({ texto: texto, clase: clase || "" }); }

  if (!f.desde) {
    linea("Elige desde y hasta qué fecha.", "libre-alerta");
    return plan;
  }
  if (f.excede) {
    linea("Elige un período de hasta un año.", "libre-alerta");
    return plan;
  }
  if (!f.laborales.length && op.id !== "quitar") {
    linea("No hay días hábiles en esas fechas.", "libre-alerta");
    return plan;
  }
  var config = rhLoadConfig();
  var hoy = rhTodayISO();

  // Horas libres y enfermedad tienen su propia ventana (parte del día, si te
  // descuentan o no y cómo queda tu saldo): se abre con estas fechas.
  if (op.id === "libre" || op.id === "enfermo") {
    var info = op.id === "libre" ? rhDiasParaLibre(f.desde, f.hasta) : rhDiasParaEnfermo(f.desde, f.hasta);
    plan.directo = true;
    plan.boton = "Continuar →";
    plan.listo = info.dias.length > 0;
    if (!plan.listo) {
      linea("No hay días disponibles en esas fechas." + (info.omitidos.length ? " Se omiten: " + rhRangoLista(info.omitidos) + "." : ""), "libre-alerta");
      return plan;
    }
    linea(rhPlural(info.dias.length, "día hábil", "días hábiles") + ": " + rhRangoLista(info.dias.map(rhFechaCorta)) + ".");
    if (info.omitidos.length) linea("Se omiten: " + rhRangoLista(info.omitidos) + ".", "label-hint");
    if (f.todas.length > RH_LIBRE_MAX_DIAS) linea("Se toman como máximo " + RH_LIBRE_MAX_DIAS + " días seguidos.", "libre-alerta");
    linea(op.id === "libre"
      ? "En el siguiente paso eliges si es el día completo, la mañana o la tarde, y ves cómo queda tu saldo."
      : "En el siguiente paso eliges qué parte del día y si te descuentan esas horas.", "label-hint");
    plan.aplicar = function () {
      rhCerrarRango();
      if (op.id === "libre") rhAbrirOcuparLibre(f.desde, f.hasta);
      else rhAbrirEnfermo(f.desde, f.hasta);
    };
    return plan;
  }

  // Vacaciones, licencias, feriados y "no convocado": un solo período en
  // Licencias y Feriados (se edita o borra ahí de una vez).
  if (op.licencia) {
    var yaMarcados = [];
    var conHoras = [];
    var conMarca = [];
    f.laborales.forEach(function (iso) {
      var lic = rhLicenciaForDate(iso);
      var reg = rhGetRegistroByFecha(iso);
      if (lic && rhLicenciaAjustaMeta(lic)) yaMarcados.push(rhFechaCorta(iso) + " (" + rhTipoLicenciaLabel(lic.tipo).toLowerCase() + ")");
      var min = rhRegistroMinutes(reg);
      if (min > 0) conHoras.push(rhFechaCorta(iso) + " (" + rhMinutesToHM(min) + ")");
      if (rhDiaLibre(reg) || rhEnfermo(reg)) conMarca.push(iso);
    });
    var nombre = rhTipoLicenciaLabel(op.id);
    var n = f.laborales.length - yaMarcados.length;
    plan.listo = n > 0;
    plan.boton = "Marcar " + rhPlural(n, "día", "días");
    if (!plan.listo) {
      linea("Esos días ya están marcados: " + rhRangoLista(yaMarcados) + ". Para cambiarlos usa la pestaña Licencias y Feriados.", "libre-alerta");
      return plan;
    }
    linea("Del " + rhRangoFechaLarga(f.desde) + " al " + rhRangoFechaLarga(f.hasta) + " quedará como “" + nombre + "”: " +
      rhPlural(n, "día hábil", "días hábiles") + ". No cuentan como días a trabajar y no se descuentan horas.");
    if (yaMarcados.length) linea("Ya estaban marcados y quedan igual: " + rhRangoLista(yaMarcados) + ".", "label-hint");
    if (conMarca.length) linea("Se quita la marca de libre o enfermo de " + rhRangoLista(conMarca.map(rhFechaCorta)) +
      " (esas horas vuelven a tu saldo).", "label-hint");
    if (conHoras.length) linea("OJO: " + rhRangoLista(conHoras) + (conHoras.length > 1 ? " ya tienen" : " ya tiene") +
      " horas registradas; se siguen sumando.", "libre-alerta");
    plan.aplicar = function () {
      rhUpsertLicencia({
        id: null,
        fechaInicio: f.desde,
        fechaFin: f.hasta,
        tipo: op.id,
        detalle: rangoDetalle.value.trim(),
        ajustaMeta: true
      });
      if (conMarca.length) rhRangoEditarRegistros(conMarca, rhRangoQuitarLibreYEnfermo, false);
      return "Listo: " + rhPlural(n, "día hábil quedó", "días hábiles quedaron") + " como “" + nombre + "”.";
    };
    return plan;
  }

  if (op.id === "no_contratado") {
    var diasNc = [];
    var omitidosNc = [];
    var marcaNc = [];
    f.laborales.forEach(function (iso) {
      var lic = rhLicenciaForDate(iso);
      var reg = rhGetRegistroByFecha(iso);
      if (lic && rhLicenciaAjustaMeta(lic)) omitidosNc.push(rhFechaCorta(iso) + " (" + rhTipoLicenciaLabel(lic.tipo).toLowerCase() + ")");
      else if (rhRegistroMinutes(reg) > 0) omitidosNc.push(rhFechaCorta(iso) + " (tiene horas)");
      else if (reg && reg.estado === RH_ESTADO_NO_CONTRATADO) omitidosNc.push(rhFechaCorta(iso) + " (ya marcado)");
      else {
        diasNc.push(iso);
        if (rhDiaLibre(reg) || rhEnfermo(reg)) marcaNc.push(rhFechaCorta(iso));
      }
    });
    plan.listo = diasNc.length > 0;
    plan.boton = "Marcar " + rhPlural(diasNc.length, "día", "días");
    if (!plan.listo) {
      linea("No hay días para marcar. Se omiten: " + rhRangoLista(omitidosNc) + ".", "libre-alerta");
      return plan;
    }
    linea("Se marcarán " + rhPlural(diasNc.length, "día", "días") + " como “Aún no contratado”: " +
      rhRangoLista(diasNc.map(rhFechaCorta)) + ". No cuentan como días a trabajar.");
    if (omitidosNc.length) linea("Se omiten: " + rhRangoLista(omitidosNc) + ".", "label-hint");
    if (marcaNc.length) linea("Se quita la marca de libre o enfermo de " + rhRangoLista(marcaNc) + ".", "label-hint");
    plan.aplicar = function () {
      rhRangoEditarRegistros(diasNc, function (r) {
        r.estado = RH_ESTADO_NO_CONTRATADO;
        rhRangoQuitarLibreYEnfermo(r);
      }, true);
      return "Listo: " + rhPlural(diasNc.length, "día quedó", "días quedaron") + " como “Aún no contratado”.";
    };
    return plan;
  }

  // Registra el horario base (Configuración) en los días hábiles ya pasados
  // que no tienen nada: útil si se te olvidó marcar una semana completa.
  if (op.id === "horario") {
    var bloques = [config.horarioBase.bloque1];
    if (config.bloque2Activo) bloques.push(config.horarioBase.bloque2);
    bloques = bloques.filter(function (b) { return b && b.entrada && b.salida && !rhBlockIsInvalid(b); })
      .map(function (b) { return { entrada: b.entrada, salida: b.salida }; });
    var porDia = bloques.reduce(function (s, b) { return s + rhBlockMinutes(b); }, 0);
    if (!porDia) {
      linea("Primero define tu horario base en Configuración.", "libre-alerta");
      return plan;
    }
    var diasH = [];
    var omitidosH = [];
    var futuros = 0;
    f.laborales.forEach(function (iso) {
      if (rhCompareISO(iso, hoy) > 0) { futuros++; return; }
      var lic = rhLicenciaForDate(iso);
      var reg = rhGetRegistroByFecha(iso);
      var estado = rhRegistroEstadoLabel(reg);
      if (lic && rhLicenciaAjustaMeta(lic)) omitidosH.push(rhFechaCorta(iso) + " (" + rhTipoLicenciaLabel(lic.tipo).toLowerCase() + ")");
      else if (rhRegistroBloques(reg).length > 0) omitidosH.push(rhFechaCorta(iso) + " (ya tiene horas)");
      else if (estado) omitidosH.push(rhFechaCorta(iso) + " (" + estado.toLowerCase() + ")");
      else if (rhDiaLibre(reg)) omitidosH.push(rhFechaCorta(iso) + " (libre)");
      else if (rhEnfermo(reg)) omitidosH.push(rhFechaCorta(iso) + " (enfermo)");
      else diasH.push(iso);
    });
    plan.listo = diasH.length > 0;
    plan.boton = "Registrar " + rhPlural(diasH.length, "día", "días");
    var textoFuturos = futuros ? "Los días que aún no llegan no se registran (" + futuros + ")." : "";
    if (!plan.listo) {
      linea("No hay días sin registro para completar." + (omitidosH.length ? " Se omiten: " + rhRangoLista(omitidosH) + "." : "") +
        (textoFuturos ? " " + textoFuturos : ""), "libre-alerta");
      return plan;
    }
    linea("Se registrará " + bloques.map(rhFormatBloque).join(" y ") + " (" + rhMinutesToHM(porDia) + ") en " +
      rhPlural(diasH.length, "día", "días") + ": " + rhRangoLista(diasH.map(rhFechaCorta)) + ".");
    linea("En total se suman " + rhMinutesToHM(porDia * diasH.length) + " trabajadas.", "libre-ok");
    if (omitidosH.length) linea("Se omiten: " + rhRangoLista(omitidosH) + ".", "label-hint");
    if (textoFuturos) linea(textoFuturos, "label-hint");
    plan.aplicar = function () {
      rhRangoEditarRegistros(diasH, function (r) {
        r.bloques = bloques.map(function (b) { return { entrada: b.entrada, salida: b.salida }; });
        delete r.bloque1;
        delete r.bloque2;
      }, true);
      return "Listo: se registró tu horario normal en " + rhPlural(diasH.length, "día", "días") + ".";
    };
    return plan;
  }

  // Quitar marcas: deshace libre, enfermo y "aún no contratado" (no toca horas
  // trabajadas, notas ni los períodos de Licencias y Feriados).
  var diasQ = [];
  var textosQ = [];
  f.todas.forEach(function (iso) {
    var marcas = rhRangoMarcasDia(rhGetRegistroByFecha(iso));
    if (!marcas.length) return;
    diasQ.push(iso);
    textosQ.push(rhFechaCorta(iso) + " (" + marcas.join(", ") + ")");
  });
  var periodos = rhLoadLicencias().filter(function (l) {
    return rhCompareISO(l.fechaInicio, f.hasta) <= 0 && rhCompareISO(l.fechaFin, f.desde) >= 0;
  }).map(function (l) {
    return rhTipoLicenciaLabel(l.tipo) + " (" + rhFormatDateDisplay(l.fechaInicio).slice(0, 5) +
      (l.fechaFin !== l.fechaInicio ? " al " + rhFormatDateDisplay(l.fechaFin).slice(0, 5) : "") + ")";
  });
  plan.listo = diasQ.length > 0;
  plan.boton = "Quitar " + rhPlural(diasQ.length, "marca", "marcas");
  if (!plan.listo) linea("No hay días marcados como libre, enfermo o aún no contratado en esas fechas.", "libre-alerta");
  else {
    linea("Se quitarán las marcas de " + rhPlural(diasQ.length, "día", "días") + ": " + rhRangoLista(textosQ) + ".");
    linea("Las horas libres vuelven a tu saldo. Las horas trabajadas y las notas no se tocan.", "label-hint");
  }
  if (periodos.length) linea("No se tocan los períodos de Licencias y Feriados: " + rhRangoLista(periodos) +
    ". Esos se borran en esa pestaña.", "label-hint");
  plan.aplicar = function () {
    rhRangoEditarRegistros(diasQ, function (r) {
      rhRangoQuitarLibreYEnfermo(r);
      delete r.estado;
    }, false);
    return "Listo: se quitaron las marcas de " + rhPlural(diasQ.length, "día", "días") + ".";
  };
  return plan;
}

function rhRangoActualizar() {
  var plan = rhRangoPlan();
  var f = plan.f;
  rangoDetalleWrap.classList.toggle("hidden", !plan.op.licencia);
  rangoCuenta.textContent = f.todas.length
    ? rhPlural(f.todas.length, "día", "días") + " en total · " + rhPlural(f.laborales.length, "hábil", "hábiles")
    : "";
  rhClear(rangoResumen);
  plan.lineas.forEach(function (l) {
    var p = document.createElement("p");
    if (l.clase) p.className = l.clase;
    p.textContent = l.texto;
    rangoResumen.appendChild(p);
  });
  rangoAplicar.textContent = plan.boton;
  rangoAplicar.disabled = !plan.listo;
}

function rhRangoRenderOpciones() {
  rhClear(rangoOpciones);
  RH_RANGO_OPCIONES.forEach(function (o) {
    var activa = rhRango.opcion === o.id;
    var b = document.createElement("button");
    b.type = "button";
    b.className = "libre-opcion rango-opcion" + (activa ? " activa" : "");
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", activa ? "true" : "false");
    var t = document.createElement("strong");
    t.textContent = o.nombre;
    var h = document.createElement("span");
    h.textContent = o.desc;
    b.appendChild(t);
    b.appendChild(h);
    b.addEventListener("click", function () {
      rhRango.opcion = o.id;
      rhRangoRenderOpciones();
      rhRangoActualizar();
    });
    rangoOpciones.appendChild(b);
  });
}

// Semana de lunes al último día laboral: 0 = esta semana, 1 = la próxima.
function rhRangoSemana(offset) {
  var hoy = rhTodayISO();
  var dow = rhParseISO(hoy).getDay();
  var lunes = rhAddDays(hoy, (dow === 0 ? -6 : 1 - dow) + 7 * offset);
  var ultimo = 5;
  rhLoadConfig().diasLaborales.forEach(function (d) {
    var n = d === 0 ? 7 : d;
    if (n > ultimo) ultimo = n;
  });
  rangoDesde.value = lunes;
  rangoHasta.value = rhAddDays(lunes, ultimo - 1);
  rhRangoActualizar();
}

function rhCerrarRango() {
  rangoModal.classList.add("hidden");
}

// Abre la ventana partiendo en `fecha` (hoy si no se indica) y hasta el
// viernes de esa misma semana.
function rhAbrirRango(fecha) {
  var desde = fecha || rhTodayISO();
  var dow = rhParseISO(desde).getDay();
  rangoDesde.value = desde;
  rangoHasta.value = dow >= 1 && dow <= 4 ? rhAddDays(desde, 5 - dow) : desde;
  rangoDetalle.value = "";
  rhRango.opcion = "libre";
  rhRangoRenderOpciones();
  rhRangoActualizar();
  rangoModal.classList.remove("hidden");
}

// Vuelve todo a como estaba antes del último cambio hecho desde esta ventana.
function rhRangoDeshacer(foto) {
  rhSaveRegistros(foto.registros);
  rhSaveLicencias(foto.licencias);
  rhRangoTrasCambio();
  rhShowAlert("Listo, se deshizo el cambio.", "success");
}

function rhRangoTrasCambio() {
  rhRefrescarVistas();
  rhMarcajeShowLicenciaBanner(marcajeFechaInput.value || rhTodayISO());
}

rangoDesde.addEventListener("change", function () {
  if (!rangoHasta.value || rhCompareISO(rangoHasta.value, rangoDesde.value) < 0) rangoHasta.value = rangoDesde.value;
  rhRangoActualizar();
});
rangoHasta.addEventListener("change", function () {
  if (rangoDesde.value && rhCompareISO(rangoHasta.value, rangoDesde.value) < 0) rangoDesde.value = rangoHasta.value;
  rhRangoActualizar();
});
Array.prototype.forEach.call(document.querySelectorAll("#rango-modal [data-semana]"), function (b) {
  b.addEventListener("click", function () { rhRangoSemana(Number(b.getAttribute("data-semana"))); });
});

rangoAplicar.addEventListener("click", function () {
  var plan = rhRangoPlan();
  if (!plan.listo || !plan.aplicar) return;
  if (plan.directo) {
    plan.aplicar();
    return;
  }
  var foto = { registros: rhLoadRegistros(), licencias: rhLoadLicencias() };
  var mensaje = plan.aplicar();
  rhCerrarRango();
  rhRangoTrasCambio();
  rhShowAlert(mensaje, "success", { label: "Deshacer", fn: function () { rhRangoDeshacer(foto); } });
});

rhEl("rango-cancelar").addEventListener("click", rhCerrarRango);
rangoModal.addEventListener("click", function (e) { if (e.target === rangoModal) rhCerrarRango(); });
document.addEventListener("keydown", function (e) {
  if (e.key === "Escape" && !rangoModal.classList.contains("hidden")) rhCerrarRango();
});
