"use strict";

// ---------- Días de enfermedad ----------
//
// Marca un día (o un rango) como enfermo. Ese día no cuenta como día a
// trabajar y además se anota si la jefatura te descuenta esas horas de tus
// horas a favor:
//  - "Sí, me las descuentan": se restan del saldo (como un día libre).
//  - "No, no me las descuentan": el día queda justificado, sin descontar.
//  - "Aún no sé": por ahora no se descuenta nada y el día queda en "Por
//    revisar" (Estadísticas) y en Arreglo de horas hasta que lo confirmes.
// Se guarda en el registro del día como `enfermo: { cobro, jornada, minutos,
// motivo }` (ver rhGuardarEnfermos); los minutos quedan fijos al marcarlo.

var enfermoModal = rhEl("enfermo-modal");
var enfermoDesde = rhEl("enfermo-desde");
var enfermoHasta = rhEl("enfermo-hasta");
var enfermoOtraWrap = rhEl("enfermo-otra-wrap");
var enfermoOtraHoras = rhEl("enfermo-otra-horas");
var enfermoMotivo = rhEl("enfermo-motivo");
var enfermoResumen = rhEl("enfermo-resumen");
var enfermoGuardar = rhEl("enfermo-guardar");

var rhEnf = { jornada: "completa", cobro: "pendiente" };

var RH_COBRO_ENFERMO_AYUDA = {
  pendiente: "Por ahora no se descuenta nada; queda por confirmar.",
  descuenta: "Se restan de tus horas a favor.",
  no_descuenta: "El día queda justificado, sin descontar."
};

// Días del rango que se pueden marcar como enfermo: los laborales sin
// feriado, licencia, "no convocado" ni "aún no contratado".
function rhDiasParaEnfermo(desde, hasta) {
  var config = rhLoadConfig();
  var res = { dias: [], omitidos: [] };
  if (!desde || !hasta || rhCompareISO(hasta, desde) < 0) return res;
  rhDaysBetweenInclusive(desde, hasta).slice(0, RH_LIBRE_MAX_DIAS).forEach(function (iso) {
    if (!rhEsDiaLaboral(iso, config)) return;
    var lic = rhLicenciaForDate(iso);
    var estado = rhRegistroEstadoLabel(rhGetRegistroByFecha(iso));
    if (lic && rhLicenciaAjustaMeta(lic)) {
      res.omitidos.push(rhFechaCorta(iso) + " (" + rhTipoLicenciaLabel(lic.tipo).toLowerCase() + ")");
    } else if (estado) {
      res.omitidos.push(rhFechaCorta(iso) + " (" + estado.toLowerCase() + ")");
    } else {
      res.dias.push(iso);
    }
  });
  return res;
}

// Minutos de enfermedad de un día según la parte elegida ("contrato" = lo que
// pide tu contrato ese día, ej. 4h 24m).
function rhEnfermoMinutosDia(jornada, iso, horasOtra) {
  if (jornada === "contrato") return Math.round(rhMetaDiariaMinutos(rhLoadConfig(), iso));
  return rhLibreMinutosOpcion(jornada, horasOtra);
}

function rhEnfermoBotonOpcion(cont, activa, titulo, sub, alTocar) {
  var b = document.createElement("button");
  b.type = "button";
  b.className = "libre-opcion" + (activa ? " activa" : "");
  b.setAttribute("role", "radio");
  b.setAttribute("aria-checked", activa ? "true" : "false");
  var t = document.createElement("strong");
  t.textContent = titulo;
  var h = document.createElement("span");
  h.textContent = sub;
  b.appendChild(t);
  b.appendChild(h);
  b.addEventListener("click", alTocar);
  cont.appendChild(b);
}

