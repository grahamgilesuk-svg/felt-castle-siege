// Checks the Feedback Kit's private-detail finder with made-up details only (PRV-005 to PRV-013, PRV-057, PRV-058).
'use strict';
const P = require('./feedback-kit/privacy.js');
let fails = 0;
function found(text, expect, settings) {
  const got = P.find(text, settings).map(s => s.text);
  const ok = JSON.stringify(got) === JSON.stringify(expect);
  console.log((ok ? 'PASS ' : 'FAIL ') + JSON.stringify(text) + ' → ' + JSON.stringify(got) + (ok ? '' : '   expected ' + JSON.stringify(expect)));
  if (!ok) fails++;
}
// Each built-in pattern, with made-up values
found('Write to jo.bloggs+test@example.co.uk today', ['jo.bloggs+test@example.co.uk']);
found('Ring 01632 960123 please', ['01632 960123']);
found('Mobile 07700-900-123', ['07700-900-123']);
found('Call +44 (0)20 7946 0018', ['+44 (0)20 7946 0018']);
found('Or 0044 7700 900123', ['0044 7700 900123']);
found('NHS number 943 476 5919', ['943 476 5919']);
found('number 9434765919 here', ['9434765919']);
found('NI QQ 12 34 56 C and qq123456c', ['QQ 12 34 56 C', 'qq123456c']);
found('Lives near AB1 2CD and ec1a1bb', ['AB1 2CD', 'ec1a1bb']);
found('Card 4000 0000 0000 0002', ['4000 0000 0000 0002']);
found('Sort code 12-34-56', ['12-34-56']);
found('sort code is 123456', ['123456']);
found('Account 1234 5678 and acc: 87654321', ['1234 5678', '87654321']);
found('Paid from 12-34-56 12345678', ['12-34-56 12345678']);          // sort code and account join into one detail (PRV-058)
// The owner's private words and patterns (PRV-013)
const S = { privacy: { privateWords: ['Ann Example'], privatePatterns: ['CASE-\\d{4}'] } };
found('Spoke to ANN EXAMPLE about CASE-0042, not case-0042', ['ANN EXAMPLE', 'CASE-0042'], S);
// Edges (PRV-057): no match inside a longer word or number
found('Order ref X01632960123Y', []);
found('Version 2.0.1 build 12345', []);
found('Level 3 score 450 at step 733', []);
found('The boulder went through the wooden block', []);
found('Ten digits inside 12345678901 eleven', []);
// Hiding and removing
const h = P.hide('Email jo@example.com or ring 01632 960123.');
console.log((h.text === 'Email [hidden] or ring [hidden].' && h.count === 2 ? 'PASS' : (fails++, 'FAIL')) + ' hide → ' + h.text);
const r = P.remove('Tell jo@example.com and jo@example.com again', 'jo@example.com');
console.log((r === 'Tell [removed] and jo@example.com again' ? 'PASS' : (fails++, 'FAIL')) + ' remove one detail, nothing else changed → ' + r);
console.log('\n' + fails + ' failure(s)');
process.exit(fails ? 1 : 0);
