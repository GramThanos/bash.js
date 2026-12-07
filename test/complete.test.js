'use strict';
// sh.complete(line, pos): what a line editor's Tab inserts.
const test = require('node:test');
const assert = require('node:assert/strict');
const BashJS = require('../bash.js');

function session(extra) {
  const fs = BashJS.memfs({
    '/w': { type: 'dir', entries: [] },
    '/w/my file.txt': 'x', '/w/my dir': [], '/w/notes.md': 'n', '/w/.hidden': 'h', '/w/$cost': '1',
    '/w/sub': [], '/w/sub/a.js': '', '/w/sub/ab.js': ''
  });
  return BashJS.create(Object.assign({
    read: fs.read, write: fs.write, delete: fs.delete, move: fs.move, cwd: '/w',
    env: { HOME: '/w', SUBDIR: '/w/sub', SUBTITLE: 'x' }
  }, extra || {}));
}
const complete = async (sh, line, pos) => {
  const r = await sh.complete(line, pos);
  return [r.start, r.text, r.matches.map((m) => m.name)];
};

test('command names, functions and keywords where a command goes', async () => {
  const sh = session();
  await sh.exec('greet() { :; }');
  assert.deepEqual(await complete(sh, 'ec'), [0, 'echo ', ['echo']]);
  assert.deepEqual(await complete(sh, 'gre'), [0, 'gre', ['greet', 'grep']]);
  assert.deepEqual((await sh.complete('gree')).matches[0].type, 'function');
  assert.deepEqual(await complete(sh, 'ls | gr'), [5, 'gre', ['greet', 'grep']]);
  assert.deepEqual(await complete(sh, 'X=1 ec'), [4, 'echo ', ['echo']]);
  assert.deepEqual(await complete(sh, 'if tru'), [3, 'true ', ['true']]);
  assert.deepEqual(await complete(sh, 'echo $(ech'), [7, 'echo ', ['echo']]);
  // Directories here too, for dir/cmd.
  assert.deepEqual(await complete(sh, 'su'), [0, 'sub/', ['sub/']]);
});

test('registered commands are offered', async () => {
  BashJS.registerCommand('zzcustom', async () => 0);
  try { assert.deepEqual(await complete(session(), 'zzc'), [0, 'zzcustom ', ['zzcustom']]); }
  finally { BashJS.unregisterCommand('zzcustom'); }
});

test('paths: directories get a slash, files a space', async () => {
  const sh = session();
  assert.deepEqual(await complete(sh, 'cat no'), [4, 'notes.md ', ['notes.md']]);
  assert.deepEqual(await complete(sh, 'cat sub/a'), [4, 'sub/a', ['a.js', 'ab.js']]);
  assert.deepEqual(await complete(sh, 'cat sub/ab'), [4, 'sub/ab.js ', ['ab.js']]);
  assert.deepEqual(await complete(sh, 'cat /w/su'), [4, '/w/sub/', ['sub/']]);
  assert.deepEqual(await complete(sh, 'cat ../w/no'), [4, '../w/notes.md ', ['notes.md']]);
  assert.deepEqual(await complete(sh, 'ls ~/no'), [3, '~/notes.md ', ['notes.md']]);
  assert.deepEqual(await complete(sh, 'cat $SUBDIR/ab'), [4, '$SUBDIR/ab.js ', ['ab.js']]);
  assert.deepEqual(await complete(sh, 'cat > no'), [6, 'notes.md ', ['notes.md']]);
  assert.deepEqual(await complete(sh, 'cat 2>no'), [6, 'notes.md ', ['notes.md']]);
  assert.deepEqual(await complete(sh, 'X=sub/ab'), [0, 'X=sub/ab.js ', ['ab.js']]);
  assert.deepEqual(await complete(sh, 'grep --file=no'), [5, '--file=notes.md ', ['notes.md']]);
  assert.deepEqual(await complete(sh, 'ls nothing'), [3, 'nothing', []]);
});

