// Pull the unread count out of a tab title: "Inbox (12)", "(5) Slack", "Slack [3]".
// ponytail: title-regex heuristic — good for most apps; add per-app rules only if one lies.
function parseBadge(title) {
  const m = (title || '').match(/[(\[]\s*(\d+)\+?\s*[)\]]/);
  return m ? parseInt(m[1], 10) : 0;
}

if (typeof module !== 'undefined') module.exports = { parseBadge };
