/* Feedback Kit platform connector: any browser (0.3).
   Works anywhere, including outside Claude: notes are kept in this browser on this device,
   pictures inside the notes, and exports are ordinary files that any AI can be given.
   There is no way to check who is looking, so it shows the kit only when the settings say this
   development copy may be used without an identity check (ARC-016: a private copy only).
   Each note and each deletion marker is its own stored item, so two open copies of the app
   can't overwrite each other's lists (R-028 finding 25); writes to one note are serialised
   with the browser's own locks where it has them. */
(function (global) {
  'use strict';
  if (!global.FeedbackKit) return;
  var S = global.FeedbackKitSettings || {};
  var APP = S.appId || 'app', NOTE = 'feedbackkit-note-' + APP + '-', DEL = 'feedbackkit-del-' + APP + '-';
  var OLD_LIST = 'feedbackkit-notes-' + APP, OLD_DEL = 'feedbackkit-deleted-' + APP;
  var ls = function () { try { return global.localStorage; } catch (e) { return null; } };
  function err(code, msg) { var e = new Error(msg); e.code = code; return e; }
  function get(k) { var s = ls(); if (!s) return null; try { var v = s.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
  function put(k, v) { var s = ls(); if (!s) throw err('no device storage', 'no device storage'); try { s.setItem(k, JSON.stringify(v)); } catch (e) { throw err('quota_exceeded', 'storage full'); } }   // SAV-020
  function del(k) { var s = ls(); if (!s) throw err('no device storage', 'no device storage'); s.removeItem(k); if (s.getItem(k) !== null) throw err('partial', 'couldn\'t be removed'); }
  function keys(prefix) { var s = ls(), out = []; if (!s) return out; for (var i = 0; i < s.length; i++) { var k = s.key(i); if (k && k.indexOf(prefix) === 0) out.push(k); } return out; }
  (function migrate() {                                                              // kit 0.2 kept one list; move it to one item per note
    var s = ls(); if (!s) return;
    try {
      var l = JSON.parse(s.getItem(OLD_LIST) || 'null'), d = JSON.parse(s.getItem(OLD_DEL) || 'null');
      if (Array.isArray(l)) { l.forEach(function (n) { if (n && n.id && !s.getItem(NOTE + n.id)) s.setItem(NOTE + n.id, JSON.stringify(n)); }); s.removeItem(OLD_LIST); }
      if (Array.isArray(d)) { d.forEach(function (m) { if (m && m.id) s.setItem(DEL + m.id, JSON.stringify(m)); }); s.removeItem(OLD_DEL); }
    } catch (e) {}
  })();
  function locked(id, work) {                                                         // one writer per note across this browser's windows
    var L = global.navigator && global.navigator.locks;
    return L && L.request ? L.request('feedbackkit-' + APP + '-' + id, function () { return Promise.resolve().then(work); }) : Promise.resolve().then(work);
  }
  function deleted(id) { return !!get(DEL + id); }
  var store = {
    list: function () {
      if (!ls()) return Promise.reject(err('no device storage', 'no device storage'));
      var out = keys(NOTE).map(function (k) { return get(k); }).filter(function (n) { return n && !deleted(n.id); });   // the marker wins on reading
      out.sort(function (x, y) { return x.created < y.created ? 1 : -1; });
      return Promise.resolve(out);
    },
    isDeleted: function (id) { return Promise.resolve(deleted(id)); },
    temporary: function () { return false; },
    save: function (note) {                                                           // never replaces a copy at the same or a higher revision
      return locked(note.id, function () {
        if (deleted(note.id)) throw err('deleted', 'this note was deleted');           // SAV-019
        var now = get(NOTE + note.id);
        if (now && (now.revision || 1) >= (note.revision || 1)) return { outcome: (now.revision || 1) > (note.revision || 1) ? 'a newer copy was already saved' : 'already saved' };
        put(NOTE + note.id, note);
        return { outcome: 'saved' };
      });
    },
    change: function (note, fields, check) {                                          // SAV-011, SAV-025
      return locked(note.id, function () {
        var now = get(NOTE + note.id);
        if (!now || deleted(note.id)) throw err('deleted', 'this note has been deleted');
        var bad = check && check(now); if (bad) throw bad;                             // LOOP-021
        if ((now.revision || 1) !== (note.revision || 1)) throw err('changed elsewhere', 'this note was changed elsewhere, so your change wasn\'t saved');
        for (var k in fields) now[k] = fields[k];
        now.revision = (now.revision || 1) + 1;
        put(NOTE + note.id, now);
        return now;
      });
    },
    remove: function (note) {                                                         // SAV-013, SAV-014: marker first, each step confirmed
      return locked(note.id, function () {
        put(DEL + note.id, { id: note.id, deleted: new Date().toISOString() });
        del(NOTE + note.id);
        return { outcome: 'deleted' };
      });
    },
    pictureUrl: function (note) { return note.picture || ''; },
    usage: function () {                                                              // everything the kit keeps on this device, not just notes
      var s = ls(), bytes = 0; if (s) for (var i = 0; i < s.length; i++) { var k = s.key(i); if (k && k.indexOf('feedbackkit-') === 0) bytes += (k.length + (s.getItem(k) || '').length) * 2; }
      return Promise.resolve('Using ' + (bytes / 1048576).toFixed(2) + ' MB on this device (storage limit not available)');
    }
  };
  global.FeedbackKit.addPlatform({
    name: 'this browser only',
    priority: 0,
    detect: function () { return Promise.resolve(ls() ? this.make() : null); },        // checks storage exists without reading any note
    make: function () {
      return {
        name: 'this browser only',
        store: store,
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
