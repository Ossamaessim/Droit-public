let deferredInstallPrompt = null;
const installButton = document.getElementById("install-app");
const installHelp = document.getElementById("install-help");
const versionEl = document.getElementById("app-version");
// Set to true only when the student presses «تحديث الآن», so the page never reloads by surprise.
let acceptedUpdate = false;
let reloading = false;

if (versionEl && typeof APP_VERSION !== "undefined") versionEl.textContent = "الإصدار " + APP_VERSION;

function showUpdateBanner(worker) {
  if (document.getElementById("update-banner")) return;
  const bar = document.createElement("div");
  bar.id = "update-banner";
  bar.className = "update-banner";
  bar.setAttribute("role", "status");
  const text = document.createElement("span");
  text.textContent = "تحديث جديد متاح! توجد نسخة جديدة من فضاء المراجعة.";
  const now = document.createElement("button");
  now.type = "button";
  now.className = "primary small";
  now.textContent = "تحديث الآن";
  now.addEventListener("click", () => {
    acceptedUpdate = true;
    now.disabled = true;
    now.textContent = "جارٍ التحديث…";
    worker.postMessage({ type: "SKIP_WAITING" });
  });
  const later = document.createElement("button");
  later.type = "button";
  later.className = "text-button";
  later.textContent = "لاحقاً";
  later.addEventListener("click", () => bar.remove());
  bar.append(text, now, later);
  document.body.appendChild(bar);
}

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (acceptedUpdate && !reloading) {
      reloading = true;
      location.reload();
    }
  });

  window.addEventListener("load", async () => {
    let reg;
    try {
      // updateViaCache: "none" makes the browser fetch sw.js from the network, not from the HTTP cache.
      reg = await navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" });
    } catch (error) {
      console.warn("Service worker registration failed:", error);
      return;
    }

    // An update that finished installing while the app was closed or in the background.
    if (reg.waiting && navigator.serviceWorker.controller) showUpdateBanner(reg.waiting);

    // An update that is being downloaded now.
    reg.addEventListener("updatefound", () => {
      const worker = reg.installing;
      if (!worker) return;
      worker.addEventListener("statechange", () => {
        if (worker.state === "installed" && navigator.serviceWorker.controller) showUpdateBanner(worker);
      });
    });

    // Check when the app opens, when it comes back to the front, and every 30 minutes while it is open.
    // On iPhone the check may only run when the app is opened again.
    const check = () => reg.update().catch(() => {});
    check();
    setInterval(check, 30 * 60 * 1000);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") check();
    });
  });
}

window.addEventListener("beforeinstallprompt", (event) => { event.preventDefault(); deferredInstallPrompt = event; if (installButton) installButton.classList.remove("hidden"); if (installHelp) installHelp.textContent = "اضغط على الزر لتثبيت التطبيق."; });
if (installButton) installButton.addEventListener("click", async () => { if (!deferredInstallPrompt) { if (installHelp) installHelp.textContent = "إذا كنت تستعمل iPhone: افتح الموقع في Safari ثم اضغط مشاركة وبعدها إضافة إلى الشاشة الرئيسية. إذا كنت على Android فافتح قائمة المتصفح واختر تثبيت التطبيق أو إضافة إلى الشاشة الرئيسية."; return; } deferredInstallPrompt.prompt(); await deferredInstallPrompt.userChoice; deferredInstallPrompt = null; installButton.classList.add("hidden"); });
window.addEventListener("appinstalled", () => { if (installButton) installButton.classList.add("hidden"); if (installHelp) installHelp.textContent = "تم تثبيت التطبيق بنجاح."; });
