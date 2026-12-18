/* Feedback Kit revision-record engine (kit 0.4, saving architecture v1.1 with amendments v1.2).
   Platform independent. Every record is written once under a unique name and never changed
   by the kit; the current state of a note is worked out by reading its records.

   A storage adapter provides (assessment v1.1 section 7):
     put(name, text)  create or replace one record, all-or-nothing          (S1)
     get(name)        the record's text, or null if missing; throws on error (S2)
     list()           { items: [{ name, text }], complete: boolean }          (S3)
     del(name)        delete one record; needs no space                      (S4)
     limit            optional { records } for warnings
   and throws errors with code 'full' (storage full) or 'temporary' (try again). Other codes are permanent.

   Record kinds (all named by note and a random ID):
     chg  a change: the note's complete state after one change, its parents and what it has seen
     del  a deletion: the exact change IDs and fingerprints the owner saw and approved (A1)
     rem  a removal: change IDs that must not be kept or shown (A6)
     ph   a disposable placeholder kept for deleting at full storage (A2)
     pic  a picture claim: picture file P belongs to change C (v1.1 section 6)
     ab   an abandonment: change C will never be published; its pictures may go
*/
(function (root) {
  'use strict';

  // ---------- exact bytes and fingerprints (A4) ----------
  function canon(v) {                                    // keys sorted, no spaces, text unchanged
    if (v === null || typeof v !== 'object') {
      if (typeof v === 'number' && !isFinite(v)) throw err('invalid', 'numbers must be finite');
      if (v === undefined) throw err('invalid', 'undefined is not allowed');
      return JSON.stringify(v);
    }
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    return '{' + Object.keys(v).filter(function (k) { return v[k] !== undefined; }).sort()
      .map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
  }
  function subtle() {
    var c = (typeof crypto !== 'undefined' && crypto) || (root && root.crypto);
    if (!c || !c.subtle) throw err('no secure functions', 'this page has no secure functions, so notes can\'t be saved safely here');   // v1.1 9.10
    return c.subtle;
  }
  function sha256(text) {
    return subtle().digest('SHA-256', new TextEncoder().encode(text)).then(function (buf) {
      return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    });
  }
  function randomId() {
    var c = (typeof crypto !== 'undefined' && crypto) || (root && root.crypto), a = new Uint8Array(16);
    if (!c || !c.getRandomValues) throw err('no secure functions', 'no secure random numbers');
    c.getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  function err(code, msg, extra) { var e = new Error(msg); e.code = code; if (extra) for (var k in extra) e[k] = extra[k]; return e; }

  // A stored record is the canonical text of { b: <body text>, f: <fingerprint of body text> }.
  function seal(body) {
    var b = canon(body);
    return sha256(b).then(function (f) { return { body: body, fp: f, text: canon({ b: b, f: f }), name: body && PREFIX[body.kind] ? nameFor(body, f) : undefined }; });
  }
  function unseal(name, text) {                          // returns { name, body, fp, ok }
    var outer, body;
    try { outer = JSON.parse(text); body = JSON.parse(outer.b); } catch (e) { return Promise.resolve({ name: name, ok: false, why: 'unreadable' }); }
    return sha256(outer.b).then(function (f) { return { name: name, body: body, fp: outer.f, ok: f === outer.f, why: f === outer.f ? '' : 'fingerprint does not match' }; });
  }

  var PREFIX = { chg: 'chg-', del: 'del-', rem: 'rem-', ph: 'ph-', pic: 'pic-', ab: 'ab-' };
  // Change, deletion and removal records are named by note, ID and fingerprint, so two different
  // contents can never share a name and replace one another (I06, ChatGPT section 3).
  function nameFor(body, fp) {
    switch (body.kind) {
      case 'chg': case 'del': case 'rem': if (!fp) throw err('invalid', 'a fingerprint is needed to name this record'); return PREFIX[body.kind] + body.note + '-' + body.id + '-' + fp.slice(0, 16);
      case 'ph': return 'ph-' + body.note;
      case 'pic': return 'pic-' + body.change + '-' + body.picture;
      case 'ab': return 'ab-' + body.change;
    }
    throw err('invalid', 'unknown record kind');
  }

  // ---------- reading: the state of every note ----------
  // Returns { complete, notes: { <noteId>: NoteView }, faults: [...], pictures: {...}, counts }.
  // NoteView: { id, status, current, heads, held, conflict, reasons, approvedForCleanup, ... }
  //   status: 'ok' | 'conflict' | 'deleted' | 'withheld' | 'removing'
  function resolve(listing) {
    return Promise.all(listing.items.map(function (it) { return unseal(it.name, it.text); })).then(function (recs) {
      var out = { complete: !!listing.complete, notes: {}, faults: [], claims: [], abandoned: {}, counts: { records: listing.items.length } };
      var by = {};                                         // note -> { chg:{id:rec}, del:[], rem:[], ph:bool }
      function slot(n) { return by[n] || (by[n] = { chg: {}, del: [], rem: [], ph: false, bad: [], dup: [] }); }
      recs.forEach(function (r) {
        if (!r.ok) {                                       // a replaced or damaged record is a fault, never used (v1.1 section 8)
          var m = /^(chg|del|rem)-([^-]+)-/.exec(r.name);
          out.faults.push({ name: r.name, why: r.why, note: m ? m[2] : null });
          if (m) slot(m[2]).bad.push(r.name);
          return;
        }
        var b = r.body;
        var older = (b.kind === 'chg' || b.kind === 'del' || b.kind === 'rem') && r.name === PREFIX[b.kind] + b.note + '-' + b.id;   // kit 0.4 names
        if (nameFor(b, r.fp) !== r.name && !older) { out.faults.push({ name: r.name, why: 'name does not match contents', note: b.note || null }); if (b.note) slot(b.note).bad.push(r.name); return; }
        if (b.kind === 'chg') {
          var sl = slot(b.note);
          if (sl.chg[b.id] && sl.chg[b.id].name !== r.name) { sl.dup.push(b.id); out.faults.push({ name: r.name, why: 'two different versions under one change ID', note: b.note }); }
          else sl.chg[b.id] = r;
        }
        else if (b.kind === 'del') slot(b.note).del.push(r);
        else if (b.kind === 'rem') slot(b.note).rem.push(r);
        else if (b.kind === 'ph') slot(b.note).ph = true;
        else if (b.kind === 'pic') out.claims.push(b);
        else if (b.kind === 'ab') out.abandoned[b.change] = true;
      });
      Object.keys(by).forEach(function (n) { out.notes[n] = noteView(n, by[n], out.complete); });
      return out;
    });
  }

  function noteView(n, s, complete) {
    var v = { id: n, status: 'ok', current: null, heads: [], held: [], reasons: [], approvedForCleanup: [], placeholder: s.ph, changes: Object.keys(s.chg).length, removals: [] };
    if (!complete) { v.status = 'withheld'; v.reasons.push('storage could not be read completely'); }   // A5
    if (s.bad.length) { v.status = 'withheld'; v.reasons.push('a stored record does not match its fingerprint'); }
    if (s.dup.length) { v.status = 'withheld'; v.reasons.push('two different versions were saved under one change ID; both are kept'); }
    v.faulty = !!(s.bad.length || s.dup.length);
    v.nameOf = {}; Object.keys(s.chg).forEach(function (id) { v.nameOf[id] = s.chg[id].name; });

    // Removal: covered changes, and anything built on them that hasn't seen the removal (A6, A7).
    var covered = {}, remIds = {};
    s.rem.forEach(function (r) { remIds[r.body.id] = r.body; r.body.covers.forEach(function (id) { covered[id] = r.body.id; }); v.removals.push(r.body.id); });
    var chg = s.chg, ids = Object.keys(chg);
    function restricted(id, seen) {                       // walks ancestry; a covered ancestor not acknowledged restricts
      var stack = [id], visited = {};
      while (stack.length) {
        var c = stack.pop(); if (visited[c]) continue; visited[c] = true;
        if (covered[c] && c !== id && (seen || []).indexOf(covered[c]) < 0) return true;
        var rec = chg[c]; if (rec) rec.body.parents.forEach(function (p) { stack.push(p); });
      }
      return false;
    }
    // For each removal, the changes that acknowledge it and everything they were built on count as reviewed.
    var reviewed = {};
    Object.keys(remIds).forEach(function (rid) {
      reviewed[rid] = {};
      ids.forEach(function (id) {
        if ((chg[id].body.seen || []).indexOf(rid) < 0) return;
        var stack = [id];
        while (stack.length) { var c = stack.pop(); if (reviewed[rid][c]) continue; reviewed[rid][c] = true; var rc = chg[c]; if (rc) rc.body.parents.forEach(function (p) { stack.push(p); }); }
      });
    });
    var visible = {};
    ids.forEach(function (id) {
      var b = chg[id].body;
      if (covered[id]) return;                            // removed material is never shown
      if (restricted(id, b.seen)) { v.held.push({ id: id, name: chg[id].name, why: 'built on removed material' }); return; }
      var unreviewed = Object.keys(remIds).filter(function (rid) { return (b.seen || []).indexOf(rid) < 0 && !reviewed[rid][id]; });
      if (unreviewed.length) { v.held.push({ id: id, name: chg[id].name, why: 'made without knowing about a removal' }); return; }   // ChatGPT: a returning device can't publish
      visible[id] = chg[id];
    });

    // Missing parents and parent fingerprints (v1.1 section 8).
    Object.keys(visible).forEach(function (id) {
      var b = visible[id].body;
      b.parents.forEach(function (p) {
        if (covered[p]) return;                           // parent removed by an acknowledged removal
        var pr = chg[p];
        if (!pr) { v.status = 'withheld'; v.reasons.push('an earlier change of this note is missing'); return; }
        if (b.parentFp && b.parentFp[p] && b.parentFp[p] !== pr.fp) { v.status = 'withheld'; v.reasons.push('an earlier change no longer matches what was saved'); }
      });
      (b.seen || []).forEach(function (rid) { if (!remIds[rid]) { v.status = 'withheld'; v.reasons.push('a removal this note refers to is missing'); } });
    });

    v.known = Object.keys(visible).map(function (id) { return { id: id, fp: visible[id].fp }; });   // what the owner can see
    v.usedPictures = {};                                  // pictures used by any stored change, visible or held
    ids.forEach(function (id) { var st = chg[id].body.state; if (st && st.pictureId) v.usedPictures[st.pictureId] = (v.usedPictures[st.pictureId] || []).concat([id]); });
    // Deletion (A1): the note is closed; only the approved changes may be cleaned up; anything else is held.
    if (s.del.length) {
      var approved = {};
      s.del.forEach(function (d) { d.body.approved.forEach(function (a) { approved[a.id] = a.fp; }); });
      v.status = v.status === 'withheld' ? 'withheld' : 'deleted';
      v.deleted = s.del.map(function (d) { return { id: d.body.id, at: d.body.at, by: d.body.by }; });
      v.approvedIds = {};
      Object.keys(approved).forEach(function (id) { if (!chg[id] || chg[id].fp === approved[id]) v.approvedIds[id] = true; });   // from the deletion record itself, which stays
      ids.forEach(function (id) {
        if (approved[id] && approved[id] === chg[id].fp) { v.approvedForCleanup.push(chg[id].name); v.approvedIds[id] = true; }
        else if (!v.held.some(function (h) { return h.id === id; })) v.held.push({ id: id, name: chg[id].name, why: 'changed elsewhere and not seen when the note was deleted' });
      });
      return v;
    }

    // Which changes each visible change grew from (used to place a picture link on the right line of versions).
    v.ancestors = {};
    Object.keys(visible).forEach(function (id) {
      var seen = {}, stack = chg[id].body.parents.slice();
      while (stack.length) { var c = stack.pop(); if (seen[c]) continue; seen[c] = true; var rc = chg[c]; if (rc) rc.body.parents.forEach(function (q) { stack.push(q); }); }
      v.ancestors[id] = seen;
    });
    // Heads: visible changes nothing visible is built on. Revision numbers decide nothing (v1.1 section 1).
    var child = {};
    Object.keys(visible).forEach(function (id) { visible[id].body.parents.forEach(function (p) { child[p] = true; }); });
    v.heads = Object.keys(visible).filter(function (id) { return !child[id]; }).sort(function (a, b) {
      var ra = visible[a].body.rev, rb = visible[b].body.rev; return rb - ra || (a < b ? -1 : 1);
    }).map(function (id) { return { id: id, fp: visible[id].fp, rev: visible[id].body.rev, state: visible[id].body.state, at: visible[id].body.at, by: visible[id].body.by }; });
    if (s.rem.length && !v.heads.length && ids.length) { if (v.status === 'ok') v.status = 'removing'; v.reasons.push('a removal is in progress; the clean copy is not ready yet'); }
    if (v.status === 'ok' && v.heads.length > 1) v.status = 'conflict';
    if (v.heads.length) v.current = v.heads[0];
    if (!ids.length && v.status === 'ok') v.status = 'empty';
    return v;
  }

  // ---------- writing ----------
  function makeEngine(adapter, opts) {
    opts = opts || {};
    var who = opts.who || 'owner';
    function now() { return (opts.now ? opts.now() : new Date()).toISOString(); }
    function read() { return adapter.list().then(resolve); }

    // A change is prepared once, with its permanent ID and exact text, then sent as often as needed (A4, v1.1 section 2).
    function prepareChange(noteId, state, base, extra) {
      base = base || {};
      var parents = (base.heads || []).map(function (h) { return h.id; }).sort();
      var parentFp = {}; (base.heads || []).forEach(function (h) { parentFp[h.id] = h.fp; });
      var body = { kind: 'chg', v: 1, note: noteId, id: randomId(), parents: parents, parentFp: parentFp,
        seen: (base.removals || []).slice().sort(), rev: Math.max.apply(null, [0].concat((base.heads || []).map(function (h) { return h.rev; }))) + 1,
        at: now(), by: (extra && extra.by) || who, state: state };
      if (extra && extra.resolution) body.resolution = extra.resolution;
      return seal(body).then(function (s) { return { name: s.name, text: s.text, fp: s.fp, body: body }; });
    }
    function newNoteId() { return 'n' + randomId().slice(0, 20); }

    // Send a prepared record. Checks deletion and removal first (A7): a change to a deleted note,
    // or one built on removed material, is not sent; it is held on the device for review.
    function send(prep) {
      // A record is sent only under the name its own contents give it, so two different records can never share a name (I06).
      return unseal(prep.name, prep.text).then(function (u) {
        if (!u.ok || (u.body.kind === 'chg' || u.body.kind === 'del' || u.body.kind === 'rem') && nameFor(u.body, u.fp) !== prep.name) return 'invalid record';
        return adapter.get(prep.name);
      }).then(function (have) {
        if (have === 'invalid record') return 'invalid record';
        if (have === prep.text) return 'already saved';
        if (have !== null) return 'conflicting copy';      // same name, different bytes: never overwrite (v1.1 section 2)
        return read().then(function (st) {
          if (!st.complete) return 'held: storage incomplete';   // A5: nothing is sent while deletions or removals might be missed
          var nv = st.notes[prep.body.note];
          if (prep.body.kind === 'chg' && nv) {
            if (nv.deleted) return 'held: note deleted';
            if (nv.faulty) return 'held: stored history does not check out';
            var known = prep.body.seen || [];
            if (nv.removals.some(function (r) { return known.indexOf(r) < 0; })) return 'held: removal not seen';
          }
          return adapter.put(prep.name, prep.text).then(function () { return 'sent'; });
        });
      }).then(function (outcome) {
        if (outcome !== 'sent') return outcome;
        return adapter.get(prep.name).then(function (back) { return back === prep.text ? 'saved' : 'not confirmed'; });   // confirmed only by reading back
      });
    }

    // New note: placeholder first (A2), then the first change.
    function createNote(state, noteId) {
      var id = noteId || newNoteId();
      return Promise.all([seal({ kind: 'ph', note: id }), prepareChange(id, state, null)]).then(function (r) {
        return { noteId: id, placeholder: { name: 'ph-' + id, text: r[0].text }, change: r[1] };
      });
    }
    function sendPlaceholder(p) { return adapter.get(p.name).then(function (h) { return h === p.text ? 'saved' : adapter.put(p.name, p.text).then(function () { return 'saved'; }); }); }

    // Delete: list exactly what the owner saw (A1). At full storage, free only the note's own
    // placeholder, then write the deletion under its own name (A2). Never removes note data first.
    function deleteNote(view) {
      var approved = [];
      return read().then(function (st) {
        if (!st.complete) throw err('incomplete', 'storage can\'t be read completely, so nothing was deleted');
        var seen = {}; (view.known || []).forEach(function (c) { seen[c.id] = c.fp; });
        // what the owner saw: the changes behind the view they acted on
        return adapter.list().then(function (l) { return Promise.all(l.items.filter(function (i) { return i.name.indexOf('chg-' + view.id + '-') === 0; }).map(function (i) { return unseal(i.name, i.text); })); })
          .then(function (recs) {
            recs.forEach(function (r) { if (r.ok && seen[r.body.id] === r.fp) approved.push({ id: r.body.id, fp: r.fp }); });
            approved.sort(function (a, b) { return a.id < b.id ? -1 : 1; });
            var body = { kind: 'del', v: 1, note: view.id, id: randomId(), approved: approved, at: now(), by: who };
            return seal(body).then(function (s) {
              var name = s.name;
              return adapter.put(name, s.text).catch(function (e) {
                if (e.code !== 'full') throw e;
                return adapter.get('ph-' + view.id).then(function (ph) {
                  if (ph === null) throw err('full', 'storage is full and this note has no spare space kept for deleting it; nothing was deleted');
                  return adapter.del('ph-' + view.id).then(function () { return adapter.put(name, s.text); }).catch(function (e2) {
                    if (e2.code === 'full') throw err('full', 'storage filled up again before the deletion could be saved; the note is intact');
                    throw e2;
                  });
                });
              }).then(function () { return adapter.get(name); }).then(function (back) {
                if (back !== s.text) throw err('not confirmed', 'the deletion could not be confirmed; the note is intact');
                return { deletion: body.id, approved: approved.length, unseen: recs.filter(function (r) { return r.ok && !seen[r.body.id]; }).length };
              });
            });
          });
      });
    }

    // Clean-up after deletion: a separate step, only listed records (A1). Reading never deletes.
    function cleanup(noteId, pictures) {
      return read().then(function (st) {
        var nv = st.notes[noteId];
        if (!st.complete) return { done: 0, left: 0, refused: 'storage can\'t be read completely' };
        if (!nv || !nv.deleted) return { done: 0, left: 0 };
        if (nv.faulty || nv.status === 'withheld' || (nv.reasons || []).length) return { done: 0, left: 0, refused: 'this note\'s stored history doesn\'t check out, so nothing was removed' };
        var names = nv.approvedForCleanup.slice();
        if (nv.placeholder) names.push('ph-' + noteId);
        var done = 0, failed = [];
        return names.reduce(function (c, n) { return c.then(function () {               // each removal confirmed by reading back
          return adapter.del(n).then(function () { return adapter.get(n); }).then(function (still) { if (still === null) done++; else failed.push(n); }, function () { failed.push(n); });
        }); }, Promise.resolve())
          .then(function () { return { done: done, left: failed.length, held: nv.held.length }; });
      });
    }

    // Owner resolves a conflict: a new change based on every head shown (v1.1 section 1).
    function resolveConflict(view, keepId, state) {
      return prepareChange(view.id, state, view, { resolution: { method: 'owner chose', kept: keepId, setAside: view.heads.map(function (h) { return h.id; }).filter(function (i) { return i !== keepId; }).sort() } });
    }

    // Private-detail removal in stages (A6): block, clean copy, prove, publish, remove originals.
    function removeDetail(view, cleanState, coversIds) {
      return read().then(function (st) {
        var nv = st.notes[view.id];
        if (!st.complete) throw err('incomplete', 'storage can\'t be read completely, so nothing was removed');
        if (!nv || nv.deleted || nv.faulty || nv.status === 'withheld') throw err('withheld', 'this note\'s stored history doesn\'t check out, so nothing was removed');
        return removeDetailChecked(nv, cleanState, coversIds);
      });
    }
    function removeDetailChecked(view, cleanState, coversIds) {
      var remBody = { kind: 'rem', v: 1, note: view.id, id: randomId(), covers: coversIds.slice().sort(), at: now(), by: who };
      var stage = 'block';
      return seal(remBody).then(function (rs) {
        var remName = rs.name;
        return adapter.put(remName, rs.text).then(function () { return adapter.get(remName); }).then(function (b) { if (b !== rs.text) throw err('not confirmed', 'the removal could not be started; nothing was changed'); })
          .then(function () { stage = 'clean'; return prepareChange(view.id, cleanState, { heads: view.heads, removals: (view.removals || []).concat([remBody.id]) }); })
          .then(function (clean) { return adapter.put(clean.name, clean.text).then(function () { return adapter.get(clean.name); }).then(function (b) { if (b !== clean.text) throw err('not confirmed', 'the clean copy could not be confirmed; originals kept'); return clean; }); })
          .then(function (clean) {
            stage = 'prove';                                   // the clean copy must stand on its own
            return read().then(function (st) {
              var nv = st.notes[view.id];
              if (!nv || !nv.current || nv.current.id !== clean.body.id) throw err('not proved', 'the clean copy does not stand on its own yet; originals kept');
              stage = 'remove';
              var done = 0, left = [];
              return coversIds.reduce(function (c, id) { return c.then(function () { var nm = (view.nameOf || {})[id]; if (!nm) { left.push(id); return; }
                return adapter.del(nm).then(function () { return adapter.get(nm); }).then(function (still) { if (still === null) done++; else left.push(id); }, function () { left.push(id); }); }); }, Promise.resolve())
                .then(function () { return { removal: remBody.id, removed: done, outstanding: left, complete: left.length === 0 }; });
            });
          });
      }).catch(function (e) { e.stage = stage; throw e; });
    }

    // Pictures (v1.1 section 6, A3): claim after upload, classify by evidence only.
    function claimPicture(noteId, changeId, pictureId) {
      var body = { kind: 'pic', note: noteId, change: changeId, picture: pictureId };
      return seal(body).then(function (s) { var n = nameFor(body); return adapter.put(n, s.text).then(function () { return n; }); });
    }
    function abandon(changeId) {
      var body = { kind: 'ab', change: changeId };
      return seal(body).then(function (s) { return adapter.put(nameFor(body), s.text); });
    }
    function classifyPictures(st, pictureIds, waiting) {
      waiting = waiting || {};                              // change IDs still waiting on this device
      var use = {}, out = {};
      Object.keys(st.notes).forEach(function (n) {
        var nv = st.notes[n];
        Object.keys(nv.usedPictures || {}).forEach(function (p) {
          var users = nv.usedPictures[p];
          if (!nv.deleted || users.some(function (id) { return !(nv.approvedIds || {})[id]; })) use[p] = 'in use';   // held changes keep their pictures
        });
      });
      var claimBy = {}; st.claims.forEach(function (c) { (claimBy[c.picture] = claimBy[c.picture] || []).push(c); });
      pictureIds.forEach(function (p) {
        if (!st.complete) { out[p] = 'undecided'; return; }
        if (use[p]) { out[p] = 'in use'; return; }
        var cl = claimBy[p];
        if (!cl) { out[p] = 'unclaimed'; return; }        // never deleted automatically
        var cls = cl.map(function (c) {
          var nv = st.notes[c.note];
          if (waiting[c.change]) return 'unfinished';
          if (nv && nv.deleted) return (nv.approvedIds || {})[c.change] ? 'superseded' : 'held';
          if (st.abandoned[c.change]) return 'abandoned';
          // superseded only when the note's current version already uses a DIFFERENT picture for that change (a duplicate upload);
          // a claim whose link may still be in progress (no picture on the current version yet) stays unfinished
          if (nv && nv.status === 'ok' && nv.current && nv.current.state && nv.current.state.pictureId && nv.current.state.pictureId !== p &&
              (nv.current.id === c.change || nv.current.state.pictureChange === c.change)) return 'superseded';
          return 'unfinished';
        });
        out[p] = cls.indexOf('held') >= 0 ? 'held' : cls.indexOf('unfinished') >= 0 ? 'unfinished' : cls[0];
      });
      return out;
    }

    return { read: read, prepareChange: prepareChange, send: send, createNote: createNote, sendPlaceholder: sendPlaceholder,
      deleteNote: deleteNote, cleanup: cleanup, resolveConflict: resolveConflict, removeDetail: removeDetail,
      claimPicture: claimPicture, abandon: abandon, classifyPictures: classifyPictures, newNoteId: newNoteId };
  }

  var api = { canon: canon, sha256: sha256, seal: seal, unseal: unseal, resolve: resolve, makeEngine: makeEngine, nameFor: nameFor, randomId: randomId };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FeedbackKitRevlog = api;
})(typeof window !== 'undefined' ? window : this);
