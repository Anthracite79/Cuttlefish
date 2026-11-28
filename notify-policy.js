// Pure notification-policy decisions, kept free of Electron so they can be unit-tested.
// Used by main.js to decide, for each web notification an app fires, whether to show it
// and whether it should make a sound.

function withinSchedule(s, now) {
  if (!s || !s.enabled) return false;
  now = now || new Date();
  const cur = now.getHours() * 60 + now.getMinutes();
  const [fh, fm] = s.from.split(':').map(Number);
  const [th, tm] = s.to.split(':').map(Number);
  const from = fh * 60 + fm, to = th * 60 + tm;
  // from <= to: same-day window. Otherwise the window wraps past midnight (e.g. 22:00→08:00).
  return from <= to ? (cur >= from && cur < to) : (cur >= from || cur < to);
}

function mayNotify(appId, policy, now) {
  const a = (policy.apps && policy.apps[appId]) || {};
  if (a.notify === false) return { show: false, sound: false };          // app muted: hard no
  const dnd = policy.dnd || withinSchedule(policy.dndSchedule, now);
  if (dnd && a.muteInDnd !== false) return { show: false, sound: false }; // DND, unless app is exempt
  return { show: true, sound: a.sound !== false };
}

module.exports = { withinSchedule, mayNotify };
