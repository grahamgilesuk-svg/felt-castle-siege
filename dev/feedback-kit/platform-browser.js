/* Feedback Kit platform connector: any browser (0.5).
   Works anywhere, including outside Claude: notes are kept in this browser on this device as
   never-changed revision records (store-revlog.js), pictures as separate stored items, and exports
   are ordinary files that any AI can be given.
   There is no way to check who is looking, so it shows the kit only when the settings say this
   development copy may be used without an identity check (ARC-016: a private copy only).
   Notes in the older browser formats (one list, or one item per note) are read only and moved
   across; the old items are never changed or deleted. */
(function (global) {
  'use strict';
  if (!global.FeedbackKit) return;
  var S = global.FeedbackKitSettings || {};
  var APP = S.appId || 'app', REC = 'feedbackkit-rec-' + APP + '-', IMG = 'feedbackkit-img-' + APP + '-';
  var ls = function () { try { return global.localStorage; } catch (e) { return null; } };
  function err(code, msg) { var e = new Error(msg); e.code = code; return e; }
  function keys(prefix) { var s = ls(), out = []; if (!s) return out; for (var i = 0; i < s.length; i++) { var k = s.key(i); if (k && k.indexOf(prefix) === 0) out.push(k); } return out; }
  function put(k, v) { var s = ls(); if (!s) throw err('temporary', 'no device storage'); try { s.setItem(k, v); } catch (e) { throw err('full', 'storage full'); } }
  var records = {
    limit: { records: 25000 },
    put: function (name, text) { return Promise.resolve().then(function () { put(REC + name, text); }); },
    get: function (name) { return Promise.resolve().then(function () { var s = ls(); if (!s) throw err('temporary', 'no device storage'); return s.getItem(REC + name); }); },
    list: function () { return Promise.resolve().then(function () { var s = ls(); if (!s) throw err('temporary', 'no device storage'); return { items: keys(REC).map(function (k) { return { name: k.slice(REC.length), text: s.getItem(k) }; }), complete: true }; }); },
    del: function (name) { return Promise.resolve().then(function () { var s = ls(); if (!s) throw err('temporary', 'no device storage'); s.removeItem(REC + name); if (s.getItem(REC + name) !== null) throw err('temporary', 'couldn\'t be removed'); }); }
  };
  function rand() { var a = new Uint8Array(12); (global.crypto || {}).getRandomValues(a); return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
  var pictures = {
    upload: function (dataUrl) { return Promise.resolve().then(function () { var id = rand(); put(IMG + id, dataUrl); return id; }); },
    remove: function (id) { return Promise.resolve().then(function () { var s = ls(); if (s) s.removeItem(IMG + id); return { deleted: true }; }); },
    list: function () { return Promise.resolve(keys(IMG).map(function (k) { return k.slice(IMG.length); })); },
    url: function (id) { var s = ls(); return (s && s.getItem(IMG + id)) || ''; }
  };
  var legacy = {
    notes: function () {
      var s = ls(); if (!s) return Promise.resolve([]);
      var out = {}, l;
      try { l = JSON.parse(s.getItem('feedbackkit-notes-' + APP) || 'null'); } catch (e) { l = null; }
      if (Array.isArray(l)) l.forEach(function (n) { if (n && n.id) out[n.id] = n; });
      keys('feedbackkit-note-' + APP + '-').forEach(function (k) { try { var n = JSON.parse(s.getItem(k)); if (n && n.id) out[n.id] = n; } catch (e) {} });
      return Promise.resolve(Object.keys(out).map(function (k) { return out[k]; }));
    },
    deleted: function () {
      var s = ls(); if (!s) return Promise.resolve([]);
      var ids = [], d;
      try { d = JSON.parse(s.getItem('feedbackkit-deleted-' + APP) || 'null'); } catch (e) { d = null; }
      if (Array.isArray(d)) d.forEach(function (m) { if (m && m.id) ids.push(m.id); });
      keys('feedbackkit-del-' + APP + '-').forEach(function (k) { ids.push(k.slice(('feedbackkit-del-' + APP + '-').length)); });
      return Promise.resolve(ids);
    }
  };
  global.FeedbackKit.addPlatform({
    name: 'this browser only',
    priority: 0,
    detect: function () { return Promise.resolve(ls() ? this.make() : null); },        // checks storage exists without reading any note
    make: function () {
      return {
        name: 'this browser only',
        store: global.FeedbackKitRevStore.make({ settings: S, records: records }),   // pictures live inside each version's record (S-38)
        isOwner: function () { return Promise.resolve(S.allowWithoutIdentityCheck === true); },
        saveFile: function (name, data) {
          var a = document.createElement('a');
          a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: 'application/json' }));
          a.download = name; document.body.appendChild(a); a.click(); a.remove();
          return Promise.resolve('Export started: "' + name + '". If no file appears, use "Copy all notes" instead (it leaves out the pictures).');
        },
        ask: null                                                                        // no AI chat without a platform that offers one
      };
    }
  });
})(typeof window !== 'undefined' ? window : this);
