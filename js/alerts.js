"use strict";

// ---------- Alertas de la app (feedback tras guardar/eliminar/exportar) ----------
//
// Se muestran flotando abajo de la pantalla para que se vean aunque estés más
// abajo en un formulario largo (en el celular el botón Guardar queda lejos del
// inicio de la página).

// `accion` (opcional): { label, fn } agrega un botón (ej. "Deshacer") y deja
// el aviso más tiempo en pantalla para alcanzar a tocarlo.
function rhShowAlert(message, type, accion) {
  var container = rhEl("app-toasts");
  var alertEl = document.createElement("div");
  alertEl.className = "app-alert " + (type || "success");
  var text = document.createElement("span");
  text.textContent = message;
  var closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "app-alert-close";
  closeBtn.textContent = "✕";
  closeBtn.addEventListener("click", function () { alertEl.remove(); });
  alertEl.appendChild(text);
  if (accion) {
    var accionBtn = document.createElement("button");
    accionBtn.type = "button";
    accionBtn.className = "app-alert-accion";
    accionBtn.textContent = accion.label;
    accionBtn.addEventListener("click", function () {
      alertEl.remove();
      accion.fn();
    });
    alertEl.appendChild(accionBtn);
  }
  alertEl.appendChild(closeBtn);
  container.appendChild(alertEl);
  setTimeout(function () { alertEl.remove(); }, accion ? 10000 : 4000);
}
