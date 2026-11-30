"use strict";

// ---------- Exportar a Excel (.xlsx) ----------

var exportModalOverlay = rhEl("export-modal-overlay");
var openExportBtn = rhEl("open-export-btn");
var exportCancelBtn = rhEl("export-cancel-btn");
var exportConfirmBtn = rhEl("export-confirm-btn");
var exportInicioInput = rhEl("export-inicio");
var exportFinInput = rhEl("export-fin");
var exportIncluirProyectosInput = rhEl("export-incluir-proyectos");
var exportIncluirArregloInput = rhEl("export-incluir-arreglo");

openExportBtn.addEventListener("click", function () {
  var range = rhMonthRange(rhTodayISO());
  exportInicioInput.value = range.start;
  exportFinInput.value = range.end;
  exportModalOverlay.classList.remove("hidden");
});

exportCancelBtn.addEventListener("click", function () {
  exportModalOverlay.classList.add("hidden");
});

exportModalOverlay.addEventListener("click", function (e) {
  if (e.target === exportModalOverlay) exportModalOverlay.classList.add("hidden");
});

function rhObservacionesParaFecha(iso) {
  var licencia = rhLicenciaForDate(iso);
  if (!licencia) return "";
  var texto = rhTipoLicenciaLabel(licencia.tipo);
  if (licencia.detalle) texto += ": " + licencia.detalle;
  return texto;
}

// "Actividad 1; Actividad 2 — nota" (lo que haya).
function rhResumenActividadDia(registro) {
  if (!registro) return "";
  var acts = rhRegistroActividades(registro).join("; ");
  var nota = (registro.nota || "").trim();
  if (acts && nota) return acts + " — " + nota;
  return acts || nota;
}

function rhBuildRegistroRows(start, end) {
  var header = [
    "Fecha", "Día de la semana", "Jornadas (horarios)",
    "Total Horas Trabajadas", "Ubicación / Resumen de Actividad",
    "Observaciones / Licencias"
  ];
  var rows = [header];
  var dias = rhDaysBetweenInclusive(start, end);
  var totalMin = 0;

  dias.forEach(function (iso) {
    var registro = rhGetRegistroByFecha(iso);
    var minutos = rhRegistroMinutes(registro);
    totalMin += minutos;
    var jornadas = registro ? rhFormatJornadasRegistro(registro) : "";
    if (jornadas === "—") jornadas = "";
    rows.push([
      rhFormatDateDisplay(iso),
      rhDayOfWeekLabel(iso, false),
      jornadas,
      rhMinutesToDecimal(minutos),
      rhResumenActividadDia(registro),
      rhObservacionesParaFecha(iso)
    ]);
  });

  rows.push(new Array(header.length).fill(""));
  var totalRow = new Array(header.length).fill("");
  totalRow[0] = "TOTAL DEL PERÍODO";
  totalRow[3] = rhMinutesToDecimal(totalMin);
  totalRow[4] = rhMinutesToHM(totalMin);
  rows.push(totalRow);

  return rows;
}

// Pestaña "Informe": tabla simple pensada para captura de pantalla al
// rendir cuentas (día abreviado, fecha, horas trabajadas, nota y total).
function rhBuildInformeRows(start, end) {
  var header = ["Día", "Fecha", "Horas trabajadas", "Nota"];
  var rows = [header];
  var dias = rhDaysBetweenInclusive(start, end);
  var totalMin = 0;

  dias.forEach(function (iso) {
    var registro = rhGetRegistroByFecha(iso);
    var minutos = rhRegistroMinutes(registro);
    totalMin += minutos;
    // Como en el Informe: actividades + descripción resumida y corregida.
    var acts = rhRegistroActividades(registro).join("; ");
    var desc = rhTextoInforme(registro);
    var nota = acts && desc ? acts + " — " + desc : (acts || desc);
    var estadoLabel = rhEstadoOLicenciaLabel(iso);
    if (estadoLabel) {
      nota = nota ? estadoLabel + " · " + nota : estadoLabel;
    }
    var libre = rhDiaLibre(registro);
    if (libre) nota = nota ? rhDiaLibreTexto(libre) + " · " + nota : rhDiaLibreTexto(libre);
    var enf = rhEnfermo(registro);
    if (enf) nota = nota ? rhEnfermoTexto(enf) + " · " + nota : rhEnfermoTexto(enf);
    rows.push([
      rhDayOfWeekLabel(iso, true),
      rhFormatDateDisplay(iso),
      rhMinutesToDecimal(minutos),
      nota
    ]);
  });

  rows.push(["", "", "", ""]);
  rows.push(["", "TOTAL DEL PERÍODO", rhMinutesToDecimal(totalMin), rhMinutesToHM(totalMin)]);

  return rows;
}

