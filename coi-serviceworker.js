/*! coi-serviceworker v0.1.7, MIT licence, by Guido Zuidhof and contributors.
 * Adds Cross-Origin-Opener-Policy and Cross-Origin-Embedder-Policy headers to every response,
 * so window.crossOriginIsolated becomes true on static hosts such as GitHub Pages.
 * Source: https://github.com/gzuidhof/coi-serviceworker */
let coepCredentialless = false;

if (typeof window === "undefined") {
  // ---------- Service worker side ----------
  self.addEventListener("install", () => self.skipWaiting());
  self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

  self.addEventListener("message", (event) => {
    if (!event.data) return;
    if (event.data.type === "deregister") {
      self.registration
        .unregister()
        .then(() => self.clients.matchAll())
        .then((clients) => clients.forEach((client) => client.navigate(client.url)));
    } else if (event.data.type === "coepCredentialless") {
      coepCredentialless = event.data.value;
    }
  });

  self.addEventListener("fetch", (event) => {
    const request = event.request;
    if (request.cache === "only-if-cached" && request.mode !== "same-origin") return;

    const modified = coepCredentialless && request.mode === "no-cors"
      ? new Request(request, { credentials: "omit" })
      : request;

    event.respondWith(
      fetch(modified)
        .then((response) => {
          if (response.status === 0) return response;

          const headers = new Headers(response.headers);
          headers.set(
            "Cross-Origin-Embedder-Policy",
            coepCredentialless ? "credentialless" : "require-corp",
          );
          if (!coepCredentialless) headers.set("Cross-Origin-Resource-Policy", "cross-origin");
          headers.set("Cross-Origin-Opener-Policy", "same-origin");

          return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers,
          });
        })
        .catch((error) => console.error(error))
    );
  });
} else {
  // ---------- Page side ----------
  (() => {
    const reloadedBySelf = window.sessionStorage.getItem("coiReloadedBySelf");
    window.sessionStorage.removeItem("coiReloadedBySelf");

    const coi = {
      shouldRegister: () => !reloadedBySelf,
      shouldDeregister: () => false,
      coepCredentialless: () => window.chrome !== undefined,
      coepDegrade: () => true,
      doReload: () => window.location.reload(),
      quiet: false,
    };

    const n = navigator;
    const controlling = n.serviceWorker && n.serviceWorker.controller;

    if (coi.shouldDeregister() && controlling) {
      controlling.postMessage({ type: "deregister" });
    }

    if (!window.isSecureContext) {
      if (!coi.quiet) console.log("COOP/COEP Service Worker not registered, a secure context is required.");
      return;
    }

    if (coi.shouldRegister() && n.serviceWorker && !controlling) {
      n.serviceWorker.register(window.document.currentScript.src).then(
        (registration) => {
          if (!coi.quiet) console.log("COOP/COEP Service Worker registered", registration.scope);

          registration.addEventListener("updatefound", () => {
            if (!coi.quiet) console.log("Reloading page to use the updated COOP/COEP Service Worker.");
            window.sessionStorage.setItem("coiReloadedBySelf", "true");
            coi.doReload();
          });

          // Active but not yet controlling the page: reload once so it takes effect.
          if (registration.active && !n.serviceWorker.controller) {
            if (!coi.quiet) console.log("Reloading page to use the COOP/COEP Service Worker.");
            window.sessionStorage.setItem("coiReloadedBySelf", "true");
            coi.doReload();
          }
        },
        (err) => {
          if (!coi.quiet) console.error("COOP/COEP Service Worker failed to register:", err);
        },
      );
    }

    // Controlled but still not isolated: try the credentialless policy once, then reload.
    if (controlling && window.crossOriginIsolated === false && coi.coepDegrade() && !reloadedBySelf) {
      controlling.postMessage({ type: "coepCredentialless", value: coi.coepCredentialless() });
      window.sessionStorage.setItem("coiReloadedBySelf", "true");
      coi.doReload();
    }
  })();
}
