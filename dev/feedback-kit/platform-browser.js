/* Feedback Kit platform connector: any browser (0.2).
   Works anywhere, including outside Claude: notes are kept in this browser on this device,
   pictures inside the notes, and exports are ordinary file downloads that any AI can be given.
   There is no way to check who is looking, so it shows the kit only when the settings say this
   development copy may be used without an identity check (FIT-005: set at fitting). */
(function (global) {
  'use strict';
  if (!global.FeedbackKit) return;
  var S = global.FeedbackKitSettings || {};
  var KEY = 'feedbackkit-notes-' + (S.appId || 'app'), DEL = 'feedbackkit-deleted-' + (S.appId || 'app');
  function markers() { try { return JSON.parse(global.localStorage.getItem(DEL) || '[]'); } catch (e) { return []; } }
  function list() { try { var v = global.localStorage.getItem(KEY); return v ? JSON.parse(v) : []; } catch (e) { return null; } }
  function full() { var e = new Error('storage full'); e.code = 'quota_exceeded'; return e; }   // SAV-020
  function write(l) { try { global.localStorage.setItem(KEY, JSON.stringify(l)); return true; } catch (e) { return false; } }
  var store = {
    list: function () { var l = list(); return l === null ? Promise.reject(new Error('no device storage')) : Promise.resolve(l); },
    isDeleted: function (id) { return Promise.resolve(markers().some(function (m) { return m.id === id; })); },
    temporary: function () { return false; },
    save: function (note) {
      var l = list(); if (l === null) return Promise.reject(new Error('no device storage'));
      if (markers().some(function (m) { return m.id === note.id; })) { var d = new Error('this note was deleted'); d.code = 'deleted'; return Promise.reject(d); } // SAV-019
      l = l.filter(function (n) { return n.id !== note.id; }); l.unshift(note);           // SAV-002: same ID, no duplicate
      return write(l) ? Promise.resolve(note) : Promise.reject(full());
    },
    change: function (note, fields, check) {                                              // SAV-025
      var l = list(); if (l === null) return Promise.reject(new Error('no device storage'));
      var i = l.findIndex(function (n) { return n.id === note.id; });
      if (i < 0) return Promise.reject(new Error('this note has been deleted'));
      var bad = check && check(l[i]); if (bad) return Promise.reject(bad);              // LOOP-021
      if ((l[i].revision || 1) !== (note.revision || 1)) { var e = new Error('this note was changed elsewhere, so your change wasn\'t saved'); e.code = 'changed elsewhere'; return Promise.reject(e); }
      for (var k in fields) l[i][k] = fields[k];
      l[i].revision = (l[i].revision || 1) + 1;
      return write(l) ? Promise.resolve(l[i]) : Promise.reject(full());
    },
    remove: function (note) {                                                     // SAV-013, SAV-014
      var mk = markers(); mk.push({ id: note.id, deleted: new Date().toISOString() });
      try { global.localStorage.setItem(DEL, JSON.stringify(mk)); } catch (e) {}
      var l = list() || []; write(l.filter(function (n) { return n.id !== note.id; })); return Promise.resolve();
    },
    pictureUrl: function (note) { return note.picture || ''; },
    usage: function () { var v = null; try { v = global.localStorage.getItem(KEY); } catch (e) {} return Promise.resolve('Using ' + ((v ? v.length * 2 : 0) / 1048576).toFixed(2) + ' MB (storage limit not available)'); }
  };
  global.FeedbackKit.addPlatform({
    name: 'this browser only',
    priority: 0,
    detect: function () { return Promise.resolve(list() === null ? null : this.make()); },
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
