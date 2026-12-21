// plugin/stage-s4/test/project.test.js
//
// Acceptance test for the S4 project generator.
//
//   node --test plugin/stage-s4/test/project.test.js
//
// Needs the EasyEDA Pro CLI (`lceda-pro`, or `easyeda-pro`, or $LCEDA_CLI).
// When it is absent the round-trip test skips instead of failing — the pure
// formatting assertions still run everywhere.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  buildProject,
  findCli,
  runCli,
  validateProjectFiles,
} from '../lib/project.js';
import {
  SCH_NO_FLIP,
  SCH_Y_FLIP,
  flipPayload,
  flipY,
  lines,
  rec,
  schPage,
  schRec,
} from '../lib/format.js';

// The acceptance path is /tmp/s4-work; S4_OUT_DIR overrides it (os.tmpdir()
// honours $TMPDIR, which some harnesses point somewhere else).
const OUT_DIR = process.env.S4_OUT_DIR || '/tmp/s4-work';
const PROJECT_NAME = 'Min';

/** A two-part board: one resistor plus an AMS1117-3.3 LDO. */
function spec() {
  return {
    name: PROJECT_NAME,
    schematic: { title: 'Schematic1' },
    sheet: { title: 'P1' },
    parts: [
      {
        desig: 'R1',
        name: 'R0603-10K',
        value: '10k',
        symbol: {
          title: 'SYM_R0603',
          pins: [
            { name: 'A', number: '1', x: -150, y: 0, orientation: 'left', len: 50 },
            { name: 'B', number: '2', x: 150, y: 0, orientation: 'right', len: 50 },
          ],
        },
        footprint: {
          title: 'FP_R0603',
          pads: [
            { number: '1', x: -30, y: 0, w: 32, h: 34 },
            { number: '2', x: 30, y: 0, w: 32, h: 34 },
          ],
        },
        attributes: { 'Supplier Part': 'C25804', Manufacturer: 'UNI-ROYAL' },
      },
      {
        desig: 'U1',
        name: 'AMS1117-3.3',
        value: 'AMS1117-3.3',
        symbol: {
          title: 'SYM_AMS1117',
          pins: [
            { name: 'GND', number: '1', x: 0, y: -200, orientation: 'bottom', len: 100 },
            { name: 'VOUT', number: '2', x: 200, y: 0, orientation: 'right', len: 100 },
            { name: 'VIN', number: '3', x: -200, y: 0, orientation: 'left', len: 100 },
          ],
        },
        footprint: {
          title: 'FP_SOT223',
          pads: [
            { number: '1', x: 0, y: 0, w: 60, h: 30 },
            { number: '2', x: 0, y: 100, w: 60, h: 30 },
            { number: '3', x: 0, y: -100, w: 60, h: 30 },
          ],
        },
        attributes: { 'Supplier Part': 'C6186', Manufacturer: 'AMS' },
      },
    ],
    wires: [
      { from: { desig: 'U1', pin: '3' }, to: { desig: 'R1', pin: '1' } },
      { from: { desig: 'R1', pin: '2' }, to: { desig: 'U1', pin: '2' } },
      {
        from: { desig: 'U1', pin: '1' },
        to: { desig: 'U1', pin: '1' },
        // an explicit L-shaped stub: the two pins coincide, so let the spec
        // supply the routing instead of letting it degenerate to zero length.
        points: [{ x: 200, y: 500 }, { x: 200, y: 700 }, { x: 400, y: 700 }],
        net: 'gnd',
      },
    ],
    nets: [
      { name: 'vin', members: [{ desig: 'U1', pin: '3' }, { desig: 'R1', pin: '1' }] },
      { name: 'vout', members: [{ desig: 'R1', pin: '2' }, { desig: 'U1', pin: '2' }] },
      { name: 'gnd', members: [{ desig: 'U1', pin: '1' }] },
    ],
    pcb: {
      title: 'PCB1',
      board: { width: 2000, height: 2000 },
      placements: [
        { desig: 'R1', x: 800, y: 900, rotation: 0 },
        { desig: 'U1', x: 1200, y: 1000, rotation: 90 },
      ],
    },
  };
}

