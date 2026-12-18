// Breaking tests for the revision-record engine (saving architecture v1.1 with amendments v1.2).
// The stand-in store follows Claude's documented page rules: last save to a name wins, no conditional
// saves, saves can be delayed and delivered late, listings can be incomplete, a record limit where
// saves to existing names still succeed. Usage: node dev/revlog_test.cjs
'use strict';
const R = require('./feedback-kit/revlog.js');
let fails = 0;
const ok = (n, c, x) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? ' — ' + (typeof x === 'string' ? x : JSON.stringify(x)) : '')); if (!c) fails++; };
const full = (m) => { const e = new Error(m || 'full'); e.code = 'full'; return e; };

function store(max = 25000) {
  const m = new Map(), s = { m, max, complete: true, failDel: new Set(), log: [] };
  s.adapter = {
    put: async (n, t) => { if (!m.has(n) && m.size >= s.max) throw full(); m.set(n, t); s.log.push(['put', n]); },
    get: async (n) => (m.has(n) ? m.get(n) : null),
    list: async () => ({ items: [...m.entries()].map(([name, text]) => ({ name, text })), complete: s.complete }),
    del: async (n) => { if (s.failDel.has(n)) { const e = new Error('offline'); e.code = 'temporary'; throw e; } m.delete(n); s.log.push(['del', n]); }
  };
  return s;
}
const engine = (s, who) => R.makeEngine(s.adapter, { who });
const view = async (e, id) => (await e.read()).notes[id];
async function newNote(e, state) { const c = await e.createNote(state); await e.sendPlaceholder(c.placeholder); ok('  setup: first change saved', (await e.send(c.change)) === 'saved'); return c; }
async function edit(e, id, state) { const v = await view(e, id); const p = await e.prepareChange(id, state, v); return { p, out: await e.send(p) }; }

