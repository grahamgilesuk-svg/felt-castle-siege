/* Feedback Kit store built on the revision-record engine (kit 0.4).
   Gives the kit's screens the interface they already use (list, save, change, remove, pictures,
   usage) while every write underneath is a new record that is never changed (architecture v1.1,
   amendments v1.2). Platform connectors supply three small pieces:
     records   the storage adapter described in revlog.js (put, get, list, del)
     pictures  { upload(dataUrl) -> id, remove(id), list() -> [ids], url(id) -> string (sync) } or null
     legacy    { notes() -> [old notes], deleted() -> [old IDs] } or null: notes in the old format,
               read only, never changed or deleted, moved across one by one (v1.1 section 9.9) */
(function (global) {
  'use strict';
  var RL = global.FeedbackKitRevlog || (typeof require === 'function' ? require('./revlog.js') : null);

  function make(cfg) {
    var S = cfg.settings || {}, APP = S.appId || 'app', records = cfg.records, pictures = cfg.pictures || null, legacy = cfg.legacy || null;
    var engine = RL.makeEngine(records, { who: 'owner' });
    var LS = function () { try { return global.localStorage; } catch (e) { return null; } };
    var PREP = 'feedbackkit-prep-' + APP + '-', PJOB = 'feedbackkit-pics-' + APP + '-', LIMIT = (records.limit && records.limit.records) || 25000;
    function err(code, msg) { var e = new Error(msg); e.code = code; return e; }
    function lget(k) { var s = LS(); if (!s) return null; try { var v = s.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
    function lput(k, v) { var s = LS(); if (!s) return false; try { s.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
    function ldel(k) { var s = LS(); if (s) try { s.removeItem(k); } catch (e) {} }
    function lkeys(prefix) { var s = LS(), out = []; if (!s) return out; for (var i = 0; i < s.length; i++) { var k = s.key(i); if (k && k.indexOf(prefix) === 0) out.push(k); } return out; }

    var retriedOnce = {}, refusedHere = {}, memJobs = {}, inflight = {}, PICTURE_WAIT_MS = S.pictureWaitMs || 3000;                           // picture jobs the device couldn't keep; uploads under way in this page
    function jobGet(id) { return lget(PJOB + id) || memJobs[id] || null; }
    function jobPut(id, j) { if (lput(PJOB + id, j)) { delete memJobs[id]; return true; } memJobs[id] = j; return false; }
    function jobDel(id) { ldel(PJOB + id); delete memJobs[id]; }
    function stateOf(note) {                                   // what a change record holds: no picture bytes, no screen-only fields
      var s = {}; Object.keys(note).forEach(function (k) { if (k !== 'picture' && k !== 'revision' && k.indexOf('__') !== 0 && note[k] !== undefined) s[k] = note[k]; });
      return JSON.parse(JSON.stringify(s));
    }
    var last = null, health = { withheld: [], held: [], deleted: [], conflicts: 0, faults: [], incomplete: false, legacyWaiting: 0, moveProblem: '' };

    function read() {
      return engine.read().then(function (st) {
        last = st;
        health = { withheld: [], held: [], deleted: [], conflicts: 0, faults: st.faults.slice(), incomplete: !st.complete, legacyWaiting: health.legacyWaiting, moveProblem: health.moveProblem };
        Object.keys(st.notes).forEach(function (id) {
          var v = st.notes[id];
          if (v.status === 'withheld' || v.status === 'removing') health.withheld.push({ id: id, why: v.reasons.join('; ') });
          v.held.forEach(function (h) { health.held.push({ note: id, change: h.id, why: h.why }); });
          if (v.status === 'conflict') health.conflicts++;
          if (v.deleted) health.deleted.push(id);
        });
        return st;
      });
    }
    function asNote(v) {
      var n = JSON.parse(JSON.stringify(v.current.state)); n.id = v.id; n.revision = v.current.rev;
      if (v.status === 'conflict') n.__conflict = v.heads.map(function (h) { return { id: h.id, rev: h.rev, at: h.at, by: h.by, state: h.state }; });
      return n;
    }

    // Moving old-format notes: copied one by one, each confirmed; the old data is never changed or deleted.
    var moving = null;
    function moveLegacy(st) {
      if (!legacy || moving) return moving || Promise.resolve();
      moving = Promise.all([legacy.notes(), legacy.deleted()]).then(function (r) {
        var old = r[0] || [], dead = {}; (r[1] || []).forEach(function (id) { dead[id] = true; });
        var todo = old.filter(function (n) { return n && n.id && !dead[n.id] && !st.notes[n.id]; });
        health.legacyWaiting = todo.length; health.moveProblem = '';
        return todo.reduce(function (c, n) { return c.then(function () { return save(n).then(function () { health.legacyWaiting--; }); }); }, Promise.resolve())
          .catch(function (e) { health.moveProblem = 'Moving notes to the new format stopped (' + (e.code || e.message) + '). The old notes are kept and still shown; it will try again.'; });
      }).then(function () { moving = null; }, function () { moving = null; });
      return moving;
    }
    function legacyLeft(st) {
      if (!legacy) return Promise.resolve([]);
      return Promise.all([legacy.notes(), legacy.deleted()]).then(function (r) {
        var dead = {}; (r[1] || []).forEach(function (id) { dead[id] = true; });
        return (r[0] || []).filter(function (n) { return n && n.id && !dead[n.id] && !st.notes[n.id]; }).map(function (n) { var c = JSON.parse(JSON.stringify(n)); c.__legacy = true; return c; });
      }).catch(function () { return []; });
    }

    // ---- list ----
    function list() {
      return read().then(function (st) {
        if (!st.complete) return [];                          // A5: nothing shown until storage can be read completely
        var out = [];
        Object.keys(st.notes).forEach(function (id) { var v = st.notes[id]; if ((v.status === 'ok' || v.status === 'conflict') && v.current) out.push(asNote(v)); });
        return legacyLeft(st).then(function (old) {
          moveLegacy(st);
          out = out.concat(old);
          out.sort(function (x, y) { return x.created < y.created ? 1 : -1; });
          return out;
        });
      });
    }
    function viewOf(id) { return read().then(function (st) { return { st: st, v: st.notes[id] }; }); }

    // ---- save: a new note (or a restored one, or a retry). Note first, picture second (A3). ----
    function save(note) {
      if (!note || !note.id) return Promise.reject(err('invalid', 'note has no ID'));
      return viewOf(note.id).then(function (r) {
        var v = r.v;
        if (v && v.deleted) throw err('deleted', 'this note was deleted');
        if (v && v.changes > 0 && v.status !== 'empty') return sameAsStored(note).then(function (same) {
          if (same) { if (!inflight[note.id]) finishPicture(note.id).catch(function () {}); return { outcome: 'already saved' }; }   // the note is saved; any picture carries on
          return saveBranch(note, v);                          // a different version from another device: kept, never dropped
        });
        var prep = lget(PREP + note.id);                       // a retry resends exactly what was prepared (A4, req 2)
        var ready = prep ? Promise.resolve(prep) : (function () {
          var st = stateOf(note);
          var hasPic = !!note.picture;
          st.pictureStatusUnderlying = st.pictureStatus;
          if (hasPic) st.pictureStatus = 'waiting to upload';
          return engine.createNote(st, note.id).then(function (c) {
            var p = { ph: c.placeholder, change: { name: c.change.name, text: c.change.text, fp: c.change.fp, body: c.change.body } };
            if (!lput(PREP + note.id, p)) throw err('quota_exceeded', 'This note can\'t be kept on this device');
            if (hasPic && !jobPut(note.id, { data: note.picture, attempt: 0 })) p.pictureNotKept = true;   // still uploaded from memory; lost only if that fails
            return p;
          });
        })();
        return ready.then(function (p) {
          return engine.sendPlaceholder(p.ph).then(function () { return engine.send(p.change); }).then(function (out) {
            if (out !== 'saved' && out !== 'already saved') throw err(out.indexOf('held') === 0 ? 'deleted' : 'temporary', 'not saved: ' + out);
            ldel(PREP + note.id);
            // The note is saved; the picture carries on. Wait briefly so a quick loss can still be reported before the panel closes (A3).
            var picDone = finishPicture(note.id, p.pictureNotKept).catch(function () { return 'waiting'; });
            return Promise.race([picDone, new Promise(function (res) { setTimeout(function () { res('waiting'); }, PICTURE_WAIT_MS); })])
              .then(function (pic) { return { outcome: 'saved', picture: pic, pictureLost: pic === 'lost' }; });
          });
        });
      }).catch(function (e) {
        if (!isTemporary(e) && e && e.code !== 'deleted') {      // remember a permanent refusal so no route resends it (25b)
          refusedHere[note.id] = e.code || 'refused';
          var p = lget(PREP + note.id); if (p) { p.refused = e.code || 'refused'; lput(PREP + note.id, p); }
        }
        throw mapErr(e);
      });
    }
    // Contents without the picture bookkeeping, for telling a repeat from a genuinely different version.
    function content(st) { var c = JSON.parse(JSON.stringify(st)); ['picture', 'pictureId', 'pictureChange', 'pictureStatus', 'pictureStatusUnderlying', 'revision', 'id'].forEach(function (k) { delete c[k]; }); Object.keys(c).forEach(function (k) { if (k.indexOf('__') === 0) delete c[k]; }); return RL.canon(c); }
    function sameAsStored(note) {
      var want = content(stateOf(note));
      return records.list().then(function (l) {
        return Promise.all(l.items.filter(function (i) { return i.name.indexOf('chg-' + note.id + '-') === 0; }).map(function (i) { return RL.unseal(i.name, i.text); }));
      }).then(function (recs) { return recs.some(function (r) { return r.ok && content(r.body.state) === want; }); });
    }
    function saveBranch(note, v) {                            // an independent version: no parent, so it shows as a clash for the owner
      var key = PREP + note.id + '-b-' + content(stateOf(note)).length;
      var prep = lget(key);
      var ready = prep ? Promise.resolve(prep) : engine.prepareChange(note.id, stateOf(note), { removals: v.removals }).then(function (c) {
        var p = { name: c.name, text: c.text, fp: c.fp, body: c.body }; lput(key, p); return p;
      });
      return ready.then(function (p) { return engine.send(p).then(function (out) {
        if (out !== 'saved' && out !== 'already saved') throw err(out.indexOf('held') === 0 ? 'deleted' : 'temporary', 'not saved: ' + out);
        ldel(key); return { outcome: 'saved as a second version' };
      }); });
    }
    function mapErr(e) {
      if (e && e.code === 'full') e.code = 'quota_exceeded';
      return e;
    }

    // Upload, claim and link: separate recoverable steps (A3, v1.1 section 6).
    function finishPicture(noteId, notKept) {
      if (inflight[noteId]) return inflight[noteId];           // one upload per picture at a time in this page
      var job = jobGet(noteId);
      if (!job) return Promise.resolve('none');
      if (!pictures) return markPicture(noteId, 'not saved: pictures can\'t be stored here').then(function () { jobDel(noteId); return 'lost'; });
      var step = job.pictureId ? Promise.resolve(job.pictureId) : pictures.upload(job.data).then(function (id) {
        job.pictureId = id; jobPut(noteId, job); return id;     // kept the moment the upload succeeds
      });
      var run = linkPicture(noteId, step, notKept);
      inflight[noteId] = run;
      return run.then(function (r) { delete inflight[noteId]; return r; }, function (e) { delete inflight[noteId]; throw e; });
    }
    function linkPicture(noteId, step, notKept) {
      return step.then(function (pid) {
        return viewOf(noteId).then(function (r) {
          var v = r.v;
          if (!v || v.deleted) { jobDel(noteId); return 'deleted'; }
          if (!v.current) throw err('temporary', 'note not readable yet');
          return engine.claimPicture(noteId, v.current.id, pid).then(function () {
            if (v.current.state.pictureId) { jobDel(noteId); return 'already linked'; }   // a late result never replaces a good link
            var st = JSON.parse(JSON.stringify(v.current.state));
            st.pictureId = pid; st.pictureChange = v.current.id; st.pictureStatus = st.pictureStatusUnderlying || 'captured'; delete st.pictureStatusUnderlying;
            return engine.prepareChange(noteId, st, v).then(function (p) { return engine.send(p); }).then(function (out) {
              if (out !== 'saved' && out !== 'already saved') throw err('temporary', 'picture link not saved: ' + out);
              jobDel(noteId); return 'stored';
            });
          });
        });
      }, function (e) {
        if (isTemporary(e) && !notKept) return 'waiting';
        var job = jobGet(noteId);
        if (notKept || !job) { jobDel(noteId); return markPicture(noteId, 'failed: picture lost (it couldn\'t be uploaded or kept on this device)').then(function () { return 'lost'; }); }
        // Refused: the copy is kept and tried once more at each start; the note records the failure meanwhile.
        var first = !job.failed; job.failed = (e && e.code) || 'error'; job.pictureId = undefined; jobPut(noteId, job);
        return (first ? markPicture(noteId, 'failed: upload (' + job.failed + '); the picture is kept on this device and will be tried again') : Promise.resolve()).then(function () { return 'refused, kept'; });
      });
    }
    function markPicture(noteId, status) {                    // a separate change recording the loss, with its own revision
      return viewOf(noteId).then(function (r) {
        var v = r.v; if (!v || !v.current || v.current.state.pictureId) return;
        var st = JSON.parse(JSON.stringify(v.current.state)); st.pictureStatus = status; delete st.pictureStatusUnderlying;
        return engine.prepareChange(noteId, st, v).then(function (p) { return engine.send(p); });
      });
    }
    function isTemporary(e) { var c = e && e.code; return ['temporary', 'timeout', 'unavailable', 'resource_exhausted', 'store_unavailable', 'rate_limited', 'upstream_error'].indexOf(c) >= 0; }

    // ---- change: status, reply, decisions ----
    function change(note, fields, check) {
      if (note && note.__legacy) return Promise.reject(err('moving', 'This note is still being moved to the new format. Try again in a moment.'));
      return viewOf(note.id).then(function (r) {
        var v = r.v;
        if (!r.st.complete) throw err('incomplete', 'Storage can\'t be read completely, so nothing was changed.');
        if (!v || v.deleted) throw err('deleted', 'this note has been deleted');
        if (v.status === 'conflict') throw err('conflict', 'This note was changed in two places. Choose which version to keep first.');
        if (v.status !== 'ok') throw err('withheld', 'This note can\'t be changed until its stored history checks out.');
        var fresh = asNote(v);
        var bad = check && check(fresh); if (bad) throw bad;
        if ((note.revision || 1) !== v.current.rev) throw err('changed elsewhere', 'this note was changed elsewhere, so your change wasn\'t saved');
        var st = JSON.parse(JSON.stringify(v.current.state)); for (var k in fields) st[k] = fields[k];
        return engine.prepareChange(note.id, st, v).then(function (p) { return engine.send(p); }).then(function (out) {
          if (out !== 'saved') throw err(out.indexOf('held') === 0 ? 'deleted' : 'temporary', 'not saved: ' + out);
          var n = JSON.parse(JSON.stringify(st)); n.id = note.id; n.revision = v.current.rev + 1; return n;
        });
      }).catch(function (e) { throw mapErr(e); });
    }
    function keepVersion(note, headId) {                     // the owner resolves a conflict (v1.1 section 1)
      return viewOf(note.id).then(function (r) {
        var v = r.v; if (!v || v.status !== 'conflict') throw err('no conflict', 'This note no longer has two versions.');
        var h = v.heads.filter(function (x) { return x.id === headId; })[0]; if (!h) throw err('changed elsewhere', 'That version is no longer current.');
        var st = JSON.parse(JSON.stringify(h.state));
        st.history = (st.history || []).concat([{ date: new Date().toISOString(), who: 'Owner', field: 'version', action: 'chose this version when the note was changed in two places' }]);
        return engine.resolveConflict(v, headId, st).then(function (p) { return engine.send(p); });
      });
    }

    // ---- remove: deletion of the exact changes the owner saw (A1), then clean-up ----
    function remove(note) {
      if (note && note.__legacy) return Promise.reject(err('moving', 'This note is still being moved to the new format. Try again in a moment.'));
      return viewOf(note.id).then(function (r) {
        var v = r.v;
        if (!v) { ldel(PREP + note.id); jobDel(note.id); return { outcome: 'deleted' }; }   // only ever waited on this device
        return (v.deleted ? Promise.resolve() : engine.deleteNote(v)).then(function () {
          ldel(PREP + note.id); jobDel(note.id);
          return tidyDeleted(note.id);
        });
      }).catch(function (e) { throw mapErr(e); });
    }
    function tidyDeleted(noteId) {
      return read().then(function (st) {
        var v = st.notes[noteId]; if (!v || !v.deleted) return { outcome: 'deleted' };
        var approved = {}; v.approvedForCleanup.forEach(function (id) { approved[id] = true; });
        var keepPics = {}, dropPics = {};
        return records.list().then(function (l) {                 // pictures used only by approved changes may go; held ones keep theirs
          return Promise.all(l.items.filter(function (i) { return i.name.indexOf('chg-' + noteId + '-') === 0; }).map(function (i) { return RL.unseal(i.name, i.text); }));
        }).then(function (recs) {
          recs.forEach(function (rr) { if (!rr.ok || !rr.body.state || !rr.body.state.pictureId) return; (approved[rr.body.id] ? dropPics : keepPics)[rr.body.state.pictureId] = true; });
          st.claims.forEach(function (c) { if (c.note === noteId) (approved[c.change] ? dropPics : keepPics)[c.picture] = true; });
          return engine.cleanup(noteId);
        }).then(function (cu) {
          var pics = Object.keys(dropPics).filter(function (p) { return !keepPics[p]; }), left = cu.left;
          if (!pictures) return { cu: cu, picsLeft: pics.length, left: left };
          var failed = 0;
          return pics.reduce(function (c, p) { return c.then(function () { return pictures.remove(p).then(function () { return records.list(); }).then(function (l) {
            return Promise.all(l.items.filter(function (i) { return i.name.indexOf('pic-') === 0 && i.name.slice(-p.length - 1) === '-' + p; }).map(function (i) { return records.del(i.name); }));
          }, function () { failed++; }); }); }, Promise.resolve()).then(function () { return { cu: cu, picsLeft: failed, left: left }; });
        }).then(function (res) {
          if (res.cu.refused) throw err('partial', 'the note is hidden, but storage couldn\'t be read completely, so its records will be removed later');
          if (res.left) throw err('partial', 'the note is hidden, but ' + res.left + ' of its stored records couldn\'t be removed yet; it will be tried again');
          if (res.picsLeft) throw err('partial', 'the note is hidden, but ' + (res.picsLeft === 1 ? 'one picture still needs' : res.picsLeft + ' pictures still need') + ' removing; it will be tried again');
          return { outcome: 'deleted', held: res.cu.held || 0 };
        });
      });
    }

    // ---- retries: prepared changes, picture jobs, unfinished clean-ups ----
    function retryPictures() {
      var jobs = lkeys(PJOB).map(function (k) { return k.slice(PJOB.length); }).concat(Object.keys(memJobs));
      var preps = lkeys(PREP).map(function (k) { return k.slice(PREP.length); });
      return read().then(function (st) {
        var chain = Promise.resolve();
        // a permanent refusal is never resent
        preps.forEach(function (id) { chain = chain.then(function () { var p = lget(PREP + id); if (!p || p.refused || refusedHere[id]) return; return engine.sendPlaceholder(p.ph).then(function () { return engine.send(p.change); }).then(function (out) { if (out === 'saved' || out === 'already saved') ldel(PREP + id); }).catch(function () {}); }); });
        jobs.forEach(function (id) { chain = chain.then(function () {   // never waits on an upload already under way; a refused one is tried once per start
          if (inflight[id]) return; var j = jobGet(id); if (j && j.failed) { if (retriedOnce[id]) return; retriedOnce[id] = true; }
          return finishPicture(id).catch(function () {}); }); });
        Object.keys(st.notes).forEach(function (id) { var v = st.notes[id]; if (v.deleted && (v.approvedForCleanup.length || v.placeholder)) chain = chain.then(function () { return tidyDeleted(id).catch(function () {}); }); });
        return chain.then(tidyPictures).catch(function () {});
      });
    }
    // Pictures removed only on evidence (v1.1 section 6): superseded or abandoned, never unclaimed or unfinished,
    // never with an incomplete view, and never one this device is still linking.
    function tidyPictures() {
      if (!pictures || !pictures.list) return Promise.resolve();
      return Promise.all([read(), pictures.list()]).then(function (r) {
        var st = r[0]; if (!st.complete) return;
        var mine = {}; lkeys(PJOB).forEach(function (k) { var j = lget(k); if (j && j.pictureId) mine[j.pictureId] = true; }); Object.keys(memJobs).forEach(function (k) { if (memJobs[k].pictureId) mine[memJobs[k].pictureId] = true; });
        var cls = engine.classifyPictures(st, r[1], {});
        var go = Object.keys(cls).filter(function (p) { return !mine[p] && (cls[p] === 'superseded' || cls[p] === 'abandoned'); });
        return go.reduce(function (c, p) { return c.then(function () {
          return pictures.remove(p).then(function () { return records.list(); }).then(function (l) {
            return Promise.all(l.items.filter(function (i) { return i.name.indexOf('pic-') === 0 && i.name.slice(-p.length - 1) === '-' + p; }).map(function (i) { return records.del(i.name); }));
          }).catch(function () {});                          // tried again next time
        }); }, Promise.resolve());
      });
    }

    function pictureUrl(note) {
      if (note.pictureId && pictures) return pictures.url(note.pictureId);
      var job = jobGet(note.id); return job ? job.data : (note.picture || '');
    }
    function withPicture(n) {
      if (n.picture) return Promise.resolve(n);
      var u = pictureUrl(n); if (!u) return Promise.resolve(n);
      if (u.indexOf('data:') === 0) { var c0 = JSON.parse(JSON.stringify(n)); c0.picture = u; return Promise.resolve(c0); }
      return fetch(u).then(function (r) { return r.blob(); }).then(function (b) { return new Promise(function (res) { var fr = new FileReader(); fr.onload = function () { res(fr.result); }; fr.onerror = function () { res(''); }; fr.readAsDataURL(b); }); })
        .then(function (d) { var c = JSON.parse(JSON.stringify(n)); if (d) c.picture = d; return c; }).catch(function () { return n; });
    }
    function usage() {                                          // every kind of record counts (C1)
      return read().then(function (st) {
        var n = st.counts.records, share = n / LIMIT;
        var line = n + ' of ' + LIMIT + ' stored records in use';
        return (pictures && pictures.usage ? pictures.usage() : Promise.resolve(null)).then(function (u) {
          if (u) { line = 'Using ' + (u.bytes / 1048576).toFixed(2) + ' MB of ' + (u.maxBytes / 1048576).toFixed(0) + ' MB of pictures, ' + u.files + ' of ' + u.maxFiles + ' pictures, ' + line; share = Math.max(share, u.maxBytes ? u.bytes / u.maxBytes : 0, u.maxFiles ? u.files / u.maxFiles : 0); }
          if (!st.complete) line += ' (storage couldn\'t be read completely, so this may be out of date)';
          return share >= 0.75 ? line + '. Storage is nearly full. Clear old notes to make room.' : line;
        }, function () { return line; });
      });
    }

    return {
      list: list, save: save, change: change, remove: remove, keepVersion: keepVersion,
      isDeleted: function (id) { return viewOf(id).then(function (r) { return !!(r.v && r.v.deleted); }); },
      temporary: isTemporary, retryPictures: retryPictures, pictureUrl: pictureUrl, withPicture: withPicture, usage: usage,
      health: function () { return health; },
      heldChanges: function () {                               // owner review of held changes (A1, A7)
        return records.list().then(function (l) {
          var want = {}; health.held.forEach(function (h) { want['chg-' + h.note + '-' + h.change] = h; });
          return Promise.all(l.items.filter(function (i) { return want[i.name]; }).map(function (i) { return RL.unseal(i.name, i.text).then(function (r) { return { note: want[i.name].note, change: want[i.name].change, why: want[i.name].why, state: r.ok ? r.body.state : null, at: r.ok ? r.body.at : '' }; }); }));
        });
      },
      engine: engine
    };
  }

  var api = { make: make };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.FeedbackKitRevStore = api;
})(typeof window !== 'undefined' ? window : this);
