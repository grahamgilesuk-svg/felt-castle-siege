// Release check (GEN-013, GEN-019): run before anything is pushed to main, which publishes the live game.
// Fails if any part of the Feedback Kit, its settings, its recording or its replay code is in the public files.
// Usage: node dev/release_check.cjs
'use strict';
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const PUBLIC = ['index.html', 'felt_castle_siege.html'];
const MARKS = [/FeedbackKit/, /feedback-kit/i, /fk-btn/, /fk-panel/, /devnotes/, /simulate_ahead/, /FeltSiegeConnection|felt_castle_siege_connection/, /html2canvas/, /developmentFlag/];
let bad = 0;
for (const f of PUBLIC) {
  const t = fs.readFileSync(path.join(root, f), 'utf8');
  const hits = MARKS.filter(m => m.test(t)).map(String);
  console.log((hits.length ? 'FAIL ' : 'PASS ') + f + (hits.length ? ' contains ' + hits.join(', ') : ' contains no part of the kit'));
  if (hits.length) bad++;
}
const a = fs.readFileSync(path.join(root, PUBLIC[0])), b = fs.readFileSync(path.join(root, PUBLIC[1]));
const same = a.equals(b); console.log((same ? 'PASS ' : 'FAIL ') + 'index.html and felt_castle_siege.html are identical'); if (!same) bad++;
console.log(bad ? '\nRelease check FAILED: do not push to main.' : '\nRelease check passed.');
process.exit(bad ? 1 : 0);
