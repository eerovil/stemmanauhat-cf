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
// The Worker's sign-out lands on `/?out=1` (#153): forget the kept links here too,
// so a sign-out from a tab still running an older app ends them as well.
if (new URLSearchParams(location.search).has("out")) {
  forgetSongLists();
  forgetKeptLinks();
  history.replaceState(null, "", "/");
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