// Hoja "Arreglo de horas": saldo según el contrato, horas libres ocupadas y
// detalle por mes.
function rhBuildArregloRows(start, end) {
  var config = rhLoadConfig();
  var b = rhBalancePeriodo(start, end);
  var norma = rhJornadasNorma(config);
  var abs = Math.abs(b.balanceMin);
  var rows = [
    ["Arreglo de horas"],
    ["Período", "Del " + rhFormatDateDisplay(b.desde) + " al " + rhFormatDateDisplay(b.hasta)],
    ["Contrato", rhArregloTextoContrato(config)],
    ["Horario", norma.manana.horario + " y " + norma.tarde.horario],
    ["Horas trabajadas", rhMinutesToDecimal(b.trabajadoMin), rhMinutesToHM(b.trabajadoMin)],
    ["Horas según contrato", rhMinutesToDecimal(b.esperadoMin), rhMinutesToHM(b.esperadoMin)],
    ["Horas libres ocupadas (" + b.diasLibres + " días)", rhMinutesToDecimal(b.libresMin), rhMinutesToHM(b.libresMin)],
    ["Enfermedad descontada (" + b.diasEnfermo + " días)", rhMinutesToDecimal(b.enfermoMin), rhMinutesToHM(b.enfermoMin)],
    ["Enfermedad por confirmar (" + b.diasPendientes + " días)", rhMinutesToDecimal(b.pendienteMin), rhMinutesToHM(b.pendienteMin)],
    [b.balanceMin >= 0 ? "Saldo a mi favor" : "Saldo en contra", rhMinutesToDecimal(abs), rhMinutesToHM(abs)],
    ["Equivale a", rhArregloEnJornadas(abs, norma.completa, "día completo", "días completos")],
    [],
    ["Mes", "Horas trabajadas", "Horas según contrato", "Descuentos (libres y enfermedad)", "Saldo (horas)", "Saldo"]
  ];
  rhMesesEnRango(start, end).forEach(function (mes) {
    var r = rhMonthRange(mes);
    var bm = rhBalancePeriodo(rhCompareISO(r.start, start) < 0 ? start : r.start, rhCompareISO(r.end, end) > 0 ? end : r.end);
    if (bm.trabajadoMin === 0 && bm.esperadoMin === 0 && bm.descuentosMin === 0) return;
    rows.push([rhNombreMes(mes, true), rhMinutesToDecimal(bm.trabajadoMin), rhMinutesToDecimal(bm.esperadoMin),
      rhMinutesToDecimal(bm.descuentosMin), rhMinutesToDecimal(bm.balanceMin), rhConSigno(bm.balanceMin)]);
  });
  var libres = rhDiasLibresLista(start, end).filter(function (r) { return rhCompareISO(r.fecha, rhTodayISO()) <= 0; });
  if (libres.length) {
    rows.push([], ["Horas libres ocupadas"], ["Fecha", "Parte del día", "Horas", "Motivo"]);
    libres.forEach(function (r) {
      var dl = rhDiaLibre(r);
      rows.push([rhFormatDateDisplay(r.fecha), rhDiaLibreNombre(dl), rhMinutesToDecimal(dl.minutos), dl.motivo || ""]);
    });
  }
  var enfermos = rhDiasEnfermoLista(start, end).filter(function (r) { return rhCompareISO(r.fecha, rhTodayISO()) <= 0; });
  if (enfermos.length) {
    rows.push([], ["Días de enfermedad"], ["Fecha", "Parte del día", "Horas", "¿Se descuenta?"]);
    enfermos.forEach(function (r) {
      var e = rhEnfermo(r);
      rows.push([rhFormatDateDisplay(r.fecha), rhEnfermoParteTexto(e), rhMinutesToDecimal(e.minutos),
        e.cobro === "descuenta" ? "Sí" : e.cobro === "no_descuenta" ? "No" : "Por confirmar"]);
    });
  }
  rows.push([], ["No se cuentan como días a trabajar los feriados, los días sin convocatoria, las licencias, los días libres ni los días de enfermedad."]);
  return rows;
}

