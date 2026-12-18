/* Feedback Kit platform connector: Claude pages (0.2).
   Used when the app runs as a Claude page (ARC-008 to ARC-011, FIT-024). Notes go in the page's
   own store under an owner-only rule, pictures are stored separately, the owner is confirmed by
   Claude, exports use Claude's download permission, and the chat box asks Claude directly.
   Needs the page to declare: db (owner-only rule on "devnotes"), assets, user, downloads, and
   sample (with images) for the chat. */
(function (global) {
  'use strict';
  if (!global.FeedbackKit) return;
  var COL = 'devnotes';
  function dataUrlToBlob(u) {
    var parts = u.split(','), bin = atob(parts[1]), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: 'image/jpeg' });
  }
  function makeStore(db, assets) {
    return {
      list: function () {
        return db.collection(COL).get().then(function (snap) {
          var out = snap.docs.map(function (d) { return d.data(); });
          out.sort(function (x, y) { return x.created < y.created ? 1 : -1; });
          return out;
        });
      },
      save: function (note) {                                                       // SAV-001: note first, then picture
        var pic = note.picture, rec = JSON.parse(JSON.stringify(note));
        delete rec.picture;
        rec.pictureId = rec.pictureId || '';
        if (pic && !rec.pictureId) { rec.pictureStatusUnderlying = rec.pictureStatus; rec.pictureStatus = 'pending'; }
        return db.doc(COL + '/' + note.id).set(rec).then(function () {
          if (!pic || rec.pictureId || !assets) return rec;
          return assets.upload(dataUrlToBlob(pic), { type: 'image/jpeg' }).then(function (r) {
            rec.pictureId = r.id; rec.pictureStatus = rec.pictureStatusUnderlying; delete rec.pictureStatusUnderlying; // SAV-017
            rec.revision += 1;
            return db.doc(COL + '/' + note.id).set(rec).then(function () { return rec; });
          }, function (err) {
            rec.pictureStatus = 'failed: upload (' + (err && err.code || 'error') + ')';   // SAV-022
            return db.doc(COL + '/' + note.id).set(rec).then(function () { return rec; });
          });
        });
      },
      remove: function (note) {                                                     // SAV-013
        return db.doc(COL + '/' + note.id).delete().then(function () {
          if (note.pictureId && assets) return assets.delete(note.pictureId).catch(function () {});
        });
      },
      // SAV-025: change only the fields that changed, after reading the note again, and refuse
      // the change if the note has moved on since it was shown (another device or Claude).
      change: function (note, fields) {
        var ref = db.doc(COL + '/' + note.id);
        return ref.get().then(function (snap) {
          if (!snap.exists) throw new Error('this note has been deleted');
          var now = snap.data();
          if ((now.revision || 1) !== (note.revision || 1)) {
            var e = new Error('this note was changed elsewhere, so your change wasn\'t saved'); e.code = 'changed elsewhere'; throw e;
          }
          var upd = {}; for (var k in fields) upd[k] = fields[k];
          upd.revision = (now.revision || 1) + 1;
          return (ref.update ? ref.update(upd) : ref.set(Object.assign({}, now, upd))).then(function () { return Object.assign({}, now, upd); });
        });
      },
      pictureUrl: function (note) { return note.pictureId ? '/_blob/' + note.pictureId : ''; },
      withPicture: function (n) {                                                   // pictures go into export files (HND-003)
        if (n.picture || !n.pictureId) return Promise.resolve(n);
        return fetch('/_blob/' + n.pictureId).then(function (r) { return r.blob(); }).then(function (b) {
          return new Promise(function (res) { var fr = new FileReader(); fr.onload = function () { var c = JSON.parse(JSON.stringify(n)); c.picture = fr.result; res(c); }; fr.onerror = function () { res(n); }; fr.readAsDataURL(b); });
        }).catch(function () { return n; });
      },
      usage: function () {
        if (!assets) return Promise.resolve('Pictures can\'t be stored here.');
        return assets.list().then(function (r) {                                     // SAV-008, SAV-015, SAV-024
          var u = r.usage;
          var line = 'Using ' + (u.bytes / 1048576).toFixed(2) + ' MB of ' + (u.maxBytes / 1048576).toFixed(0) + ' MB' +
            (u.maxFiles ? ', ' + u.files + ' of ' + u.maxFiles + ' pictures' : '');
          var share = Math.max(u.maxBytes ? u.bytes / u.maxBytes : 0, u.maxFiles ? u.files / u.maxFiles : 0);
          return share >= 0.8 ? line + '. Storage is nearly full. Clear old notes to make room.' : line;
        }, function () { return 'Using an unknown amount (storage limit not available)'; });
      }
    };
  }
  function makeAsk(sample) {
    if (!sample) return null;
    return function (msgs, o) {
      var opts = { cache: false, onText: function (u) { if (o.onText) o.onText(u.text); } };
      if (o.tools && o.tools.length) opts.tools = o.tools;
      var withPic = (o.picture && sample.limits) ? sample.limits().then(function (l) { return l && l.images ? [o.picture] : null; }, function () { return null; }) : Promise.resolve(null);
      return withPic.then(function (imgs) { if (imgs) opts.images = imgs; return sample(msgs, opts); }).then(function (r) { return r.text; });
    };
  }
  global.FeedbackKit.addPlatform({
    name: 'Claude page store',
    priority: 10,
    detect: function () {
      var C = global.claude;
      if (!C || typeof C.use !== 'function') return Promise.resolve(null);
      return Promise.all([C.use('user'), C.use('db'), C.use('assets'), C.use('downloads'), C.use('sample')]).then(function (r) {
        var user = r[0], db = r[1], downloads = r[3];
        if (!db) return null;                                                       // fall back to the next platform
        return {
          name: 'Claude page store',
          store: makeStore(db, r[2]),
          isOwner: function () { return user ? user.isOwner().then(function (v) { return v === true; }, function () { return false; }) : Promise.resolve(false); }, // ARC-010
          saveFile: function (name, data) {                                         // ARC-011: a Blob or text
            if (!downloads) return Promise.reject(new Error('downloads unavailable'));
            return downloads.save({ filename: name, data: data }).then(function () { return 'Exported "' + name + '".'; });
          },
          ask: makeAsk(r[4]),
          aiName: 'Claude',
          aiCostNote: 'Each question uses some of your Claude allowance.'
        };
      });
    }
  });
})(typeof window !== 'undefined' ? window : this);
