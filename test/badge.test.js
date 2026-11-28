const { test } = require('node:test');
const assert = require('node:assert');
const { parseBadge } = require('../badge.js');

test('parses unread counts from real titles', () => {
  assert.equal(parseBadge('Inbox (12) - me@gmail.com'), 12);
  assert.equal(parseBadge('(5) Slack | general'), 5);
  assert.equal(parseBadge('WhatsApp [3]'), 3);
  assert.equal(parseBadge('Notion'), 0);
  assert.equal(parseBadge(''), 0);
  assert.equal(parseBadge(undefined), 0);
  assert.equal(parseBadge('Meet — version (2024.1)'), 0); // bracket must be a bare number, so version strings are ignored
});
