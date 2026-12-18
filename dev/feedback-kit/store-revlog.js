/* Feedback Kit store built on the revision-record engine (kit 0.5).
   One route, one set of rules, for every write: saving a note, a second version, a change, choosing
   a version, deleting, retrying and restoring. Smaller scope agreed by the owner on 18 Dec 2026 (S-38):
     - a picture lives inside its own version's record (no separate picture files, claims or tidying);
     - deleting hides a note and destroys nothing (permanent removal is a later, separate decision);
     - notes in older formats are not moved across (the test copies start fresh).
   The rules, applied the same way everywhere:
     R1  Every write is prepared once (permanent ID, exact bytes, a name from its own fingerprint),
         kept on this device first, and sent by the single function publish().
     R2  A prepared record leaves the device only when a read confirms it is stored. If it is held
         (note deleted, removal not seen, history doesn't check out) or refused, it stays on the
         device, marked, and is never thrown away by any other operation.
     R3  Nothing is sent, and nothing is decided, while storage can't be read completely or a
         deletion record can't be checked.
     R4  Deleting, and choosing between versions, apply only to exactly what the owner's screen showed.
     R5  Nothing the kit writes ever replaces a stored record with different contents.
   Connectors supply: records (see revlog.js: put, get, list, del) and, optionally, legacy.deleted()
   for older deletion markers, which are honoured as deletions. */