// ---------------------------------------------------------------------------
// Pure formatting (no CLI needed)
// ---------------------------------------------------------------------------

test('rec renders the shell||payload| record shape', () => {
  assert.equal(
    rec('META', 'META', { title: 'P1' }, 3),
    '{"type":"META","ticket":3,"id":"META"}||{"title":"P1"}|',
  );
  // DOCHEAD has no id
  assert.equal(rec('DOCHEAD', undefined, { docType: 'PCB' }, 1), '{"type":"DOCHEAD","ticket":1}||{"docType":"PCB"}|');
  // empty payload keeps the bare separator the editor writes
  assert.equal(rec('ATTR', 'e1', undefined, 2), '{"type":"ATTR","ticket":2,"id":"e1"}|||');
});

test('lines joins with LF and ends in exactly one LF', () => {
  assert.equal(lines(['a', 'b']), 'a\nb\n');
  assert.equal(lines('a', ['b', 'c']), 'a\nb\nc\n');
  assert.equal(lines([]), '');
});

test('flipY negates numbers and passes null through', () => {
  assert.equal(flipY(300), -300);
  assert.equal(flipY(-40), 40);
  assert.equal(flipY(0), -0);
  assert.equal(flipY(null), null);
});

test('the Y-flip table matches the documented atom list', () => {
  // ATTR/TEXT/PIN/COMPONENT flip y; CANVAS flips originY; WIRE and PART never flip.
  assert.deepEqual(SCH_Y_FLIP.ATTR, ['y']);
  assert.deepEqual(SCH_Y_FLIP.PIN, ['y']);
  assert.deepEqual(SCH_Y_FLIP.COMPONENT, ['y']);
  assert.deepEqual(SCH_Y_FLIP.CANVAS, ['originY']);
  assert.ok(SCH_NO_FLIP.includes('WIRE'));
  assert.ok(SCH_NO_FLIP.includes('PART'));
  assert.ok(SCH_NO_FLIP.includes('META'));
  assert.equal('WIRE' in SCH_Y_FLIP, false);
  assert.equal('PART' in SCH_Y_FLIP, false);
});

test('schRec flips y and stamps yAxisDirection:"up" for schematic atoms', () => {
  const comp = JSON.parse(schRec('COMPONENT', 'c1', { x: 300, y: 300, rotation: 0, isMirror: false }, 1)
    .split('||')[1].replace(/\|$/, ''));
  assert.equal(comp.y, -300);
  assert.equal(comp.x, 300, 'x must not flip');
  assert.equal(comp.rotation, 0, 'rotation must not flip');
  assert.equal(comp.yAxisDirection, 'up');
});

test('schRec leaves WIRE / PART / META untouched and unstamped', () => {
  for (const type of ['WIRE', 'PART', 'META']) {
    const payload = { y: 5, title: 'x' };
    const out = JSON.parse(schRec(type, 'e1', payload, 1).split('||')[1].replace(/\|$/, ''));
    assert.equal(out.y, 5, `${type} must not flip y`);
    assert.equal(out.yAxisDirection, undefined, `${type} must not be stamped`);
  }
});

test('flipPayload handles POLY.points and RECT dots, leaves magnitudes alone', () => {
  const poly = flipPayload('POLY', { points: [{ x: 1, y: 2 }, { x: 3, y: -4 }], width: 7 });
  assert.deepEqual(poly.points, [{ x: 1, y: -2 }, { x: 3, y: 4 }]);
  assert.equal(poly.width, 7, 'magnitude fields must not flip');

  const rect = flipPayload('RECT', { dotY1: 10, dotY2: -10, radiusY: 5, text: { y: 3, rotation: 0 } });
  assert.equal(rect.dotY1, -10);
  assert.equal(rect.dotY2, 10);
  assert.equal(rect.radiusY, 5);
  assert.equal(rect.text.y, -3);
});