function rhEnfermoRenderOpciones() {
  var config = rhLoadConfig();
  var norma = rhJornadasNorma(config);
  var cont = rhEl("enfermo-opciones");
  rhClear(cont);
  [
    { id: "completa", titulo: "Día completo · " + rhHorasCorto(norma.completa.minutos), sub: norma.completa.horario },
    { id: "manana", titulo: "Mañana · " + rhHorasCorto(norma.manana.minutos), sub: norma.manana.horario },
    { id: "tarde", titulo: "Tarde · " + rhHorasCorto(norma.tarde.minutos), sub: norma.tarde.horario },
    { id: "contrato", titulo: "Un día de contrato · " + rhHorasCorto(rhMetaDiariaMinutos(config)), sub: "Lo que pide tu contrato por día" },
    { id: "otra", titulo: "Otra cantidad", sub: "Tú eliges cuántas horas" }
  ].forEach(function (o) {
    rhEnfermoBotonOpcion(cont, rhEnf.jornada === o.id, o.titulo, o.sub, function () {
      rhEnf.jornada = o.id;
      enfermoOtraWrap.classList.toggle("hidden", o.id !== "otra");
      if (o.id === "otra") enfermoOtraHoras.focus();
      rhEnfermoRenderOpciones();
      rhEnfermoActualizarResumen();
    });
  });

  var cobro = rhEl("enfermo-cobro");
  rhClear(cobro);
  RH_COBRO_ENFERMO.forEach(function (c) {
    rhEnfermoBotonOpcion(cobro, rhEnf.cobro === c.id, c.label, RH_COBRO_ENFERMO_AYUDA[c.id], function () {
      rhEnf.cobro = c.id;
      rhEnfermoRenderOpciones();
      rhEnfermoActualizarResumen();
    });
  });
}

// Lo que pasaría con el saldo al marcar esos días.
function rhEnfermoCalculo() {
  var desde = enfermoDesde.value;
  var info = rhDiasParaEnfermo(desde, enfermoHasta.value || desde);
  var config = rhLoadConfig();
  var hoy = rhTodayISO();
  var inicio = rhBalanceStartDate();
  var s = rhSaldoParaLibres();
  var total = 0;
  var previo = 0;
  var recuperado = 0;
  var conLibre = [];
  info.dias.forEach(function (iso) {
    var reg = rhGetRegistroByFecha(iso);
    total += rhEnfermoMinutosDia(rhEnf.jornada, iso, enfermoOtraHoras.value);
    // Lo que ya se descontaba ese día (día libre o enfermedad descontada) se reemplaza.
    previo += rhDiaLibreMinutos(reg) + rhEnfermoDescuentoMin(reg);
    if (rhDiaLibre(reg)) conLibre.push(rhFechaCorta(iso));
    // Un día pasado sin registro deja de contarse como día a trabajar.
    if (rhCompareISO(iso, hoy) > 0 || rhCompareISO(iso, inicio) < 0) return;
    if (iso === hoy && rhRegistroMinutes(reg) === 0) return;
    recuperado += rhMinutosEsperadosDia(iso, config);
  });
  var base = s.disponibleMin + previo + recuperado;
  return {
    info: info,
    total: total,
    conLibre: conLibre,
    recuperado: recuperado,
    queda: rhEnf.cobro === "descuenta" ? base - total : base,
    quedaSiDescuentan: base - total
  };
}

function rhEnfermoParrafo(texto, clase) {
  var p = document.createElement("p");
  if (clase) p.className = clase;
  p.textContent = texto;
  enfermoResumen.appendChild(p);
}

function rhEnfermoSaldoTexto(min) {
  return min >= -1 ? rhMinutesToHM(Math.max(0, min)) + " a favor" : "debes " + rhMinutesToHM(-min);
}

