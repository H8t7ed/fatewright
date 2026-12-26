"use strict";
// On this PC (the desktop app) there is nothing to connect to: wait for Fatewright to start and go straight in.
if (["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) {
  document.getElementById("t").textContent = "Starting Fatewright…";
  document.getElementById("m1").textContent = "Fatewright is starting on this PC. This page opens the app by itself in a moment.";
  document.getElementById("m2").textContent = "If it doesn't, open Fatewright from the desktop icon.";
  const tryApp = () => fetch("/api/version", { cache: "no-store" }).then((r) => { if (r.ok) location.replace("/" + (location.hash || "")); }).catch(() => {});
  setInterval(tryApp, 1500); tryApp();
}
