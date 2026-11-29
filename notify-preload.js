// Injected into every web app (guest) so Cuttlefish owns notifications instead of the OS.
// Runs with contextIsolation:false so it can replace the page's own Notification API — the
// same approach Ferdium/Rambox use. nodeIntegration stays OFF, so the page itself gets no Node;
// only this trusted shim does. Every notification is routed to the main process, which applies
// per-app mute + Do Not Disturb rules and logs it to the in-app Notification Center.
// ponytail: page-side notification.onclick isn't wired back (main focuses the app on click,
// which covers the common case); add round-trip click routing only if an app needs deep-linking.
const { ipcRenderer } = require('electron');

function report(title, options) {
  options = options || {};
  try {
    ipcRenderer.invoke('notif:show', {
      title: String(title == null ? '' : title),
      body: String(options.body || ''),
      tag: String(options.tag || ''),
      icon: String(options.icon || '')
    });
  } catch (_) { /* main not ready — drop silently */ }
}

class HBNotification extends EventTarget {
  constructor(title, options) {
    super();
    this.title = title; this.body = (options || {}).body || '';
    this.onclick = null; this.onclose = null; this.onerror = null; this.onshow = null;
    report(title, options);
    queueMicrotask(() => { if (this.onshow) try { this.onshow(); } catch (_) {} });
  }
  close() { if (this.onclose) try { this.onclose(); } catch (_) {} }
  static requestPermission(cb) { if (cb) cb('granted'); return Promise.resolve('granted'); }
}
HBNotification.permission = 'granted';

try {
  Object.defineProperty(window, 'Notification', { value: HBNotification, writable: true, configurable: true });
} catch (_) { window.Notification = HBNotification; }

// Service-worker push notifications (Slack, WhatsApp, etc. use this path).
try {
  if (window.ServiceWorkerRegistration && ServiceWorkerRegistration.prototype.showNotification) {
    ServiceWorkerRegistration.prototype.showNotification = function (title, options) {
      report(title, options);
      return Promise.resolve();
    };
  }
} catch (_) {}

// Some apps gate on the Permissions API before they'll even call Notification.
try {
  if (navigator.permissions && navigator.permissions.query) {
    const orig = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (desc) =>
      desc && desc.name === 'notifications'
        ? Promise.resolve({ state: 'granted', onchange: null, addEventListener() {}, removeEventListener() {} })
        : orig(desc);
  }
} catch (_) {}