function rhEnfermoActualizarResumen() {
  rhClear(enfermoResumen);
  var c = rhEnfermoCalculo();
  var n = c.info.dias.length;
  enfermoGuardar.disabled = n === 0 || !(c.total > 0);
  if (n === 0) {
    rhEnfermoParrafo("No hay días hábiles para marcar en esas fechas." +
      (c.info.omitidos.length ? " Se omiten: " + c.info.omitidos.join(", ") + "." : ""), "libre-alerta");
    return;
  }
  rhEnfermoParrafo("Se marcará" + (n > 1 ? "n " + n + " días" : "") + ": " + c.info.dias.map(rhFechaCorta).join(", ") + ".");
  if (c.info.omitidos.length) rhEnfermoParrafo("Se omiten: " + c.info.omitidos.join(", ") + ".", "label-hint");
  if (!(c.total > 0)) {
    rhEnfermoParrafo("Escribe cuántas horas por día.", "libre-alerta");
    return;
  }
  if (c.conLibre.length) rhEnfermoParrafo("Reemplaza el día libre de: " + c.conLibre.join(", ") + ".", "label-hint");
  if (c.recuperado > 0) {
    rhEnfermoParrafo("Como " + (n > 1 ? "esos días figuraban" : "ese día figuraba") + " sin registro, deja" + (n > 1 ? "n" : "") +
      " de contarse como día a trabajar (antes se te descontaban " + rhMinutesToHM(c.recuperado) + " por contrato).", "label-hint");
  }
  if (rhEnf.cobro === "descuenta") {
    rhEnfermoParrafo("Se descuentan " + rhMinutesToHM(c.total) + " de tus horas a favor.");
    rhEnfermoParrafo("Te quedarían " + rhEnfermoSaldoTexto(c.queda) + ".", c.queda >= -1 ? "libre-ok" : "libre-alerta");
  } else if (rhEnf.cobro === "no_descuenta") {
    rhEnfermoParrafo("No se descuenta nada: " + (n > 1 ? "esos días quedan justificados" : "el día queda justificado") +
      ". Saldo: " + rhEnfermoSaldoTexto(c.queda) + ".", "libre-ok");
  } else {
    rhEnfermoParrafo("Por ahora no se descuenta nada (saldo: " + rhEnfermoSaldoTexto(c.queda) + "). Si te " +
      (n > 1 ? "los" : "lo") + " descuentan serían " + rhMinutesToHM(c.total) + " y te quedarían " + rhEnfermoSaldoTexto(c.quedaSiDescuentan) + ".");
    rhEnfermoParrafo("Quedará en “Por revisar” y en Arreglo de horas hasta que lo confirmes.", "label-hint");
  }
}

function rhCerrarEnfermo() {
  enfermoModal.classList.add("hidden");
}

// Abre la ventana desde `desde` (hoy si no se indica) hasta `hasta` (el mismo
// día si no se indica). Si ese día ya estaba marcado, parte con lo que tenía.
function rhAbrirEnfermo(desde, hasta) {
  var fecha = desde || rhTodayISO();
  enfermoDesde.value = fecha;
  enfermoHasta.value = hasta || fecha;
  var actual = rhEnfermo(rhGetRegistroByFecha(fecha));
  rhEnf.jornada = actual ? actual.jornada : "completa";
  rhEnf.cobro = actual ? actual.cobro : "pendiente";
  enfermoOtraHoras.value = actual && actual.jornada === "otra" ? String(Math.round((actual.minutos / 60) * 100) / 100) : "";
  enfermoOtraWrap.classList.toggle("hidden", rhEnf.jornada !== "otra");
  enfermoMotivo.value = (actual && actual.motivo) || "";
  rhEl("enfermo-titulo").textContent = actual ? "🤒 Cambiar día de enfermedad" : "🤒 Día de enfermedad";
  rhEl("enfermo-quitar").classList.toggle("hidden", !actual);
  rhEnfermoRenderOpciones();
  rhEnfermoActualizarResumen();
  enfermoModal.classList.remove("hidden");
}

enfermoDesde.addEventListener("change", function () {
  if (!enfermoHasta.value || rhCompareISO(enfermoHasta.value, enfermoDesde.value) < 0) enfermoHasta.value = enfermoDesde.value;
  rhEnfermoActualizarResumen();
});
enfermoHasta.addEventListener("change", function () {
  if (enfermoDesde.value && rhCompareISO(enfermoHasta.value, enfermoDesde.value) < 0) enfermoDesde.value = enfermoHasta.value;
  rhEnfermoActualizarResumen();
});
enfermoOtraHoras.addEventListener("input", rhEnfermoActualizarResumen);

rhEl("enfermo-cancelar").addEventListener("click", rhCerrarEnfermo);
enfermoModal.addEventListener("click", function (e) { if (e.target === enfermoModal) rhCerrarEnfermo(); });
document.addEventListener("keydown", function (e) {
  if (e.key === "Escape" && !enfermoModal.classList.contains("hidden")) rhCerrarEnfermo();
});

