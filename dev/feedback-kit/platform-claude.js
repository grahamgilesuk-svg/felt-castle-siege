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
  var S = global.FeedbackKitSettings || {};
  var PICS = 'feedbackkit-pics-' + (S.appId || 'app');                          // device copies of pictures not yet stored
  var HOLDER = 'kit-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  var PERMANENT = ['invalid_argument', 'quota_exceeded', 'revoked', 'not_granted', 'capability_disabled', 'capability_removed', 'transform_error', 'deleted', 'changed elsewhere'];
  function temporary(err) {                                                     // worth trying again later: the store's own
    var c = err && err.code;                                                    // codes only, unknown codes counting as
    return typeof c === 'string' && PERMANENT.indexOf(c) < 0;                   // "unavailable"; an error with no code is a fault
  }
  function picsGet() { try { return JSON.parse(global.localStorage.getItem(PICS) || '{}'); } catch (e) { return {}; } }
  function picsSet(m) { try { global.localStorage.setItem(PICS, JSON.stringify(m)); return true; } catch (e) { return false; } }
  function blobToDataUrl(b) { return new Promise(function (res) { var fr = new FileReader(); fr.onload = function () { res(fr.result); }; fr.onerror = function () { res(''); }; fr.readAsDataURL(b); }); }
  function makeStore(db, assets) {
    function ref(id) { return db.doc(COL + '/' + id); }
    function marker(id) { return db.doc(COL + '/del-' + id); }
    function isDeleted(id) { return marker(id).get().then(function (s) { return !!s.exists; }); }
    function withLease(id, work) {                                              // one kit writer at a time per note (SAV-025)
      var r = ref(id);
      if (typeof r.acquire !== 'function') return work();
      var tries = 0;
      function attempt() {
        return r.acquire({ holder: HOLDER, ttlMs: 5000 }).then(function (a) {
          if (a && a.acquired) return work();
          if (++tries >= 10) { var e = new Error('the note is busy on another device'); e.code = 'busy'; throw e; }
          return new Promise(function (res) { setTimeout(res, 300); }).then(attempt);
        });
      }
      return attempt();
    }
    function uploadPicture(id, dataUrl) {                                       // SAV-017, SAV-019, SAV-022, PRV-079
      return assets.upload(dataUrlToBlob(dataUrl), { type: 'image/jpeg' }).then(function (r) {
        return isDeleted(id).then(function (gone) {
          if (gone) return assets.delete(r.id).catch(function () {}).then(function () { var m = picsGet(); delete m[id]; picsSet(m); return 'deleted'; });
          return withLease(id, function () {
            return ref(id).get().then(function (s) {
              if (!s.exists) return assets.delete(r.id).catch(function () {}).then(function () { return 'deleted'; });
              var now = s.data();
              return ref(id).update({ pictureId: r.id, pictureStatus: now.pictureStatusUnderlying || now.pictureStatus, pictureStatusUnderlying: null, revision: (now.revision || 1) + 1 });
            });
          }).then(function (x) { if (x !== 'deleted') { var m = picsGet(); delete m[id]; picsSet(m); } return x || 'stored'; });
        });
      }, function (err) {
        var m = picsGet(); m[id] = { data: dataUrl, permanent: !temporary(err) }; picsSet(m);   // keep the device copy
        if (temporary(err)) return 'pending';
        return ref(id).update({ pictureStatus: 'failed: upload (' + (err && err.code || 'error') + ')', pictureStatusUnderlying: null }).then(function () { return 'failed'; });
      });
    }
    return {
      list: function () {
        return db.collection(COL).get().then(function (snap) {
          var out = snap.docs.map(function (d) { return d.data(); }).filter(function (n) { return n && !n.deletedMarker; });
          out.sort(function (x, y) { return x.created < y.created ? 1 : -1; });
          return out;
        });
      },
      isDeleted: isDeleted,
      temporary: temporary,
      save: function (note) {                                                   // SAV-001: note first, then picture
        var pic = note.picture, rec = JSON.parse(JSON.stringify(note));
        delete rec.picture;
        rec.pictureId = rec.pictureId || '';
        if (pic && !rec.pictureId) { rec.pictureStatusUnderlying = rec.pictureStatus; rec.pictureStatus = 'pending'; }
        return isDeleted(note.id).then(function (gone) {                        // SAV-019: a deleted note never comes back
          if (gone) { var e = new Error('this note was deleted'); e.code = 'deleted'; throw e; }
          return ref(note.id).set(rec);
        }).then(function () {
          if (!pic || rec.pictureId || !assets) return rec;
          return uploadPicture(note.id, pic).then(function () { return rec; });
        });
      },
      retryPictures: function () {                                              // SAV-012: pending pictures again
        var m = picsGet(), ids = Object.keys(m).filter(function (k) { return !m[k].permanent; });
        return ids.reduce(function (chain, id) { return chain.then(function () { return uploadPicture(id, m[id].data); }); }, Promise.resolve());
      },
      remove: function (note) {                                                 // SAV-013, SAV-014: marker first, then the note
        return marker(note.id).set({ deletedMarker: true, id: note.id, deleted: new Date().toISOString() }).then(function () {
          return ref(note.id).delete();
        }).then(function () {
          var m = picsGet(); delete m[note.id]; picsSet(m);
          if (note.pictureId && assets) return assets.delete(note.pictureId).catch(function () {});
        });
      },
      change: function (note, fields, check) {                                         // SAV-011, SAV-025
        return withLease(note.id, function () {
          return ref(note.id).get().then(function (snap) {
            if (!snap.exists) throw new Error('this note has been deleted');
            var now = snap.data();
            var bad = check && check(now); if (bad) throw bad;                       // LOOP-021
            if ((now.revision || 1) !== (note.revision || 1)) {
              var e = new Error('this note was changed elsewhere, so your change wasn\'t saved'); e.code = 'changed elsewhere'; throw e;
            }
            var upd = {}; for (var k in fields) upd[k] = fields[k];
            upd.revision = (now.revision || 1) + 1;
            return ref(note.id).update(upd).then(function () { return Object.assign({}, now, upd); });
          });
        });
      },
      pictureUrl: function (note) { var m = picsGet(); return note.pictureId ? '/_blob/' + note.pictureId : (m[note.id] ? m[note.id].data : ''); },
      withPicture: function (n) {                                               // pictures go into export files (HND-003, PRV-079)
        if (n.picture) return Promise.resolve(n);
        var m = picsGet();
        if (!n.pictureId) { if (!m[n.id]) return Promise.resolve(n); var c0 = JSON.parse(JSON.stringify(n)); c0.picture = m[n.id].data; return Promise.resolve(c0); }
        return fetch('/_blob/' + n.pictureId).then(function (r) { return r.blob(); }).then(blobToDataUrl).then(function (d) {
          var c = JSON.parse(JSON.stringify(n)); if (d) c.picture = d; return c;
        }).catch(function () { return n; });
      },
      usage: function () {
        if (!assets) return Promise.resolve('Pictures can\'t be stored here.');
        return Promise.all([assets.list(), db.collection(COL).get().then(function (s) { return s.docs.length; }, function () { return null; })]).then(function (r) {  // SAV-008, SAV-015, SAV-024
          var u = r[0].usage, docs = r[1], DOC_LIMIT = 25000;
          var line = 'Using ' + (u.bytes / 1048576).toFixed(2) + ' MB of ' + (u.maxBytes / 1048576).toFixed(0) + ' MB' +
            (u.maxFiles ? ', ' + u.files + ' of ' + u.maxFiles + ' pictures' : '') + (docs != null ? ', ' + docs + ' of ' + DOC_LIMIT + ' notes' : '');
          var share = Math.max(u.maxBytes ? u.bytes / u.maxBytes : 0, u.maxFiles ? u.files / u.maxFiles : 0, docs != null ? docs / DOC_LIMIT : 0);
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