test('schPage emits CANVAS right after META and one NET attr per wire', () => {
  const page = schPage({
    sheetTitle: 'P1',
    sheetUuid: 'sheet00000000001',
    schematicUuid: 'schem00000000001',
    components: [{
      desig: 'R1',
      placeId: 'place00000000001',
      partId: 'part000000000001',
      x: 300,
      y: 300,
      rotation: 0,
      symbolUuid: 'sym0000000000001',
      footprintUuid: 'fp00000000000001',
      deviceUuid: 'dev0000000000001',
      name: 'R',
      value: '10k',
    }],
    wires: [{
      id: 'wire00000000001',
      net: 'vin',
      points: [{ x: 0, y: 0 }, { x: 100, y: 0 }],
      segments: [[{ x: 0, y: 0 }, { x: 100, y: 0 }]],
    }],
  });
  const types = page.map((line) => JSON.parse(line.split('||')[0]).type);
  assert.deepEqual(types.slice(0, 3), ['DOCHEAD', 'META', 'CANVAS']);
  assert.ok(types.includes('COMPONENT'));
  assert.ok(types.includes('WIRE'));
  assert.ok(types.includes('LINE'));
  const netAttr = page
    .map((line) => JSON.parse(line.split('||')[1].replace(/\|$/, '')))
    .find((payload) => payload && payload.key === 'NET');
  assert.equal(netAttr.value, 'vin');
});

// ---------------------------------------------------------------------------
// Round trip through the real editor CLI
// ---------------------------------------------------------------------------

const CLI = findCli();

function toPosix(p) {
  return p.split(path.sep).join('/');
}

test('buildProject writes a complete folder project that validates clean', { skip: !CLI && 'EasyEDA Pro CLI not installed' }, () => {
  fs.rmSync(path.join(OUT_DIR, PROJECT_NAME), { recursive: true, force: true });

  const result = buildProject({ spec: spec(), outDir: OUT_DIR });
  const projectDir = path.join(OUT_DIR, PROJECT_NAME);

  assert.equal(result.projectDir, projectDir);
  assert.equal(result.projectFile, path.join(projectDir, `${PROJECT_NAME}.eprj3`));

  // every expected file exists and is non-empty
  const expected = [
    `${PROJECT_NAME}.eprj3`,
    'sch/Schematic1/P1.esch2',
    'sch/Schematic1/Schematic1.ecfg',
    'pcb/PCB1.epcb2',
  ];
  for (const rel of expected) {
    const file = path.join(projectDir, rel);
    assert.ok(fs.existsSync(file), `missing ${rel}`);
    assert.ok(fs.statSync(file).size > 0, `${rel} is empty`);
    assert.ok(result.files.some((f) => toPosix(f).endsWith(toPosix(rel))), `${rel} not reported in files[]`);
  }

  // the index parses and points at the generated documents
  const index = JSON.parse(fs.readFileSync(result.projectFile, 'utf8'));
  assert.equal(index.name, PROJECT_NAME);
  assert.equal(index.format, 'folder');
  assert.equal(index.pcb_count, 1);
  assert.equal(Object.keys(index.profile.sheets).length, 1);
  assert.equal(Object.keys(index.profile.schematics).length, 1);

  // the SCH_PAGE segment must come last, after the library documents
  const schLines = fs.readFileSync(path.join(projectDir, 'sch/Schematic1/P1.esch2'), 'utf8').split('\n').filter(Boolean);
  assert.ok(schLines.length > 0);
  const lastDocHead = schLines
    .filter((line) => line.startsWith('{"type":"DOCHEAD"'))
    .pop();
  assert.match(lastDocHead, /"docType":"SCH_PAGE"/, 'SCH_PAGE must be the final document segment');

  // validation ran, and it is clean of errors
  assert.equal(result.validation.skipped, false, 'validation must actually run');
  assert.equal(result.validation.totals.error, 0, `errors: ${JSON.stringify(result.validation.files.map((f) => [f.relPath, f.summary]))}`);
  for (const file of result.validation.files) {
    assert.equal(file.ok, true, `${file.relPath} reported errors`);
    assert.equal(file.summary.error, 0);
  }
});