function rhBuildProyectosRows(start, end) {
  var header = ["Fecha", "Función / Proyecto", "Descripción"];
  var rows = [header];
  rhLoadProyectos()
    .filter(function (p) { return rhIsDateInRange(p.fecha, start, end); })
    .sort(function (a, b) { return rhCompareISO(a.fecha, b.fecha); })
    .forEach(function (p) {
      rows.push([rhFormatDateDisplay(p.fecha), p.titulo, p.descripcion || ""]);
    });
  return rows;
}

exportConfirmBtn.addEventListener("click", function () {
  var start = exportInicioInput.value;
  var end = exportFinInput.value;
  if (!start || !end) {
    rhShowAlert("Selecciona ambas fechas para exportar.", "error");
    return;
  }
  if (rhCompareISO(end, start) < 0) {
    rhShowAlert("La fecha final no puede ser anterior a la inicial.", "error");
    return;
  }

  var wb = XLSX.utils.book_new();

  var registroRows = rhBuildRegistroRows(start, end);
  var wsRegistro = XLSX.utils.aoa_to_sheet(registroRows);
  wsRegistro["!cols"] = [
    { wch: 12 }, { wch: 14 }, { wch: 34 }, { wch: 14 }, { wch: 32 }, { wch: 32 }
  ];
  XLSX.utils.book_append_sheet(wb, wsRegistro, "Registro de Horas");

  var informeRows = rhBuildInformeRows(start, end);
  var wsInforme = XLSX.utils.aoa_to_sheet(informeRows);
  wsInforme["!cols"] = [{ wch: 8 }, { wch: 12 }, { wch: 16 }, { wch: 36 }];
  XLSX.utils.book_append_sheet(wb, wsInforme, "Informe");

  if (exportIncluirArregloInput.checked) {
    var wsArreglo = XLSX.utils.aoa_to_sheet(rhBuildArregloRows(start, end));
    wsArreglo["!cols"] = [{ wch: 38 }, { wch: 18 }, { wch: 20 }, { wch: 14 }, { wch: 14 }, { wch: 12 }];
    XLSX.utils.book_append_sheet(wb, wsArreglo, "Arreglo de horas");
  }

  if (exportIncluirProyectosInput.checked) {
    var proyectoRows = rhBuildProyectosRows(start, end);
    var wsProyectos = XLSX.utils.aoa_to_sheet(proyectoRows);
    wsProyectos["!cols"] = [{ wch: 12 }, { wch: 28 }, { wch: 40 }];
    XLSX.utils.book_append_sheet(wb, wsProyectos, "Funciones y Proyectos");
  }

  var filename = "Registro-Horas_" + start + "_a_" + end + ".xlsx";
  XLSX.writeFile(wb, filename);
  exportModalOverlay.classList.add("hidden");
  rhShowAlert("Reporte descargado: " + filename, "success");
});
