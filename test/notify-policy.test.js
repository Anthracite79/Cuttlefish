const { test } = require('node:test');
const assert = require('node:assert');
const { withinSchedule, mayNotify } = require('../notify-policy.js');

const at = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); const d = new Date(2026, 0, 1, h, m); return d; };

test('overnight quiet-hours window wraps past midnight', () => {
  const s = { enabled: true, from: '22:00', to: '08:00' };
  assert.equal(withinSchedule(s, at('23:30')), true);  // late night
  assert.equal(withinSchedule(s, at('02:00')), true);  // after midnight
  assert.equal(withinSchedule(s, at('07:59')), true);  // just before end
  assert.equal(withinSchedule(s, at('08:00')), false); // boundary is exclusive
  assert.equal(withinSchedule(s, at('12:00')), false); // midday
  assert.equal(withinSchedule({ enabled: false, from: '22:00', to: '08:00' }, at('23:30')), false);
});

test('same-day window does not wrap', () => {
  const s = { enabled: true, from: '09:00', to: '17:00' };
  assert.equal(withinSchedule(s, at('12:00')), true);
  assert.equal(withinSchedule(s, at('08:00')), false);
  assert.equal(withinSchedule(s, at('18:00')), false);
});

test('a muted app never notifies, even with sound on', () => {
  const pol = { dnd: false, dndSchedule: { enabled: false }, apps: { a: { notify: false, sound: true } } };
  assert.deepEqual(mayNotify('a', pol), { show: false, sound: false });
});

test('default app notifies with sound', () => {
  const pol = { dnd: false, dndSchedule: { enabled: false }, apps: { a: {} } };
  assert.deepEqual(mayNotify('a', pol), { show: true, sound: true });
});

test('sound can be turned off while still showing', () => {
  const pol = { dnd: false, dndSchedule: { enabled: false }, apps: { a: { sound: false } } };
  assert.deepEqual(mayNotify('a', pol), { show: true, sound: false });
});

test('manual DND suppresses normal apps but exempt apps still get through', () => {
  const pol = { dnd: true, dndSchedule: { enabled: false }, apps: { normal: {}, exempt: { muteInDnd: false } } };
  assert.equal(mayNotify('normal', pol).show, false);          // silenced by DND
  assert.equal(mayNotify('exempt', pol).show, true);           // opted out of DND
});

test('scheduled quiet hours suppress like manual DND', () => {
  const pol = { dnd: false, dndSchedule: { enabled: true, from: '22:00', to: '08:00' }, apps: { a: {} } };
  assert.equal(mayNotify('a', pol, at('23:00')).show, false);  // inside quiet hours
  assert.equal(mayNotify('a', pol, at('12:00')).show, true);   // outside quiet hours
});
