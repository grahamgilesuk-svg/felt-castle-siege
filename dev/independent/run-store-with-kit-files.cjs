// Runs ChatGPT's safe-saving-store.cjs UNCHANGED against kit 0.4 or later.
// From kit 0.4 the Claude and browser connectors need two kit files loaded beside them
// (revlog.js and store-revlog.js), as they are in every built app. ChatGPT's harness loads the
// connector file alone into a sandbox, so this runner loads those two files into the same sandbox
// first. Nothing in the test file is altered. Run from the repository root:
//   node dev/independent/run-store-with-kit-files.cjs
'use strict';
const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');
const deps = ['revlog.js', 'store-revlog.js'].map(f => path.join('dev/feedback-kit', f)).filter(f => fs.existsSync(f));
const real = vm.runInNewContext;
vm.runInNewContext = function (code, ctx, opts) {
  if (ctx && ctx.window && deps.length) {
    if (!ctx.window.crypto) ctx.window.crypto = globalThis.crypto;
    ctx.crypto = ctx.crypto || globalThis.crypto; ctx.TextEncoder = ctx.TextEncoder || TextEncoder;
    vm.createContext(ctx);
    for (const d of deps) vm.runInContext(fs.readFileSync(d, 'utf8'), ctx, { filename: d });
    return vm.runInContext(code, ctx, opts);
  }
  return real.call(vm, code, ctx, opts);
};
require(path.resolve('dev/independent/safe-saving-store.cjs'));
