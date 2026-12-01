
/* TERRALOKA - Konfigurasi Login Demo */

(() => {
  "use strict";

  const DEMO_EMAIL = "demo@terraloka.local";
  const DEMO_PASSWORD = "TerralokaDemo123!";

  function isiAkunDemo() {
    const email = document.getElementById("loginEmail");
    const password = document.getElementById("loginPassword");

    if (email) email.value = DEMO_EMAIL;
    if (password) password.value = DEMO_PASSWORD;
  }

  function mulai() {
    isiAkunDemo();

    [
      "navLogin",
      "navExplore",
      "heroStart",
      "showLoginTab"
    ].forEach(id => {
      const tombol = document.getElementById(id);

      if (tombol) {
        tombol.addEventListener("click", isiAkunDemo);
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mulai);
  } else {
    mulai();
  }
})();
