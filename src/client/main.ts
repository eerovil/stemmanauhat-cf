import { createApp } from "vue";
import App from "./App.vue";
import { forgetKeptLinks, forgetSongLists } from "./api";
import { listenForInstall } from "./install";
import { isIOS, preventZoom } from "./no-zoom";
import "./style.css";

// Signing out, or landing on sign-in, forgets the song lists this tab kept (#43).
document.addEventListener("submit", (event) => {
  if ((event.target as HTMLFormElement).action.endsWith("/auth/logout")) {
    forgetSongLists();
    forgetKeptLinks();
  }
});
if (location.pathname.startsWith("/signin")) forgetSongLists();
// The Worker's sign-out leaves a short-lived `stemmanauhat_out` cookie (#153): only a real
// sign-out can set it, so a sign-out from a tab still running an older app forgets the kept links too.
if (/(?:^|;\s*)stemmanauhat_out=1/.test(document.cookie)) {
  forgetSongLists();
  forgetKeptLinks();
  document.cookie = "stemmanauhat_out=; Path=/; Max-Age=0; Secure; SameSite=Lax";
}

listenForInstall();
createApp(App).mount("#app");
if (isIOS()) preventZoom();

// Installable as an app (public/manifest.webmanifest); sw.js only adds an offline page.
if ("serviceWorker" in navigator && window.isSecureContext) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {});
  });
}
