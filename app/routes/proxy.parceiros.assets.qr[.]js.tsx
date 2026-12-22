// Leitor de QR do portal (câmara do telemóvel). Código estático, sem dados: servido sem
// autenticação em /apps/parceiros/assets/qr.js. Inclui jsQR (Apache-2.0, empacotado localmente,
// sem CDN). O QR nunca é aberto: só se extrai o ID do kit do texto lido.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const jsqr = readFileSync(createRequire(import.meta.url).resolve("jsqr/dist/jsQR.js"), "utf8");

const GLUE = `
(function () {
  var RE = /([A-Z]{2}-[A-Z]{3}-[0-9]{5})|(TEST-[A-Z0-9-]{3,35})/;
  function extract(t) {
    try { t = decodeURIComponent(t); } catch (e) {}
    var m = RE.exec(String(t).toUpperCase());
    return m ? (m[1] || m[2]) : null;
  }
  function open(input) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      alert("Câmara indisponível neste dispositivo. Escreva o código do kit.");
      return;
    }
    var box = document.createElement("div");
    box.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.85);z-index:99999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:16px";
    var video = document.createElement("video");
    video.setAttribute("playsinline", "");
    video.muted = true;
    video.style.cssText = "max-width:100%;max-height:70vh";
    var msg = document.createElement("p");
    msg.style.color = "#fff";
    msg.textContent = "Aponte a câmara ao QR do kit (caixa ou rodas).";
    var close = document.createElement("button");
    close.type = "button";
    close.textContent = "Cancelar";
    box.appendChild(video); box.appendChild(msg); box.appendChild(close);
    document.body.appendChild(box);
    var canvas = document.createElement("canvas");
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    var stream = null, stopped = false;
    function end() {
      stopped = true;
      if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
      box.remove();
    }
    close.onclick = end;
    function tick() {
      if (stopped) return;
      if (video.readyState === video.HAVE_ENOUGH_DATA) {
        var scale = Math.min(1, 640 / video.videoWidth);
        canvas.width = video.videoWidth * scale;
        canvas.height = video.videoHeight * scale;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        var img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        var code = window.jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" });
        if (code && code.data) {
          var id = extract(code.data);
          if (id) { input.value = id; end(); input.focus(); return; }
          msg.textContent = "QR lido, mas não é de um kit ROLEVO.";
        }
      }
      requestAnimationFrame(tick);
    }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false })
      .then(function (s) { stream = s; video.srcObject = s; return video.play(); })
      .then(tick)
      .catch(function () { msg.textContent = "Sem acesso à câmara. Autorize a câmara ou escreva o código."; });
  }
  function bind() {
    document.querySelectorAll("[data-qr-target]").forEach(function (b) {
      b.addEventListener("click", function () {
        var i = document.getElementById(b.getAttribute("data-qr-target"));
        if (i) open(i);
      });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind); else bind();
})();
`;

const BODY = `/*! jsQR 1.4.0 — Apache License 2.0 — https://github.com/cozmo/jsQR */\n${jsqr}\n${GLUE}`;

export const loader = async () =>
  new Response(BODY, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
