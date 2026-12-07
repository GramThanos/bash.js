'use strict';
// sh.getState() and BashJS.create({ state }): a shell kept across sessions.
const test = require('node:test');
const assert = require('node:assert/strict');
const BashJS = require('../bash.js');

function setup() {
  const fs = BashJS.memfs({ '/w': [], '/w/d': [] });
  const make = (extra) => BashJS.create(Object.assign({ read: fs.read, write: fs.write, delete: fs.delete, move: fs.move, cwd: '/w' }, extra || {}));
  return { fs, make };
}
// Through JSON, as a host stores it.
const saved = (sh) => JSON.parse(JSON.stringify(sh.getState()));

test('a restored session keeps directory, variables, arrays, options and traps', async () => {
  const { make } = setup();
  const sh = make();
  await sh.exec('cd d; export E=2; L="a b"; readonly R=1; declare -i I=5; arr=(1 "2 3"); arr[7]=x; declare -A m=([k]=v)');
  await sh.exec('set -o pipefail; shopt -s nullglob; set -- p1 "p 2"; trap "echo int" INT');
  const state = saved(sh);
  assert.equal(state.format, 1);
  const r = make({ state, cwd: '/' });
  assert.deepEqual(r.getState(), state);
  const out = await r.exec('pwd; echo "$E|$L|$R|$I|${arr[1]}|${arr[7]}|${!arr[@]}|${m[k]}|$#|$2"; set -o | grep pipefail; shopt nullglob; declare -p E; I=I+1; echo $I');
  assert.equal(out.stdout, '/w/d\n2|a b|1|5|2 3|x|0 1 7|v|2|p 2\npipefail       \ton\nnullglob       \ton\ndeclare -x E="2"\n6\n');
  assert.match((await r.exec('R=3')).stderr, /R: readonly variable/);
});

test('functions are kept as source text and defined again', async () => {
  const { make } = setup();
  const sh = make();
  await sh.exec('f() { echo "a $(echo in) `echo bt` $((1+$(echo 2))) $1"; cat <(echo p); }\nfunction g {\n  local x=1\n  echo "g $x"\n}');
  const state = saved(sh);
  assert.equal(state.functions.f, 'f () { echo "a $(echo in) `echo bt` $((1+$(echo 2))) $1"; cat <(echo p); }');
  assert.equal(state.functions.g, 'g () {\n  local x=1\n  echo "g $x"\n}');
  const r = make({ state });
  // Before any exec() the functions are pending, yet still listed and completed.
  assert.deepEqual(Object.keys(r.getState().functions), ['f', 'g']);
  assert.deepEqual((await r.complete('g')).matches.map((m) => m.name).includes('g'), true);
  assert.equal((await r.exec('f x; g')).stdout, 'a in bt 3 x\np\ng 1\n');
  assert.deepEqual(saved(r).functions, state.functions);
});

test('declare -f and type print a function', async () => {
  const { make } = setup();
  const sh = make();
  await sh.exec('f() { echo hi; }');
  assert.equal((await sh.exec('declare -f f')).stdout, 'f () { echo hi; }\n');
  assert.equal((await sh.exec('declare -F')).stdout, 'declare -f f\n');
  assert.equal((await sh.exec('type f')).stdout, 'f is a function\nf () { echo hi; }\n');
  // In a substitution too, which shares the session's markers.
  assert.equal((await sh.exec('g() { echo $(date +%s) >/dev/null; }; echo "$(declare -f g)"')).stdout, 'g () { echo $(date +%s) >/dev/null; }\n');
});

test('restoring runs nothing: a function source must be one definition of its name', async () => {
  const { fs, make } = setup();
  const state = saved(make());
  state.functions = {
    f: 'f () { :; }; echo x > /w/pwned',
    h: 'echo x > /w/pwned2',
    k: 'z () { :; }',
    j: 'j () { :; } &',
    'a b': 'a b () { :; }',
    ok: 'ok () { echo fine; }'
  };
  state.traps = { EXIT: 'echo x > /w/pwned3', INT: 'echo int' };
  const r = make({ state });
  assert.equal((await r.exec('ok; type f h z j 2>/dev/null; echo $?')).stdout, 'fine\n1\n');
  assert.equal(fs.read('/w/pwned'), null);
  assert.equal(fs.read('/w/pwned2'), null);
  assert.equal(fs.read('/w/pwned3'), null);
  assert.deepEqual(Object.keys(saved(r).functions), ['ok']);
  assert.deepEqual(saved(r).traps, { INT: 'echo int' });
});

test('a state is checked: unknown format, bad names and types are refused or dropped', async () => {
  const { make } = setup();
  assert.throws(() => make({ state: { format: 99 } }), /unsupported state \(format 99\)/);
  assert.throws(() => make({ state: 'x' }), /unsupported state/);
  const state = saved(make());
  Object.assign(state, {
    cwd: 'relative', variables: { ok: '1', 'bad name': '2', num: 3, __proto__: 'x' },
    arrays: { a: { entries: [['0', 'x'], ['-1', 'y'], ['k', 'z'], [1, 'w']] }, 'b-c': { entries: [] } },
    options: { pipefail: true, xtrace: 'yes', madeUp: true }, positional: ['a', 2, 'b'], readonly: ['ok', 'x y']
  });
  const r = make({ state });
  const s = r.getState();
  assert.equal(s.cwd, '/w');
  assert.equal(s.variables.ok, '1');
  assert.equal('num' in s.variables || 'bad name' in s.variables, false);
  assert.deepEqual(s.arrays, { a: { assoc: false, entries: [['0', 'x'], ['1', 'w']] } });
  assert.equal(s.options.pipefail, true);
  assert.equal(s.options.xtrace, false);
  assert.equal('madeUp' in s.options, false);
  assert.deepEqual(s.positional, ['a', 'b']);
  assert.deepEqual(s.readonly, ['ok']);
});

test('the host env applies first; the saved variables win', async () => {
  const { make } = setup();
  const sh = make({ env: { HOME: '/w', KEEP: 'host' } });
  await sh.exec('HOME=/w/d');
  const r = make({ state: saved(sh), env: { HOME: '/w', NEW: 'n' } });
  assert.equal((await r.exec('echo $HOME $KEEP $NEW')).stdout, '/w/d host n\n');
});