(function (global) {
  'use strict';
  var RL = global.FeedbackKitRevlog || (typeof require === 'function' ? require('./revlog.js') : null);

  function make(cfg) {
    var S = cfg.settings || {}, APP = S.appId || 'app', records = cfg.records, legacy = cfg.legacy || null;
    var engine = RL.makeEngine(records, { who: 'owner' });
    var LS = function () { try { return global.localStorage; } catch (e) { return null; } };
    var OUT = 'feedbackkit-prep-' + APP + '-', CK = 'feedbackkit-ck-' + APP + '-';
    var LIMIT = (records.limit && records.limit.records) || 25000, MAX_RECORD = S.maxRecordBytes || 230000;
    function err(code, msg) { var e = new Error(msg); e.code = code; return e; }
    function lget(k) { var s = LS(); if (!s) return null; try { var v = s.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
    function lput(k, v) { var s = LS(); if (!s) return false; try { s.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
    function ldel(k) { var s = LS(); if (s) try { s.removeItem(k); } catch (e) {} }
    function lkeys(prefix) { var s = LS(), out = []; if (!s) return out; for (var i = 0; i < s.length; i++) { var k = s.key(i); if (k && k.indexOf(prefix) === 0) out.push(k); } return out; }
    var memOut = {};                                            // the device couldn't keep it: kept in this page instead

    // ---------- what a version holds, and how two versions are compared ----------
    function stateOf(note) {
      var s = {}; Object.keys(note).forEach(function (k) { if (k !== 'revision' && k !== 'pictureId' && k !== 'pictureHash' && k.indexOf('__') !== 0 && note[k] !== undefined) s[k] = note[k]; });
      return JSON.parse(JSON.stringify(s));
    }
    function content(st) {                                      // the picture itself is part of the version
      var c = JSON.parse(JSON.stringify(st || {})); ['revision', 'id', 'pictureId', 'pictureHash'].forEach(function (k) { delete c[k]; });
      Object.keys(c).forEach(function (k) { if (k.indexOf('__') === 0) delete c[k]; }); return RL.canon(c);
    }
    function contentKey(noteId, st) { return RL.sha256(content(st)).then(function (h) { return CK + noteId + '-' + h.slice(0, 24); }); }

    // ---------- reading ----------
    var health = { withheld: [], held: [], deleted: [], conflicts: 0, faults: [], incomplete: false, onDevice: [] };
    function legacyDeleted() {                                  // R3: a deletion that can't be checked stops the decision
      if (!legacy || !legacy.deleted) return Promise.resolve({});
      return Promise.resolve().then(function () { return legacy.deleted(); }).then(function (l) { var m = {}; (l || []).forEach(function (id) { m[id] = true; }); return m; },
        function () { throw err('temporary', 'Older deletion records can\'t be checked right now, so nothing was saved or changed'); });
    }
    function read() {
      return Promise.all([engine.read(), legacyDeleted()]).then(function (r) {
        var st = r[0], dead = r[1];
        Object.keys(dead).forEach(function (id) {
          var v = st.notes[id];
          if (!v) st.notes[id] = { id: id, status: 'deleted', deleted: [{ id: 'older format' }], held: [], heads: [], known: [], removals: [], changes: 0, approvedForCleanup: [], usedPictures: {}, nameOf: {}, legacy: true };
          else if (!v.deleted) { v.deleted = [{ id: 'older format' }]; v.held = (v.held || []).concat((v.heads || []).map(function (h) { return { id: h.id, name: v.nameOf[h.id], why: 'deleted in an older version of the kit' }; })); v.status = 'deleted'; v.heads = []; v.current = null; }
        });
        health = { withheld: [], held: [], deleted: [], conflicts: 0, faults: st.faults.slice(), incomplete: !st.complete,
          onDevice: outboxAll().filter(function (e) { return e.status && e.status !== 'waiting'; }).map(function (e) { return { note: e.note, status: e.status }; }) };
        Object.keys(st.notes).forEach(function (id) {
          var v = st.notes[id];
          if (v.status === 'withheld' || v.status === 'removing') health.withheld.push({ id: id, why: (v.reasons || []).join('; ') });
          (v.held || []).forEach(function (h) { health.held.push({ note: id, change: h.id, name: h.name, why: h.why }); });
          if (v.status === 'conflict') health.conflicts++;
          if (v.deleted) health.deleted.push(id);
        });
        return st;
      });
    }
    function asNote(v) {
      var n = JSON.parse(JSON.stringify(v.current.state)); n.id = v.id; n.revision = v.current.rev;
      if (v.status === 'conflict') n.__conflict = v.heads.map(function (h) { return { id: h.id, rev: h.rev, at: h.at, by: h.by, state: h.state }; });
      // R4: exactly what this screen shows; lost if the note is copied, so a copy approves nothing.
      Object.defineProperty(n, '__seen', { value: v.known.slice(), enumerable: false });
      Object.defineProperty(n, '__heads', { value: v.heads.map(function (h) { return h.id; }), enumerable: false });
      return n;
    }
    function list() {
      return read().then(function (st) {
        if (!st.complete) return [];                            // R3
        var out = [];
        Object.keys(st.notes).forEach(function (id) { var v = st.notes[id]; if ((v.status === 'ok' || v.status === 'conflict') && v.current) out.push(asNote(v)); });
        out.sort(function (x, y) { return x.created < y.created ? 1 : -1; });
        return out;
      });
    }

    // ---------- the single route (R1, R2) ----------
    function outboxAll() {
      var out = lkeys(OUT).map(function (k) {
        var e = lget(k); if (!e) return null; e.key = k;
        if (!e.note && e.change && e.change.body) e.note = e.change.body.note;   // entries kept by kit 0.4 (J05)
        return e.note ? e : null;
      }).filter(Boolean);
      Object.keys(memOut).forEach(function (k) { if (!out.some(function (e) { return e.key === k; })) { var e = memOut[k]; e.key = k; out.push(e); } });
      return out;
    }
    function keep(entry) { if (lput(entry.key, entry)) { delete memOut[entry.key]; return true; } memOut[entry.key] = entry; return false; }
    function lasting(entry) { return !!(entry && entry.key && lget(entry.key)); }   // survives a reload
    function drop(entry) { ldel(entry.key); delete memOut[entry.key]; }
    // Entries prepared by kit 0.4 named a change without its fingerprint; the exact bytes are kept and the right name worked out again.
    function normalise(rec) {
      if (!rec || !rec.text) return Promise.resolve(rec);
      return RL.unseal(rec.name || '', rec.text).then(function (u) {
        if (!u.ok || !u.body) return rec;
        try { var right = RL.nameFor(u.body, u.fp); if (right && right !== rec.name) { rec = JSON.parse(JSON.stringify(rec)); rec.name = right; rec.body = u.body; rec.fp = u.fp; } } catch (e) {}
        return rec;
      });
    }
    var sending = {};
    function publish(entry) {
      var busy = sending[entry.key];
      if (busy && busy.name === (entry.change && entry.change.name)) return busy.run;
      var run = Promise.resolve().then(function () { return read(); }).then(function (st) {
        var v = st.notes[entry.note];
        if (v && v.deleted && entry.change && entry.change.body && entry.change.body.kind === 'chg') return 'held: note deleted';   // any deletion, including an older kit's, holds it here
        return (entry.ph ? engine.sendPlaceholder(entry.ph) : Promise.resolve()).then(function () { return normalise(entry.change); }).then(function (rec) {
          entry.change = rec;
          if (rec.text.length > MAX_RECORD) return 'too large';
          return engine.send(rec);
        });
      }).then(function (out) {
        if (out === 'saved' || out === 'already saved') { drop(entry); return out; }
        if (out === 'held: storage incomplete') { entry.status = 'waiting'; keep(entry); return out; }   // tried again later
        entry.status = out; keep(entry); return out;           // held or refused: kept, marked, never discarded
      }, function (e) {
        if (isTemporary(e)) { entry.status = 'waiting'; keep(entry); throw e; }
        entry.status = 'refused: ' + (e.code || e.message); keep(entry); throw e;
      });
      var mine = { name: entry.change && entry.change.name, run: run };
      sending[entry.key] = mine;
      var done = function () { if (sending[entry.key] === mine) delete sending[entry.key]; };
      return run.then(function (r) { done(); return r; }, function (e) { done(); throw e; });
    }
    function outcomeErr(out) {
      if (out === 'held: storage incomplete') return err('temporary', 'Storage can\'t be read completely yet; it is kept on this device and will be sent later');
      if (out === 'held: note deleted') return err('deleted', 'this note was deleted; the version is kept on this device');
      if (out === 'held: removal not seen') return err('held', 'This version was made before a detail was removed, so it is kept on this device for review');
      if (out === 'held: stored history does not check out') return err('withheld', 'This note\'s stored history doesn\'t check out, so nothing was added; it is kept on this device');
      if (out === 'too large') return err('too_large', 'This note is too large to store (usually the picture). It is kept on this device');
      if (out === 'conflicting copy' || out === 'invalid record') return err('conflicting copy', 'A different copy is stored under the same name; both are kept');
      return err('temporary', 'not saved yet: ' + out);
    }
    function isTemporary(e) { var c = e && e.code; return ['temporary', 'timeout', 'unavailable', 'resource_exhausted', 'store_unavailable', 'rate_limited', 'upstream_error'].indexOf(c) >= 0; }
    function mapErr(e) { if (e && e.code === 'full') e.code = 'quota_exceeded'; return e; }
    function finish(entry) { return publish(entry).then(function (out) { if (out !== 'saved' && out !== 'already saved') throw outcomeErr(out); return out; }); }

    // Prepare once per distinct version of a note: the same contents always reuse the same prepared record (R1).
    function prepareOnce(noteId, st, makeRecord, first) {
      return contentKey(noteId, st).then(function (ck) {
        var name = lget(ck);
        var existing = outboxAll().filter(function (e) { return e.note === noteId && e.change && (e.ck === ck || e.change.name === name); })[0];
        if (existing) return existing;
        return makeRecord().then(function (r) {
          var entry = { note: noteId, first: !!first, ph: r.placeholder || null, change: { name: r.change.name, text: r.change.text, fp: r.change.fp, body: r.change.body }, status: 'waiting', ck: ck };
          entry.key = OUT + noteId + '-' + entry.change.name;   // one name per distinct version, so two versions never share a slot or a send (0.5.3 waiting copy)
          if (!keep(entry)) entry.notKept = true;
          lput(ck, entry.change.name);
          return entry;
        });
      });
    }

    // ---------- save: a new note, a restored one, a retry, or a different version from elsewhere ----------
    function save(note) {
      if (!note || !note.id) return Promise.reject(err('invalid', 'note has no ID'));
      var versions = (note.__conflict || []).map(function (c) { var s = JSON.parse(JSON.stringify(c.state)); s.id = note.id; return s; });
      return saveOne(note).then(function (res) {                 // an exported note with two versions restores both (J19)
        return versions.reduce(function (c, s) { return c.then(function () { return saveOne(s); }); }, Promise.resolve()).then(function () { return res; });
      }).catch(function (e) { throw mapErr(e); });
    }
    function saveOne(note) {
      var st = stateOf(note);
      return read().catch(function (e) {                          // R1 even when storage can't be read at all (K02a)
        return prepareOnce(note.id, st, function () { return engine.createNote(st, note.id); }, true).then(function (entry) {
          entry.status = 'waiting'; keep(entry); e.kept = lasting(entry); throw e;
        }, function () { e.kept = false; throw e; });
      }).then(function (stt) {
        var v = stt.notes[note.id];
        // R1: whatever happens next, this version is kept on the device first (K04)
        if (!stt.complete || (v && v.deleted)) {
          return prepareOnce(note.id, st, function () { return engine.createNote(st, note.id); }, true).then(function (entry) {
            var e2;
            if (!stt.complete) { entry.status = 'waiting'; keep(entry); e2 = err('temporary', 'Storage can\'t be read completely yet; the note is kept on this device'); }
            else { entry.status = 'held: note deleted'; keep(entry); e2 = err('deleted', 'this note was deleted; this version is kept on this device for review'); }
            e2.kept = lasting(entry); throw e2;                    // the screen keeps its own waiting copy unless this one lasts (K04a)
          });
        }
        if (v && v.changes > 0) {
          var want = content(st);                              // compared only with versions the owner could see (J20)
          return visibleContents(v).then(function (have) {
            if (have.indexOf(want) >= 0) return { outcome: 'already saved' };
            return prepareOnce(note.id, st, function () { return engine.prepareChange(note.id, st, { removals: [] }).then(function (c) { return { change: c }; }); }, false)
              .then(finish).then(function () { return { outcome: 'saved as a second version' }; });
          });
        }
        return prepareOnce(note.id, st, function () { return engine.createNote(st, note.id); }, true).then(finish).then(function () { return { outcome: 'saved' }; });
      });
    }
    function visibleContents(v) {
      return records.list().then(function (l) {
        var names = {}; (v.known || []).forEach(function (k) { if (v.nameOf && v.nameOf[k.id]) names[v.nameOf[k.id]] = true; });
        return Promise.all(l.items.filter(function (i) { return names[i.name]; }).map(function (i) { return RL.unseal(i.name, i.text); }));
      }).then(function (recs) { return recs.filter(function (r) { return r.ok; }).map(function (r) { return content(r.body.state); }); });
    }

    // ---------- change: status, reply, decisions (only on exactly the version shown) ----------
    function change(note, fields, check) {
      return read().then(function (st) {
        var v = st.notes[note.id];
        if (!st.complete) throw err('incomplete', 'Storage can\'t be read completely, so nothing was changed.');
        if (!v || v.deleted) throw err('deleted', 'this note has been deleted');
        if (v.status === 'conflict') throw err('conflict', 'This note was changed in two places. Choose which version to keep first.');
        if (v.status !== 'ok') throw err('withheld', 'This note can\'t be changed until its stored history checks out.');
        var fresh = asNote(v);
        var bad = check && check(fresh); if (bad) throw bad;
        if ((note.revision || 1) !== v.current.rev || (note.__heads && note.__heads.join() !== v.current.id)) throw err('changed elsewhere', 'this note was changed elsewhere, so your change wasn\'t saved');
        var s = JSON.parse(JSON.stringify(v.current.state)); for (var k in fields) s[k] = fields[k];
        return prepareOnce(note.id, s, function () { return engine.prepareChange(note.id, s, v).then(function (c) { return { change: c }; }); }, false)
          .then(finish).then(function () { var n = JSON.parse(JSON.stringify(s)); n.id = note.id; n.revision = v.current.rev + 1; return n; });
      }).catch(function (e) { throw mapErr(e); });
    }
    function keepVersion(note, headId) {
      return read().then(function (st) {
        var v = st.notes[note.id];
        if (!st.complete) throw err('incomplete', 'Storage can\'t be read completely, so nothing was changed.');
        if (!v || v.status !== 'conflict') throw err('no conflict', 'This note no longer has two versions.');
        var shown = (note.__heads || (note.__conflict || []).map(function (c) { return c.id; })).slice().sort().join();
        if (v.heads.map(function (x) { return x.id; }).sort().join() !== shown) throw err('changed elsewhere', 'Another version of this note has arrived since you looked. Open it again to see all versions.');
        var h = v.heads.filter(function (x) { return x.id === headId; })[0]; if (!h) throw err('changed elsewhere', 'That version is no longer current.');
        var s = JSON.parse(JSON.stringify(h.state));
        s.history = (s.history || []).concat([{ date: new Date().toISOString(), who: 'Owner', field: 'version', action: 'chose this version when the note was changed in two places' }]);
        return prepareOnce(note.id, s, function () { return engine.resolveConflict(v, headId, s).then(function (c) { return { change: c }; }); }, false).then(finish);
      });
    }

    // ---------- delete: hides the note; destroys nothing (R4, smaller scope) ----------
    function remove(note) {
      return read().then(function (st) {
        if (!st.complete) throw err('incomplete', 'Storage can\'t be read completely, so nothing was deleted.');
        var v = st.notes[note.id];
        var mine = note.__queued ? stateOf(note) : null;          // the owner deleted a copy that only ever waited on this device
        var closing = (v && v.deleted) ? Promise.resolve() : engine.deleteNote({ id: note.id, known: note.__seen || [] });
        return closing.then(function () {
          if (!mine) return;
          // Deleting destroys nothing (S-38): the copy that only waited here is kept, marked, and listed for review (K02).
          // If the kit has no copy of its own yet, it makes one first (K02a).
          var want = content(mine);
          var mineHere = outboxAll().filter(function (e) { return e.note === note.id && e.change; });
          return Promise.all(mineHere.map(function (e) { return RL.unseal(e.change.name || '', e.change.text).then(function (u) { return u.ok && content(u.body.state) === want ? e : null; }); }))
            .then(function (found) {
              var ready = found.filter(Boolean).length ? Promise.resolve(found.filter(Boolean)[0]) : prepareOnce(note.id, mine, function () { return engine.createNote(mine, note.id); }, true);
              return ready.then(function (entry) {
                mineHere.concat([entry]).forEach(function (e) { e.status = 'held: deleted by you before it was saved'; keep(e); });
                return lasting(entry);
              });
            });
        }).then(function (keptMine) { return { outcome: 'deleted', held: v ? (v.held || []).length : 0, kept: mine ? keptMine === true : null }; });   // kept speaks only about a copy that waited on this device
      }).catch(function (e) { throw mapErr(e); });
    }

    // ---------- retries: every waiting record goes through the same route ----------
    function retryPictures() {
      return outboxAll().filter(function (e) { return (!e.status || e.status === 'waiting') && !sending[e.key]; }).reduce(function (c, e) {   // never waits on one already being sent
        return c.then(function () { return publish(e).catch(function () {}); });
      }, Promise.resolve());
    }

    function usage() {                                          // every kind of record counts
      return read().then(function (st) {
        var n = st.counts.records, line = n + ' of ' + LIMIT + ' stored records in use';
        if (!st.complete) line += ' (storage couldn\'t be read completely, so this may be out of date)';
        return n / LIMIT >= 0.75 ? line + '. Storage is nearly full. Clear old notes to make room.' : line;
      });
    }

    function saveMissingVersions(note) {
      var versions = (note.__conflict || []).map(function (c) { var s = JSON.parse(JSON.stringify(c.state)); s.id = note.id; return s; });
      var added = 0;
      return versions.reduce(function (c, s) { return c.then(function () { return saveOne(s).then(function (r) { if (r && r.outcome !== 'already saved') added++; }); }); }, Promise.resolve())
        .then(function () { return added; });
    }
    return {
      list: list, save: save, saveMissingVersions: saveMissingVersions, change: change, remove: remove, keepVersion: keepVersion,
      isDeleted: function (id) { return read().then(function (st) { return !!(st.notes[id] && st.notes[id].deleted); }); },
      temporary: isTemporary, retryPictures: retryPictures,
      pictureUrl: function (note) { return note.picture || ''; },
      withPicture: function (n) { return Promise.resolve(n); },
      usage: usage,
      health: function () { return health; },
      heldChanges: function () {                                // owner review of held versions; never shown on an incomplete listing (J15)
        return read().then(function (st) {
          if (!st.complete) return [];
          var want = {}; health.held.forEach(function (h) { if (h.name) want[h.name] = h; });
          return records.list().then(function (l) {
            if (!l.complete) return [];
            return Promise.all(l.items.filter(function (i) { return want[i.name]; }).map(function (i) { return RL.unseal(i.name, i.text).then(function (r) { var h = want[i.name]; return { note: h.note, change: h.change, why: h.why, state: r.ok ? r.body.state : null, at: r.ok ? r.body.at : '', where: 'stored' }; }); }));
          }).then(function (stored) {
            var local = outboxAll().filter(function (e) { return e.status && e.status !== 'waiting' && e.change; });
            return Promise.all(local.map(function (e) { return RL.unseal(e.change.name || '', e.change.text).then(function (u) { return { note: e.note, why: e.status, state: u.ok ? u.body.state : null, at: u.ok ? u.body.at : '', where: 'this device' }; }); }))
              .then(function (dev) { return stored.concat(dev); });
          });
        });
      },
      engine: engine
    };
  }

  var api = { make: make };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.FeedbackKitRevStore = api;
})(typeof window !== 'undefined' ? window : this);