function rhEnfermoMensajeCobro(cobro) {
  return cobro === "descuenta" ? "te descuentan esas horas" : cobro === "no_descuenta" ? "no te las descuentan" : "por confirmar si te las descuentan";
}

enfermoGuardar.addEventListener("click", function () {
  var c = rhEnfermoCalculo();
  if (!c.info.dias.length || !(c.total > 0)) return;
  if (rhEnf.cobro === "descuenta" && c.queda < -1 && !confirm("No te alcanzan las horas a favor: quedarías debiendo " +
    rhMinutesToHM(-c.queda) + ".\n\n¿Guardar igual?")) return;
  var motivo = enfermoMotivo.value.trim();
  rhGuardarEnfermos(c.info.dias.map(function (iso) {
    var e = { cobro: rhEnf.cobro, jornada: rhEnf.jornada, minutos: rhEnfermoMinutosDia(rhEnf.jornada, iso, enfermoOtraHoras.value) };
    if (motivo) e.motivo = motivo;
    return { fecha: iso, enfermo: e };
  }));
  rhCerrarEnfermo();
  rhShowAlert("🤒 Enfermo " + (c.info.dias.length > 1 ? "en " + c.info.dias.length + " días" : "el " + rhFormatDateDisplay(c.info.dias[0])) +
    ": " + rhEnfermoMensajeCobro(rhEnf.cobro) + ".", "success");
  rhRefrescarVistas();
});

rhEl("enfermo-quitar").addEventListener("click", function () {
  var desde = enfermoDesde.value;
  var dias = rhDiasEnfermoLista(desde, enfermoHasta.value || desde).map(function (r) { return r.fecha; });
  if (!dias.length) return;
  if (!confirm("¿Quitar la marca de enfermo de " + (dias.length > 1 ? dias.length + " días" : "el " + rhFormatDateDisplay(dias[0])) + "?\n\n" +
    "Volverán a contarse como días normales.")) return;
  rhGuardarEnfermos(dias.map(function (iso) { return { fecha: iso, enfermo: null }; }));
  rhCerrarEnfermo();
  rhShowAlert("Se quitó la marca de enfermo.", "success");
  rhRefrescarVistas();
});

// Cambia solo si te descuentan o no un día de enfermedad (desde "Por revisar"
// o desde la lista de Arreglo de horas).
function rhEnfermoCambiarCobro(fecha, cobro) {
  var actual = rhEnfermo(rhGetRegistroByFecha(fecha));
  if (!actual || actual.cobro === cobro) return;
  rhGuardarEnfermos([{ fecha: fecha, enfermo: Object.assign({}, actual, { cobro: cobro }) }]);
  rhShowAlert("🤒 " + rhFormatDateDisplay(fecha) + ": " + rhEnfermoMensajeCobro(cobro) + ".", "success");
  rhRefrescarVistas();
}

// Quita la marca de enfermo de un día.
function rhQuitarEnfermo(fecha) {
  var actual = rhEnfermo(rhGetRegistroByFecha(fecha));
  if (!actual) return;
  if (!confirm("¿Quitar la marca de enfermo del " + rhFormatDateDisplay(fecha) + "?\n\nVolverá a contarse como un día normal.")) return;
  rhGuardarEnfermos([{ fecha: fecha, enfermo: null }]);
  rhShowAlert("Se quitó la marca de enfermo del " + rhFormatDateDisplay(fecha) + ".", "success");
  rhRefrescarVistas();
}

// Select con las tres opciones de cobro, que guarda al cambiar.
function rhEnfermoSelectCobro(fecha, cobro) {
  var sel = document.createElement("select");
  sel.className = "enfermo-select";
  sel.setAttribute("aria-label", "¿Te descuentan el " + rhFormatDateDisplay(fecha) + "?");
  RH_COBRO_ENFERMO.forEach(function (c) {
    var opt = document.createElement("option");
    opt.value = c.id;
    opt.textContent = c.id === "pendiente" ? "Por confirmar" : c.id === "descuenta" ? "Me lo descuentan" : "No me lo descuentan";
    sel.appendChild(opt);
  });
  sel.value = cobro;
  sel.addEventListener("change", function () { rhEnfermoCambiarCobro(fecha, sel.value); });
  return sel;
}
