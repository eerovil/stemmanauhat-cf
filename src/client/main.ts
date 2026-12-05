import { createApp } from "vue";
import App from "./App.vue";
import { forgetKeptLinks, forgetSongLists, signedOutElsewhere } from "./api";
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
// The Worker's sign-out sets `stemmanauhat_out_at`, the time of this browser's latest sign-out (#153).
// The Worker already refuses every kept link from before it; forgetting them here only tidies up,
// also after a sign-out from a tab still running an older app.
if (signedOutElsewhere()) {
  forgetSongLists();
  forgetKeptLinks();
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