test('validateProjectFiles re-validates an existing project folder', { skip: !CLI && 'EasyEDA Pro CLI not installed' }, () => {
  const projectFile = path.join(OUT_DIR, PROJECT_NAME, `${PROJECT_NAME}.eprj3`);
  assert.ok(fs.existsSync(projectFile), 'run the build test first');
  const report = validateProjectFiles(projectFile);
  assert.equal(report.ok, true);
  assert.equal(report.totals.error, 0);
  assert.ok(report.files.length >= 3);
  assert.ok(report.files.every((f) => f.summary.error === 0));
});

test('the editor opens the generated project headless and closes the session', { skip: !CLI && 'EasyEDA Pro CLI not installed' }, async (t) => {
  const projectFile = path.join(OUT_DIR, PROJECT_NAME, `${PROJECT_NAME}.eprj3`);
  assert.ok(fs.existsSync(projectFile), 'run the build test first');

  const opened = runCli(CLI, ['open', '--path', projectFile, '--headless'], { timeout: 240_000 });
  const payload = (() => {
    for (const line of `${opened.stdout}\n${opened.stderr}`.split(/\r?\n/).reverse()) {
      if (line.trim().startsWith('{')) {
        try { return JSON.parse(line.trim()); } catch { /* keep looking */ }
      }
    }
    try { return JSON.parse(opened.stdout.trim()); } catch { return null; }
  })();

  const sessionId = payload?.sessionId ?? payload?.value?.sessionId ?? payload?.session?.id;
  assert.ok(
    sessionId,
    `open --headless returned no sessionId (status ${opened.status})\nstdout: ${opened.stdout.slice(0, 1200)}\nstderr: ${opened.stderr.slice(0, 1200)}`,
  );

  const listSessions = () => {
    const listed = runCli(CLI, ['session', 'list'], { timeout: 60_000 });
    const raw = `${listed.stdout}\n${listed.stderr}`;
    const json = raw.split(/\r?\n/).reverse()
      .find((line) => line.trim().startsWith('{"ok"'));
    const parsed = json ? JSON.parse(json.trim()) : null;
    const sessions = parsed?.value ?? [];
    return { raw, sessions, find: () => sessions.find((s) => s.sessionId === String(sessionId)) };
  };

  try {
    const listed = listSessions();
    assert.ok(listed.raw.includes(String(sessionId)), `session list does not mention ${sessionId}`);
    const entry = listed.find();
    assert.equal(entry?.status, 'alive', 'a freshly opened headless session must be alive');
    assert.equal(entry?.headless, true);
    assert.equal(entry?.origin, 'cli');
  } finally {
    // Never leave a headless session behind: close ends it, abort drops it from
    // the list entirely (`session close` alone leaves a `status:"closed"` row).
    runCli(CLI, ['session', 'close', '--session', String(sessionId)], { timeout: 120_000 });
  }

  const afterClose = listSessions();
  const closedEntry = afterClose.find();
  assert.ok(
    closedEntry === undefined || closedEntry.status === 'closed' || closedEntry.status === 'aborted',
    `session ${sessionId} still running after close: ${closedEntry?.status}`,
  );

  if (closedEntry) {
    runCli(CLI, ['session', 'abort', '--session', String(sessionId)], { timeout: 60_000 });
    const afterAbort = listSessions();
    assert.equal(afterAbort.find(), undefined, `session ${sessionId} still listed after abort`);
  }
});
