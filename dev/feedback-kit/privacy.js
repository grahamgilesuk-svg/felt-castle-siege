/* Feedback Kit privacy checks (0.3). The same file in every app.
   Finds private details in text (PRV-005 to PRV-013), applying the edge rule (PRV-057) and
   treating overlapping matches as one detail (PRV-058). Used for automatic evidence, which is
   hidden as "[hidden]" (PRV-018), and for the owner's own words, which are only ever offered for
   removal (PRV-024 to PRV-027, PRV-042). Works in a browser and in Node for testing. */
(function (root) {
  'use strict';
  var ALNUM = /[A-Za-z0-9]/;
  function edgesPass(text, start, end) {                                          // PRV-057
    var before = start === 0 || !ALNUM.test(text.charAt(start - 1));
    var after = end >= text.length || !ALNUM.test(text.charAt(end));
    return before && after;
  }
  function all(re, text, test) {
    var out = [], m; re.lastIndex = 0;
    while ((m = re.exec(text))) {
      if (m[0].length === 0) { re.lastIndex++; continue; }
      if (!test || test(m[0])) out.push({ start: m.index, end: m.index + m[0].length });
    }
    return out;
  }
  function digits(s) { return s.replace(/\D/g, ''); }
  var BUILT_IN = [
    // PRV-005 email address
    function (t) { return all(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, t); },
    // PRV-006 phone: 10 or 11 digits from 0, or 44 and 10 more digits after + or 00
    function (t) {
      return all(/(?:\+|00)44[\s.\-]?(?:\(0\)[\s.\-]?)?(?:[\s.\-()]?\d){10}/g, t)
        .concat(all(/\(?0(?:[\s.\-()]?\d){9,10}/g, t, function (s) { var d = digits(s); return d.length === 10 || d.length === 11; }));
    },
    // PRV-007 any run of exactly 10 digits, plain or 3-3-4
    function (t) { return all(/\d{10}|\d{3}[ -]\d{3}[ -]\d{4}/g, t); },
    // PRV-008 National Insurance number
    function (t) { return all(/[A-Za-z]{2} ?\d{2} ?\d{2} ?\d{2} ?[A-Da-d]/g, t); },
    // PRV-009 full UK postcode
    function (t) { return all(/[A-Za-z]{1,2}\d[A-Za-z\d]? ?\d[A-Za-z]{2}/g, t); },
    // PRV-010 13 to 19 digits, spaces or hyphens allowed between digits
    function (t) { return all(/\d(?:[ -]?\d){12,18}/g, t); },
    // PRV-011 and PRV-012 sort codes and account numbers
    function (t) {
      var found = all(/\d{2}[-\s.]\d{2}[-\s.]\d{2}/g, t), lower = t.toLowerCase(), i = -1;
      while ((i = lower.indexOf('sort code', i + 1)) >= 0) {
        var from = i + 9, window = t.slice(from, from + 26), m = /\d{6}/.exec(window);
        if (m && m.index <= 20) found.push({ start: from + m.index, end: from + m.index + 6 });
      }
      var anchors = all(/account|acct|acc|a\/c/gi, t).map(function (a) { return a.end; })
        .concat(found.map(function (f) { return f.end; }));
      anchors.forEach(function (a) {
        var re = /\d{4} ?\d{4}/g, m; re.lastIndex = a;
        while ((m = re.exec(t)) && m.index - a <= 30) {
          if (m.index >= a) { found.push({ start: m.index, end: m.index + m[0].length }); break; }
        }
      });
      return found;
    }
  ];
  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function find(text, settings) {                                                 // every private detail in text
    text = String(text == null ? '' : text);
    var p = (settings && settings.privacy) || {}, spans = [];
    BUILT_IN.forEach(function (f) { spans = spans.concat(f(text)); });
    (p.privateWords || []).forEach(function (w) {                                 // PRV-013 words: any case, whole
      if (w) spans = spans.concat(all(new RegExp(escapeRe(w), 'gi'), text));
    });
    (p.privatePatterns || []).forEach(function (pat) {                            // PRV-013 patterns: exactly as written
      try { spans = spans.concat(all(new RegExp(pat, 'g'), text)); } catch (e) { /* a broken pattern is a fitting fault */ }
    });
    spans = spans.filter(function (s) { return edgesPass(text, s.start, s.end); });
    spans.sort(function (a, b) { return a.start - b.start || b.end - a.end; });
    var merged = [];                                                               // PRV-058
    spans.forEach(function (s) {
      var last = merged[merged.length - 1];
      if (last && s.start < last.end) last.end = Math.max(last.end, s.end);
      else merged.push({ start: s.start, end: s.end });
    });
    return merged.map(function (s) { return { start: s.start, end: s.end, text: text.slice(s.start, s.end) }; });
  }
  function replace(text, spans, word) {
    var out = '', at = 0;
    spans.forEach(function (s) { out += text.slice(at, s.start) + word; at = s.end; });
    return out + text.slice(at);
  }
  var api = {
    find: find,
    hide: function (text, settings) { text = String(text == null ? '' : text); var s = find(text, settings); return { text: replace(text, s, '[hidden]'), count: s.length }; },      // PRV-018
    remove: function (text, detail) {                                              // PRV-026: only that detail, nothing else
      var t = String(text), i = t.indexOf(detail);
      return i < 0 ? t : t.slice(0, i) + '[removed]' + t.slice(i + detail.length);
    },
    removeAll: function (text, settings) { text = String(text == null ? '' : text); return replace(text, find(text, settings), '[removed]'); }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FeedbackKitPrivacy = api;
})(typeof window !== 'undefined' ? window : this);