(async () => {
  // ---- exact bytes (A4) ----
  ok('A4 same contents in any key order give the same bytes and fingerprint',
    (await R.seal({ b: 1, a: [2, { y: 1, x: 2 }] })).text === (await R.seal({ a: [2, { x: 2, y: 1 }], b: 1 })).text);
  ok('A4 the owner\'s text is never altered', JSON.parse(JSON.parse((await R.seal({ t: '  é\u00a0x ' })).text).b).t === '  é\u00a0x ');

  // ---- 18/20: a late save can't destroy a newer one ----
  { const s = store(), A = engine(s, 'A'), B = engine(s, 'B');
    const c = await newNote(A, { note: 'first', status: 'waiting' });
    let v = await view(B, c.noteId);
    for (const st of ['in progress', 'fixed in development', 'done']) { const { p } = await edit(B, c.noteId, { note: 'newer', status: st }); await B.send(p); }
    const lateSame = await A.send(c.change);                       // a repeat of A's first save arriving late
    v = await view(A, c.noteId);
    ok('18/20 a late repeat of an old save leaves the newer note current', v.status === 'ok' && v.current.state.status === 'done' && v.current.rev === 4, { status: v.status, rev: v.current.rev, lateSame });
    const old = await A.prepareChange(c.noteId, { note: 'old edit', status: 'waiting' }, { heads: [{ id: c.change.body.id, fp: c.change.fp, rev: 1 }] });
    await s.adapter.put(old.name, old.text);                        // a delayed different save built on revision 1 lands after revision 4
    v = await view(A, c.noteId);
    ok('18/20 a late save built on revision 1 is kept and shown as a conflict; revision 4 is not lost', v.status === 'conflict' && v.heads.some(h => h.rev === 4 && h.state.note === 'newer') && v.heads.some(h => h.state.note === 'old edit'), v.heads.map(h => h.rev));
  }

  // ---- competing revisions with different numbers (req 1) ----
  { const s = store(), A = engine(s, 'A'), B = engine(s, 'B');
    const c = await newNote(A, { note: 'x' });
    const base = await view(A, c.noteId);
    let a = base; for (let i = 0; i < 4; i++) { const p = await A.prepareChange(c.noteId, { note: 'A' + i }, a); await A.send(p); a = await view(A, c.noteId); }
    const pb = await B.prepareChange(c.noteId, { note: 'B' }, base); await s.adapter.put(pb.name, pb.text);
    let v = await view(A, c.noteId);
    ok('1 branches at revisions 5 and 2 from a shared revision 1 are a conflict', v.status === 'conflict' && v.heads.map(h => h.rev).sort().join() === '2,5', v.heads.map(h => h.rev));
    const res = await A.resolveConflict(v, v.heads[0].id, v.heads[0].state); await A.send(res);
    v = await view(A, c.noteId);
    ok('1 owner resolution settles it, and the set-aside branch is still stored', v.status === 'ok' && s.m.has(pb.name) && v.current.state.note === 'A3', v.status);
    const late = await B.prepareChange(c.noteId, { note: 'B again' }, { heads: [{ id: pb.body.id, fp: (await R.seal(pb.body)).fp, rev: 2 }] }); await s.adapter.put(late.name, late.text);
    v = await view(A, c.noteId);
    ok('1 a third branch arriving after the resolution raises a new conflict', v.status === 'conflict', v.status);
    const resRec = [...s.m.keys()].find(k => k.includes(res.body.id));
    ok('1 the resolution record is kept and says how it was resolved', !!resRec && JSON.parse(JSON.parse(s.m.get(resRec)).b).resolution.method === 'owner chose');
  }

  // ---- duplicates (req 2) ----
  { const s = store(), A = engine(s);
    const c = await newNote(A, { note: 'x' });
    const before = s.m.size, again = await A.send(c.change);
    ok('2 a retry of the same prepared change makes no second record', s.m.size === before && again === 'already saved', again);
    const forged = c.change.text.replace('"x"', '"y"'); await s.adapter.put('tmp', forged); s.m.delete('tmp');
    const p2 = { ...c.change, text: c.change.text.replace('x', 'y') };
    const res = await A.send(p2);
    ok('2 same name with different bytes is refused or reported, never overwritten', (res === 'conflicting copy' || res === 'invalid record') && s.m.get(c.change.name) === c.change.text, res);
  }

  // ---- I06: two devices, one change ID, different contents ----
  { const s = store(), A = engine(s, 'A'), B = engine(s, 'B');
    const c = await newNote(A, { note: 'x' }); const base = await view(A, c.noteId);
    const pa = await A.prepareChange(c.noteId, { note: 'Device A' }, base);
    const bodyB = { ...pa.body, state: { note: 'Device B' } }, sb = await R.seal(bodyB);
    const pb = { name: sb.name, text: sb.text, fp: sb.fp, body: bodyB };   // B's genuine record: same change ID, its own name
    const [oa, ob] = await Promise.all([A.send(pa), B.send(pb)]);
    const v = await view(A, c.noteId);
    ok('I06 one change ID, two different contents: both stored under different names, neither replaced', oa === 'saved' && ob === 'saved' && s.m.get(pa.name) === pa.text && s.m.get(pb.name) === pb.text && pa.name !== pb.name, { oa, ob });
    ok('I06 the note is withheld with the reason shown, nothing removed', v.status === 'withheld' && v.reasons.some(r => /two different versions/.test(r)), v.reasons);
    const forged = { ...pb, name: pa.name };                              // a record sent under someone else's name
    ok('I06 a record whose name doesn\'t match its contents is never sent', (await B.send(forged)) === 'invalid record' && s.m.get(pa.name) === pa.text);
  }

  // ---- A1: deleting keeps the unseen edit ----
  { const s = store(), iPad = engine(s, 'iPad'), Mac = engine(s, 'Mac');
    const c = await newNote(iPad, { note: 'r1' });
    for (let i = 2; i <= 5; i++) await edit(iPad, c.noteId, { note: 'r' + i });
    const macView = await view(Mac, c.noteId);                          // the Mac sees revision 5
    const r6 = await edit(iPad, c.noteId, { note: 'r6: the button is hard to reach' });   // the iPad saves 6 and drops its waiting copy
    ok('  setup: iPad saved revision 6', r6.out === 'saved');
    const d = await Mac.deleteNote(macView);
    const third = engine(s, 'third');
    let v = await view(third, c.noteId);
    ok('A1 the note is hidden on a third device', v.status === 'deleted');
    ok('A1 revision 6, unseen by the Mac, is held, not approved for destruction', v.held.some(h => h.id === r6.p.body.id) && !v.approvedForCleanup.includes(r6.p.body.id) && d.unseen === 1, { held: v.held.length, approved: v.approvedForCleanup.length });
    const delsBeforeCleanup = s.log.filter(([op]) => op === 'del').length;
    await third.read(); await iPad.read();
    const delsAfterReading = s.log.filter(([op]) => op === 'del').length;
    const cu = await third.cleanup(c.noteId);
    ok('A1 clean-up removes only the five approved changes', cu.done === 6 && s.m.get(r6.p.name) === r6.p.text, cu);   // 5 changes + placeholder
    const kept = JSON.parse(JSON.parse(s.m.get(r6.p.name)).b).state.note;
    ok('A1 revision 6\'s exact words are recoverable after clean-up', kept === 'r6: the button is hard to reach', kept);
    ok('A1 reading alone deleted nothing (deletions happen only in the clean-up step)', delsBeforeCleanup === 0 && delsAfterReading === 0, { delsBeforeCleanup, delsAfterReading });
    const late = await iPad.prepareChange(c.noteId, { note: 'r7' }, { heads: [{ id: r6.p.body.id, fp: r6.p.fp, rev: 6 }] });
    ok('A1/A7 a later change to the deleted note is held on the device, not sent', (await iPad.send(late)) === 'held: note deleted' && !s.m.has(late.name));
  }

  // ---- A2: a late placeholder write can't undo a deletion ----
  { const s = store(), A = engine(s);
    const c = await newNote(A, { note: 'x' });
    await A.deleteNote(await view(A, c.noteId));
    await s.adapter.put(c.placeholder.name, c.placeholder.text);          // delayed repeat of the original placeholder write
    const v = await view(A, c.noteId);
    ok('A2 a delayed repeat of the placeholder write leaves the note deleted', v.status === 'deleted', v.status);
  }

  // ---- A2 / S16 / B6 / B7: deleting at full storage ----
  { const s = store(4), A = engine(s);
    const c = await newNote(A, { note: 'x' });                          // placeholder + change = 2
    await s.adapter.put('filler-1', 'x'); await s.adapter.put('filler-2', 'x');   // full: 4 of 4
    const d = await A.deleteNote(await view(A, c.noteId));
    ok('S16 at full storage the note is deleted using its own placeholder', !!d.deletion && (await view(A, c.noteId)).status === 'deleted', d);
    ok('B6 no note record was freed to make room', s.m.has(c.change.name));
  }
  { const s = store(4), A = engine(s);
    const c = await newNote(A, { note: 'x' });
    await s.adapter.put('filler-1', 'x'); await s.adapter.put('filler-2', 'x');
    const realDel = s.adapter.del;                                     // another device takes the freed space at once
    s.adapter.del = async (n) => { await realDel(n); if (n.startsWith('ph-')) await s.adapter.put('other-device', 'x'); };
    let e = null; try { await A.deleteNote(await view(A, c.noteId)); } catch (x) { e = x; }
    const v = await view(A, c.noteId);
    ok('B7 if another device takes the space, deletion fails safely and the note is intact', e && e.code === 'full' && v.status === 'ok' && v.current.state.note === 'x', e && e.message);
    ok('B7 reported as a safe refusal, not as a deletion', /intact/.test(e.message));
  }
  { const s = store(3), A = engine(s);
    const c = await newNote(A, { note: 'x' });
    await s.adapter.del(c.placeholder.name); await s.adapter.put('f1', 'x'); await s.adapter.put('f2', 'x');
    let e = null; try { await A.deleteNote(await view(A, c.noteId)); } catch (x) { e = x; }
    ok('S16 legacy case (no placeholder, completely full): refused safely, note intact', e && e.code === 'full' && s.m.has(c.change.name), e && e.message);
  }

  // ---- A6 / B1 / B2 / A7: private-detail removal ----
  { const s = store(), A = engine(s, 'A'), Off = engine(s, 'offline');
    const c = await newNote(A, { note: 'Ann Example, NHS 943 476 5919. Screen froze.' });
    const before = await view(A, c.noteId);
    const offlineBase = before;                                          // an offline device saw this version
    const r = await A.removeDetail(before, { note: '[removed]. Screen froze.' }, before.known.map(k => k.id));
    let v = await view(A, c.noteId);
    ok('A6 removal publishes the clean copy and removes the original', r.complete && v.status === 'ok' && v.current.state.note === '[removed]. Screen froze.' && !s.m.has(c.change.name), r);
    const offline = await Off.prepareChange(c.noteId, { note: 'Ann Example, NHS 943 476 5919. Screen froze. Also slow.' }, offlineBase);
    ok('A7 an offline device returning with a change built on removed material does not send it', (await Off.send(offline)) === 'held: removal not seen' && !s.m.has(offline.name));
    await s.adapter.put(offline.name, offline.text);                     // or it was already in flight
    v = await view(A, c.noteId);
    ok('A7 if it lands anyway, it is never shown and is held for review', v.current.state.note === '[removed]. Screen froze.' && v.held.some(h => h.id === offline.body.id), v.held);
  }
  { const s = store(), A = engine(s);
    const c = await newNote(A, { note: 'private detail' });
    const before = await view(A, c.noteId);
    const realPut = s.adapter.put; let n = 0;
    s.adapter.put = async (name, t) => { if (name.startsWith('chg-') && ++n === 1) { const e = new Error('stopped'); e.code = 'temporary'; throw e; } return realPut(name, t); };
    let e = null; try { await A.removeDetail(before, { note: '[removed]' }, before.known.map(k => k.id)); } catch (x) { e = x; }
    const v = await view(A, c.noteId);
    ok('B2 stopped after blocking, before the clean copy: originals still stored, note not shown as normal', e && e.stage === 'clean' && s.m.has(c.change.name) && v.status === 'removing', { stage: e && e.stage, status: v.status });
  }

  // ---- req 8: incomplete storage information ----
  { const s = store(), A = engine(s);
    const c = await newNote(A, { note: 'x' });
    s.complete = false;
    const v = await view(A, c.noteId);
    ok('8 an incomplete listing withholds the note', v.status === 'withheld', v.status);
    let e = null; try { await A.deleteNote(v); } catch (x) { e = x; }
    ok('8 deletion refused while storage can\'t be read completely', e && e.code === 'incomplete');
    const p = await A.prepareChange(c.noteId, { note: 'y' }, v); const out = await A.send(p);
    ok('8 (A5) nothing is sent while storage can\'t be read completely; the change stays on the device', out === 'held: storage incomplete' && !s.m.has(p.name), out);
    s.complete = true; await A.deleteNote(await view(A, c.noteId)); s.complete = false;
    ok('8 clean-up refused while storage can\'t be read completely', !!(await A.cleanup(c.noteId)).refused);
  }

  // ---- section 9.1 / 21: changes made outside the kit ----
  { const s = store(), A = engine(s);
    const c = await newNote(A, { note: 'original' });
    await edit(A, c.noteId, { note: 'second' });
    const forgedBody = { ...c.change.body, state: { note: 'rewritten by another writer' } };
    s.m.set(c.change.name, (await R.seal(forgedBody)).text);            // replaced with a self-consistent record
    let v = await view(A, c.noteId);
    ok('9.1 a replaced earlier record is detected (its name or its child\'s fingerprint no longer matches), and the note withheld', v.status === 'withheld' && v.reasons.some(r => /no longer matches|does not match/.test(r)), v.reasons);
    s.m.set(c.change.name, c.change.text.replace('original', 'tampered'));
    v = await view(A, c.noteId);
    ok('9.1 a record whose own fingerprint fails is reported as a fault', v.status === 'withheld');
  }
  { const s = store(), A = engine(s);
    const c = await newNote(A, { note: 'secret' });
    const before = await view(A, c.noteId);
    const r = await A.removeDetail(before, { note: '[removed]' }, before.known.map(k => k.id));
    const remName = [...s.m.keys()].find(k => k.startsWith('rem-'));
    s.m.delete(remName);                                                  // the removal record erased behind the kit's back
    const v = await view(A, c.noteId);
    ok('3 an erased removal record that later changes refer to is detected; note withheld', v.status === 'withheld' && v.reasons.some(x => /removal/.test(x)), v.reasons);
  }

  // ---- pictures (req 6) ----
  { const s = store(), A = engine(s);
    const c = await newNote(A, { note: 'x' });
    const link = await A.prepareChange(c.noteId, { note: 'x', pictureId: 'p1', pictureChange: c.change.body.id }, await view(A, c.noteId)); await A.send(link);
    await A.claimPicture(c.noteId, link.body.id, 'p1');
    await A.claimPicture(c.noteId, 'waitingChange', 'p2');
    await A.claimPicture(c.noteId, 'gone', 'p3'); await A.abandon('gone');
    let st = await A.read(); let cl = A.classifyPictures(st, ['p1', 'p2', 'p3', 'p4'], { waitingChange: true });
    ok('6 in use, unfinished, abandoned and unclaimed are told apart by evidence', cl.p1 === 'in use' && cl.p2 === 'unfinished' && cl.p3 === 'abandoned' && cl.p4 === 'unclaimed', cl);
    st = await A.read(); cl = A.classifyPictures(st, ['p4'], {});
    ok('6 an unclaimed picture stays unclaimed however old (never deleted automatically)', cl.p4 === 'unclaimed');
    s.complete = false; st = await A.read(); cl = A.classifyPictures(st, ['p1', 'p4']);
    ok('6 with an incomplete view nothing is classed as removable', cl.p1 === 'undecided' && cl.p4 === 'undecided');
  }

  // ---- B16: automatic records don't depend on clock, order or device ----
  { const a = await R.seal({ kind: 'x', set: ['b', 'a'].sort(), at: 'fixed' }), b = await R.seal({ at: 'fixed', set: ['a', 'b'], kind: 'x' });
    ok('B16 the same record built in a different order is byte-for-byte identical', a.text === b.text && a.fp === b.fp); }

  console.log(fails + ' failure(s)'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
