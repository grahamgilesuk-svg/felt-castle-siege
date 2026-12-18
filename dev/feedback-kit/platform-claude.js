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
  var PERMANENT = ['invalid_argument', 'quota_exceeded', 'revoked', 'not_granted', 'capability_disabled', 'capability_removed', 'transform_error', 'deleted', 'changed elsewhere', 'unguarded'];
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
    function err(code, msg) { var e = new Error(msg); e.code = code; return e; }
    // One guarded route for every write to a note (R-028 findings 18 to 20): a lock inside this page,
    // so the kit's own operations on one note run one at a time, and the store's lease across devices.
    // Without a lease nothing is written: no operation continues unguarded.
    var locks = {};
    function guarded(id, work) {
      var prev = locks[id] || Promise.resolve();
      var run = prev.catch(function () {}).then(function () {
        var r = ref(id);
        if (typeof r.acquire !== 'function') throw err('unguarded', 'the store offers no lease, so nothing was written');
        var tries = 0;
        function attempt() {
          return r.acquire({ holder: HOLDER, ttlMs: 15000 }).then(function (a) {
            if (a && a.acquired) return work();
            if (++tries >= 10) throw err('busy', 'the note is busy on another device');
            return new Promise(function (res) { setTimeout(res, 400); }).then(attempt);
          });
        }
        return attempt();
      });
      locks[id] = run.then(function () {}, function () {});
      return run;
    }
    function picsGetSafe() { return picsGet(); }
    function keepCopy(id, dataUrl, permanent) { var m = picsGet(); m[id] = { data: dataUrl, permanent: !!permanent }; return picsSet(m); }
    function dropCopy(id) { var m = picsGet(); if (m[id]) { delete m[id]; picsSet(m); } }
    function uploadPicture(id, dataUrl) {                                       // SAV-017, SAV-019, SAV-022, PRV-079
      return assets.upload(dataUrlToBlob(dataUrl), { type: 'image/jpeg' }).then(function (up) {
        return guarded(id, function () {
          return Promise.all([isDeleted(id), ref(id).get()]).then(function (r) {
            var gone = r[0], snap = r[1];
            if (gone || !snap.exists) return assets.delete(up.id).catch(function () {}).then(function () { dropCopy(id); return 'deleted'; });
            var now = snap.data();
            if (now.pictureId && now.pictureId !== up.id) return assets.delete(up.id).catch(function () {}).then(function () { dropCopy(id); return 'already stored'; }); // no stray second picture
            return ref(id).update({ pictureId: up.id, pictureStatus: now.pictureStatusUnderlying || now.pictureStatus, pictureStatusUnderlying: null, revision: (now.revision || 1) + 1 })
              .then(function () { dropCopy(id); return 'stored'; });
          });
        });
      }, function (e) {
        var permanent = !temporary(e), kept = keepCopy(id, dataUrl, permanent);   // keep the device copy, and check it was kept
        if (!permanent && kept) return 'pending';
        var status = kept ? 'failed: upload (' + (e && e.code || 'error') + ')' : 'failed: picture lost (it couldn\'t be kept on this device either)';
        return guarded(id, function () {
          return ref(id).get().then(function (snap) {
            if (!snap.exists) return 'deleted';
            var now = snap.data();
            return ref(id).update({ pictureStatus: status, pictureStatusUnderlying: null, revision: (now.revision || 1) + 1 }).then(function () { return 'failed'; });
          });
        });
      });
    }
    return {
      list: function () {
        return db.collection(COL).get().then(function (snap) {
          var all = snap.docs.map(function (d) { return d.data(); }).filter(Boolean), dead = {};
          all.forEach(function (n) { if (n.deletedMarker) dead[n.id] = true; });
          var out = all.filter(function (n) { return !n.deletedMarker && !dead[n.id]; });   // the marker wins on reading too
          all.forEach(function (n) { if (!n.deletedMarker && dead[n.id]) guarded(n.id, function () { return ref(n.id).delete(); }).catch(function () {}); });
          out.sort(function (x, y) { return x.created < y.created ? 1 : -1; });
          return out;
        });
      },
      isDeleted: isDeleted,
      temporary: temporary,
      // Saving a new note, a retry of one, or a restored one. It never replaces a copy already in the
      // store: an existing note at the same or a higher revision means this copy is old or already saved.
      save: function (note) {                                                   // SAV-001, SAV-002, SAV-003, SAV-019
        var pic = note.picture, rec = JSON.parse(JSON.stringify(note));
        delete rec.picture;
        rec.pictureId = rec.pictureId || '';
        if (pic && !rec.pictureId) { rec.pictureStatusUnderlying = rec.pictureStatus; rec.pictureStatus = 'pending'; }
        return guarded(note.id, function () {
          return Promise.all([isDeleted(note.id), ref(note.id).get()]).then(function (r) {
            if (r[0]) throw err('deleted', 'this note was deleted');
            if (r[1].exists) {
              var now = r[1].data();
              if ((now.revision || 1) >= (rec.revision || 1)) return { outcome: (now.revision || 1) > (rec.revision || 1) ? 'a newer copy was already saved' : 'already saved', needsPicture: !!pic && !now.pictureId && now.pictureStatus === 'pending' };
            }
            return ref(note.id).set(rec).then(function () { return { outcome: 'saved', needsPicture: !!pic }; });
          });
        }).then(function (res) {
          if (!res.needsPicture || !assets) return res;
          return uploadPicture(note.id, pic).then(function (p) { res.picture = p; return res; });
        });
      },
      retryPictures: function () {                                              // SAV-012: pending pictures again
        var m = picsGet(), ids = Object.keys(m).filter(function (k) { return !m[k].permanent; });
        return ids.reduce(function (chain, id) { return chain.then(function () { return uploadPicture(id, m[id].data).catch(function () {}); }); }, Promise.resolve())
          .then(function () {                                                    // finish deletions whose picture couldn't be removed
            return db.collection(COL).get().then(function (snap) {
              return snap.docs.map(function (d) { return d.data(); }).filter(function (x) { return x && x.deletedMarker && x.pendingPicture; })
                .reduce(function (c, mk) { return c.then(function () { return assets.delete(mk.pendingPicture).then(function () { return marker(mk.id).update({ pendingPicture: null }); }).catch(function () {}); }); }, Promise.resolve());
            });
          });
      },
      // Deleting: marker first, then the note, then its picture, each step confirmed (SAV-013, SAV-014, SAV-019).
      remove: function (note) {
        return guarded(note.id, function () {
          return ref(note.id).get().then(function (snap) {
            var pid = snap.exists ? snap.data().pictureId : note.pictureId;
            return marker(note.id).set({ deletedMarker: true, id: note.id, deleted: new Date().toISOString(), pendingPicture: pid || null })
              .then(function () { return ref(note.id).delete(); })
              .then(function () { return ref(note.id).get(); })
              .then(function (after) { if (after.exists) throw err('partial', 'the note couldn\'t be removed from the store'); dropCopy(note.id); return pid; });
          });
        }).then(function (pid) {
          if (!pid || !assets) return { outcome: 'deleted' };
          return assets.delete(pid).then(function () { return marker(note.id).update({ pendingPicture: null }); }).then(function () { return { outcome: 'deleted' }; }, function () {
            throw err('partial', 'the note was deleted but its picture couldn\'t be removed yet; it will be tried again');
          });
        });
      },
      change: function (note, fields, check) {                                  // SAV-011, SAV-025, SAV-028
        return guarded(note.id, function () {
          return Promise.all([isDeleted(note.id), ref(note.id).get()]).then(function (r) {
            if (r[0] || !r[1].exists) throw err('deleted', 'this note has been deleted');
            var now = r[1].data();
            var bad = check && check(now); if (bad) throw bad;                       // LOOP-021
            if ((now.revision || 1) !== (note.revision || 1)) throw err('changed elsewhere', 'this note was changed elsewhere, so your change wasn\'t saved');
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
        return Promise.all([assets.list(), db.collection(COL).get().then(function (s) { return s.docs.filter(function (d) { var v = d.data(); return v && !v.deletedMarker; }).length; }, function () { return null; })]).then(function (r) {  // SAV-008, SAV-015, SAV-024
          var u = r[0].usage, docs = r[1], DOC_LIMIT = 25000;
          var line = 'Using ' + (u.bytes / 1048576).toFixed(2) + ' MB of ' + (u.maxBytes / 1048576).toFixed(0) + ' MB of pictures' +
            (u.maxFiles ? ', ' + u.files + ' of ' + u.maxFiles + ' pictures' : '') + (docs != null ? ', ' + docs + ' notes (note storage size not available)' : '');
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
