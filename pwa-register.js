let deferredInstallPrompt = null;
const installButton = document.getElementById("install-app");
const installHelp = document.getElementById("install-help");
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) { window.addEventListener("load", () => { navigator.serviceWorker.register("./sw.js").catch((error) => console.warn("Service worker registration failed:", error)); }); }
window.addEventListener("beforeinstallprompt", (event) => { event.preventDefault(); deferredInstallPrompt = event; if (installButton) installButton.classList.remove("hidden"); if (installHelp) installHelp.textContent = "اضغط على الزر لتثبيت التطبيق."; });
if (installButton) installButton.addEventListener("click", async () => { if (!deferredInstallPrompt) { if (installHelp) installHelp.textContent = "إذا كنت تستعمل iPhone: افتح الموقع في Safari ثم اضغط مشاركة وبعدها إضافة إلى الشاشة الرئيسية. إذا كنت على Android فافتح قائمة المتصفح واختر تثبيت التطبيق أو إضافة إلى الشاشة الرئيسية."; return; } deferredInstallPrompt.prompt(); await deferredInstallPrompt.userChoice; deferredInstallPrompt = null; installButton.classList.add("hidden"); });
window.addEventListener("appinstalled", () => { if (installButton) installButton.classList.add("hidden"); if (installHelp) installHelp.textContent = "تم تثبيت التطبيق بنجاح."; });
