/* Feedback Kit platform connector: Claude pages (0.5).
   Used when the app runs as a Claude page (ARC-008 to ARC-011, FIT-024). Notes are kept as
   never-changed revision records (store-revlog.js) under the page's owner-only rule, pictures are
   stored separately, the owner is confirmed by Claude, exports use Claude's download permission,
   and the chat box asks Claude directly.
   Needs the page to declare: db (owner-only rule on "devnotes"), assets, user, downloads, and
   sample (with images) for the chat.
   Storage layout: records at devnotes/rec/r/<record name> as { n: name, t: exact text }.
   Notes in the old format (devnotes/<id>) are read only and moved across; never changed or deleted. */
(function (global) {
  'use strict';
  if (!global.FeedbackKit) return;
  var S = global.FeedbackKitSettings || {};
  var REC = 'devnotes/rec/r', OLD = 'devnotes';
  function dataUrlToBlob(u) {
    var parts = u.split(','), bin = atob(parts[1]), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: (/^data:([^;,]+)/.exec(u) || [0, 'image/jpeg'])[1] });
  }
  function code(e) {                                                            // the store's codes, as the engine expects
    var c = e && e.code;
    if (c === 'quota_exceeded') return 'full';
    if (c === 'unavailable' || c === 'resource_exhausted' || c === 'timeout' || c === undefined && e && /offline|network/i.test(e.message || '')) return 'temporary';
    return c || 'error';
  }
  function wrap(e) { var x = new Error((e && e.message) || 'storage error'); x.code = code(e); x.original = e && e.code; return x; }
  function records(db) {
    return {
      limit: { records: 25000 },
      put: function (name, text) { return db.doc(REC + '/' + name).set({ n: name, t: text }).catch(function (e) { throw wrap(e); }); },
      get: function (name) { return db.doc(REC + '/' + name).get().then(function (s) { var d = s.exists ? s.data() : null; return d && typeof d.t === 'string' ? d.t : null; }, function (e) { throw wrap(e); }); },
      list: function () {
        return db.collection(REC).get().then(function (snap) {
          var items = snap.docs.map(function (d) { return d.data(); }).filter(function (d) { return d && typeof d.n === 'string' && typeof d.t === 'string'; })
            .map(function (d) { return { name: d.n, text: d.t }; });
          return { items: items, complete: !(snap.metadata && snap.metadata.fromCache) };   // "from cache" may be incomplete (A5)
        }, function (e) { throw wrap(e); });
      },
      del: function (name) { return db.doc(REC + '/' + name).delete().catch(function (e) { throw wrap(e); }); }
    };
  }
  function pictures(assets) {
    if (!assets) return null;
    return {
      upload: function (dataUrl) { return assets.upload(dataUrlToBlob(dataUrl), { type: (/^data:([^;,]+)/.exec(dataUrl) || [0, 'image/jpeg'])[1] }).then(function (r) { return r.id; }, function (e) { throw wrap(e); }); },
      remove: function (id) { return assets.delete(id).then(function (r) { return r; }, function (e) { throw wrap(e); }); },
      list: function () { return assets.list().then(function (r) { return (r.assets || []).map(function (a) { return a.id; }); }); },
      usage: function () { return assets.list().then(function (r) { return r.usage; }); },
      url: function (id) { return '/_blob/' + id; }
    };
  }
  function legacy(db) {                                                         // read only (v1.1 section 9.9)
    var all = function () { return db.collection(OLD).get().then(function (s) { return s.docs.map(function (d) { return d.data(); }).filter(Boolean); }, function () { return []; }); };
    return {
      notes: function () { return all().then(function (l) { return l.filter(function (n) { return n.id && n.format && !n.deletedMarker && typeof n.t !== 'string'; }); }); },
      deleted: function () { return all().then(function (l) { return l.filter(function (n) { return n.deletedMarker; }).map(function (n) { return n.id; }); }); }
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
          store: global.FeedbackKitRevStore.make({ settings: S, records: records(db) }),   // pictures live inside each version's record (S-38)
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