test('hidden files only for a leading dot; cd offers directories only', async () => {
  const sh = session();
  assert.deepEqual((await complete(sh, 'ls '))[2], ['$cost', 'my dir/', 'my file.txt', 'notes.md', 'sub/']);
  assert.deepEqual(await complete(sh, 'ls .h'), [3, '.hidden ', ['.hidden']]);
  assert.deepEqual(await complete(sh, 'cd '), [3, '', ['my dir/', 'sub/']]);
  assert.deepEqual(await complete(sh, 'cd m'), [3, 'my\\ dir/', ['my dir/']]);
});

test('names are escaped for the quoting in force', async () => {
  const sh = session();
  assert.deepEqual(await complete(sh, 'cat my'), [4, 'my\\ ', ['my dir/', 'my file.txt']]);
  assert.deepEqual(await complete(sh, 'cat my\\ f'), [4, 'my\\ file.txt ', ['my file.txt']]);
  assert.deepEqual(await complete(sh, 'cat "my f'), [4, '"my file.txt" ', ['my file.txt']]);
  assert.deepEqual(await complete(sh, "cat 'my f"), [4, "'my file.txt' ", ['my file.txt']]);
  // A directory keeps its quote open, for what follows.
  assert.deepEqual(await complete(sh, "cat 'my d"), [4, "'my dir/", ['my dir/']]);
  assert.deepEqual(await complete(sh, 'cat sub/"a'), [4, 'sub/"a', ['a.js', 'ab.js']]);
  assert.deepEqual(await complete(sh, 'cat \\$c'), [4, '\\$cost ', ['$cost']]);
  assert.deepEqual(await complete(sh, "cat '$c"), [4, "'$cost' ", ['$cost']]);
  assert.deepEqual(await complete(sh, 'cat "\\$c'), [4, '"\\$cost" ', ['$cost']]);
});

test('variables', async () => {
  const sh = session();
  await sh.exec('SUBX=1; arr=(1 2)');
  assert.deepEqual(await complete(sh, 'echo $HO'), [5, '$HOME/', ['$HOME']]);
  assert.deepEqual(await complete(sh, 'echo $SUB'), [5, '$SUB', ['$SUBDIR', '$SUBTITLE', '$SUBX']]);
  assert.deepEqual(await complete(sh, 'echo $SUBT'), [5, '$SUBTITLE ', ['$SUBTITLE']]);
  assert.deepEqual(await complete(sh, 'echo ${SUBD'), [5, '${SUBDIR}', ['${SUBDIR}']]);
  assert.deepEqual(await complete(sh, 'echo "$SUBT'), [5, '"$SUBTITLE', ['$SUBTITLE']]);
  assert.deepEqual(await complete(sh, 'echo $ar'), [5, '$arr ', ['$arr']]);
  // No variables inside single quotes.
  assert.deepEqual((await complete(sh, "echo '$SUBT"))[2], []);
});

test('the cursor may be mid-line; comments complete nothing', async () => {
  const sh = session();
  assert.deepEqual(await complete(sh, 'cat no | wc', 6), [4, 'notes.md ', ['notes.md']]);
  assert.deepEqual(await complete(sh, 'echo # no'), [9, '', []]);
  assert.deepEqual(await complete(sh, 'echo # x\ncat no'), [13, 'notes.md ', ['notes.md']]);
});

test('completion neither runs anything nor counts as a file access', async () => {
  let reads = 0;
  const fs = BashJS.memfs({ '/a.txt': 'x' });
  const sh = BashJS.create({ read: (p) => { reads++; return fs.read(p); }, write: fs.write, delete: fs.delete, move: fs.move });
  await sh.exec('cat /a.txt');
  assert.deepEqual(await complete(sh, 'cat $(rm /a.txt) /a'), [17, '/a.txt ', ['a.txt']]);
  assert.ok(fs.read('/a.txt'));
  const before = reads;
  const r = await sh.exec('echo hi');
  assert.deepEqual([r.read, r.wrote, reads], [false, false, before]);
  // A host error lists nothing rather than throwing.
  const broken = BashJS.create({ read: () => { throw new Error('boom'); }, write() {}, delete() {}, move() {} });
  assert.deepEqual(await complete(broken, 'cat x'), [4, 'x', []]);
});
