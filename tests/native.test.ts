import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { NATIVE_LIMITS, NativeExecutionError, runNative, runNotebook } from '../src/native';

const PNG_PREFIX = 'data:image/png;base64,';
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function assertValidPngDataUrl(value: string): void {
  assert.ok(value.startsWith(PNG_PREFIX), 'Expected PNG data URL prefix');
  const buf = Buffer.from(value.slice(PNG_PREFIX.length), 'base64');
  assert.ok(buf.length > PNG_MAGIC.length, 'Expected non-empty PNG payload');
  assert.ok(buf.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC), 'Expected valid PNG magic bytes');
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function waitForFile(filePath: string, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const content = await fs.readFile(filePath, 'utf8');
      if (content.trim().length > 0) return content.trim();
    } catch {
      // Wait for file to be created.
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for file: ${filePath}`);
}

async function waitForExit(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return !isProcessAlive(pid);
}

async function exists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

const availabilityCache = new Map<string, boolean>();
let matplotlibAvailable: boolean | null = null;

async function probeAvailable(language: string): Promise<boolean> {
  const cached = availabilityCache.get(language);
  if (cached !== undefined) return cached;

  try {
    const controller = new AbortController();
    const probeSource =
      language === 'python'
        ? 'print("ok")'
        : language === 'julia'
          ? 'println("ok")'
          : language === 'cpp'
            ? '#include <cstdio>\nint main(){ std::puts("ok"); }'
            : '#include <stdio.h>\nint main(){ printf("ok"); return 0; }';
    const res = await runNative(language, probeSource, controller.signal, {});
    const available = res.text.trim() === 'ok';
    availabilityCache.set(language, available);
    return available;
  } catch (err) {
    if (err instanceof NativeExecutionError && err.kind === 'missing-runtime') {
      availabilityCache.set(language, false);
      return false;
    }
    throw err;
  }
}

async function hasMatplotlib(): Promise<boolean> {
  if (matplotlibAvailable !== null) return matplotlibAvailable;
  const res = await runNative(
    'python',
    'import importlib.util; print("yes" if importlib.util.find_spec("matplotlib") else "no")',
    new AbortController().signal,
    {},
  );
  matplotlibAvailable = res.text.trim() === 'yes';
  return matplotlibAvailable;
}

test('rejects unsupported languages and prototype keys', async () => {
  for (const lang of ['ruby', 'bash', '', 'toString', '__proto__']) {
    await assert.rejects(
      () => runNative(lang, 'echo hi', new AbortController().signal, {}),
      (err: unknown) => err instanceof NativeExecutionError && err.kind === 'unsupported',
    );
  }
});

test('rejects immediately when AbortSignal is already aborted', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () => runNative('python', 'print("never")', controller.signal, {}),
    (err: unknown) => err instanceof NativeExecutionError && err.kind === 'aborted',
  );
  await assert.rejects(
    () => runNotebook(['1 + 1'], controller.signal, {}),
    (err: unknown) => err instanceof NativeExecutionError && err.kind === 'aborted',
  );
});

test('rejects invalid explicit executable override without falling back', async () => {
  const fakePath = path.join(os.tmpdir(), 'definitely-missing-runtime-12345.exe');
  await assert.rejects(
    () => runNative('python', 'print("ok")', new AbortController().signal, { python: fakePath }),
    (err: unknown) => err instanceof NativeExecutionError && err.kind === 'invalid-path',
  );
  await assert.rejects(
    () => runNative('python', 'print("ok")', new AbortController().signal, { python: 'missing-py-bin-xyz-999' }),
    (err: unknown) => err instanceof NativeExecutionError && err.kind === 'missing-runtime',
  );
  if (process.platform === 'win32') {
    await assert.rejects(
      () => runNative('python', 'print("ok")', new AbortController().signal, { python: 'C:\\fake\\python.cmd' }),
      (err: unknown) => err instanceof NativeExecutionError && err.kind === 'invalid-path',
    );
  }
});

test('python stdout, stderr, UTF-8, override, and temp dir cleanup', async (t) => {
  if (!(await probeAvailable('python'))) {
    t.skip('Python not installed');
    return;
  }

  const exeRes = await runNative(
    'python',
    'import sys; print(sys.executable)',
    new AbortController().signal,
    {},
  );
  const detectedPython = exeRes.text.trim();
  assert.ok(detectedPython.length > 0);

  const res = await runNative(
    'python',
    [
      'import os, sys',
      'cwd = os.getcwd()',
      'with open("artifact.txt", "w", encoding="utf-8") as f:',
      '    f.write("temp")',
      'print("hello αβγ")',
      'print("root:" + os.path.dirname(cwd))',
      'print("warn message", file=sys.stderr)',
    ].join('\n'),
    new AbortController().signal,
    { python: detectedPython },
  );

  assert.equal(res.images.length, 0);
  assert.match(res.text, /hello αβγ/);
  assert.match(res.text, /\[stderr\]\nwarn message/);

  const match = res.text.match(/^root:(.+)$/m);
  assert.ok(match, 'Expected temp root path in stdout');
  assert.equal(await exists(match[1].trim()), false, 'Temp workspace directory should be deleted');
});

test('python runtime errors throw NativeExecutionError and clean up temp dir', async (t) => {
  if (!(await probeAvailable('python'))) {
    t.skip('Python not installed');
    return;
  }

  const markerDir = await fs.mkdtemp(path.join(os.tmpdir(), 'obsidian-native-test-'));
  const rootFile = path.join(markerDir, 'root.txt');
  try {
    await assert.rejects(
      () =>
        runNative(
          'python',
          [
            'import os',
            `open(${JSON.stringify(rootFile)}, "w", encoding="utf-8").write(os.path.dirname(os.getcwd()))`,
            'raise ValueError("boom-value")',
          ].join('\n'),
          new AbortController().signal,
          {},
        ),
      (err: unknown) =>
        err instanceof NativeExecutionError &&
        err.kind === 'runtime' &&
        err.exitCode !== 0 &&
        err.message.includes('ValueError: boom-value'),
    );

    const recordedRoot = (await fs.readFile(rootFile, 'utf8')).trim();
    assert.equal(await exists(recordedRoot), false, 'Temp workspace should be cleaned up on error');
  } finally {
    await fs.rm(markerDir, { recursive: true, force: true });
  }
});

test('python matplotlib captures multiple figures with and without plt.show()', async (t) => {
  if (!(await probeAvailable('python'))) {
    t.skip('Python not installed');
    return;
  }

  if (!(await hasMatplotlib())) {
    t.skip('matplotlib not installed');
    return;
  }

  const noShow = await runNative(
    'python',
    [
      'import matplotlib.pyplot as plt',
      'plt.figure()',
      'plt.plot([0, 1, 2], [0, 1, 4])',
      'fig, ax = plt.subplots()',
      'ax.bar(["a", "b"], [3, 5])',
    ].join('\n'),
    new AbortController().signal,
    {},
  );
  assert.equal(noShow.images.length, 2);
  for (const img of noShow.images) {
    assertValidPngDataUrl(img);
  }

  const withShow = await runNative(
    'python',
    [
      'import matplotlib.pyplot as plt',
      'plt.figure()',
      'plt.plot([1, 2], [3, 4])',
      'plt.show()',
      'plt.figure()',
      'plt.plot([1, 2], [4, 3])',
      'plt.show()',
      'plt.figure()',
      'plt.plot([1, 2], [1, 1])',
    ].join('\n'),
    new AbortController().signal,
    {},
  );
  assert.equal(withShow.images.length, 3);
  for (const img of withShow.images) {
    assertValidPngDataUrl(img);
  }
});

test('runNotebook executes cells sequentially in one fresh context and shows only last cell output', async (t) => {
  if (!(await probeAvailable('python'))) {
    t.skip('Python not installed');
    return;
  }

  const empty = await runNotebook([], new AbortController().signal, {});
  assert.deepEqual(empty, { text: '', images: [] });

  const res = await runNotebook(
    [
      'from __future__ import annotations\nprint("hidden-cell-1")\nbase = 10',
      'def add_base(x: int) -> int:\n    return x + base\nprint("hidden-cell-2")',
      'print("visible")\nadd_base(32)',
    ],
    new AbortController().signal,
    {},
  );
  assert.equal(res.text, 'visible\n42');
  assert.equal(res.images.length, 0);

  // Fresh context in a second invocation must not see variables from the first.
  await assert.rejects(
    () => runNotebook(['base'], new AbortController().signal, {}),
    (err: unknown) =>
      err instanceof NativeExecutionError &&
      err.kind === 'runtime' &&
      err.failedCell === 1 &&
      err.message.includes('NameError'),
  );

  // Trailing None expression should not render "None".
  const noneExpr = await runNotebook(['x = 1', 'y = x + 1\nNone'], new AbortController().signal, {});
  assert.equal(noneExpr.text, '');

  // Failure in an earlier cell reports cell index and stops before subsequent cells.
  await assert.rejects(
    () => runNotebook(['a = 1', 'raise RuntimeError("cell-two-boom")', 'print("should-not-run")'], new AbortController().signal, {}),
    (err: unknown) =>
      err instanceof NativeExecutionError &&
      err.kind === 'runtime' &&
      err.failedCell === 2 &&
      err.message.includes('cell-two-boom'),
  );

  // sys.exit(0) in an earlier cell stops cleanly.
  const earlyExit = await runNotebook(['import sys\nsys.exit(0)', 'print("skipped")'], new AbortController().signal, {});
  assert.equal(earlyExit.text, '');

  if (await hasMatplotlib()) {
    const plotCell = await runNotebook(
      [
        'import matplotlib.pyplot as plt\nxs = [1, 2, 3]\nplt.figure()\nplt.plot(xs, [9, 8, 7])',
        'plt.figure()\nplt.plot(xs, [1, 4, 9])\nlen(xs)',
      ],
      new AbortController().signal,
      {},
    );
    assert.equal(plotCell.images.length, 1);
    assertValidPngDataUrl(plotCell.images[0]);
    assert.equal(plotCell.text, '3');
  }
});

test('abort kills parent and grandchild process tree and cleans up temp workspace', async (t) => {
  if (!(await probeAvailable('python'))) {
    t.skip('Python not installed');
    return;
  }

  const markerDir = await fs.mkdtemp(path.join(os.tmpdir(), 'obsidian-native-tree-'));
  const pidFile = path.join(markerDir, 'pids.json');
  const rootFile = path.join(markerDir, 'root.txt');
  const controller = new AbortController();

  let parentPid: number | null = null;
  let childPid: number | null = null;

  try {
    const runPromise = runNative(
      'python',
      [
        'import json, os, subprocess, sys, time',
        `open(${JSON.stringify(rootFile)}, "w", encoding="utf-8").write(os.path.dirname(os.getcwd()))`,
        'child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])',
        `open(${JSON.stringify(pidFile)}, "w", encoding="utf-8").write(json.dumps({"parent": os.getpid(), "child": child.pid}))`,
        'time.sleep(60)',
      ].join('\n'),
      controller.signal,
      {},
    );

    const raw = await waitForFile(pidFile, 10_000);
    const parsed = JSON.parse(raw) as { parent: number; child: number };
    parentPid = parsed.parent;
    childPid = parsed.child;

    controller.abort();

    await assert.rejects(
      () => runPromise,
      (err: unknown) => err instanceof NativeExecutionError && err.kind === 'aborted',
    );

    assert.equal(await waitForExit(parentPid, 5_000), true, 'Parent process should be terminated');
    assert.equal(await waitForExit(childPid, 5_000), true, 'Grandchild process should be terminated');

    const recordedRoot = (await fs.readFile(rootFile, 'utf8')).trim();
    assert.equal(await exists(recordedRoot), false, 'Temp workspace should be deleted after abort');
  } finally {
    if (childPid && isProcessAlive(childPid)) {
      try {
        process.kill(childPid, 'SIGKILL');
      } catch {
        // Ignore.
      }
    }
    if (parentPid && isProcessAlive(parentPid)) {
      try {
        process.kill(parentPid, 'SIGKILL');
      } catch {
        // Ignore.
      }
    }
    await fs.rm(markerDir, { recursive: true, force: true });
  }
});

test('enforces stdout and stderr output limits', async (t) => {
  if (!(await probeAvailable('python'))) {
    t.skip('Python not installed');
    return;
  }

  const chunkCount = Math.ceil(NATIVE_LIMITS.maxStdoutBytes / 4096) + 64;
  await assert.rejects(
    () =>
      runNative(
        'python',
        `import sys\nfor _ in range(${chunkCount}):\n    sys.stdout.write("A" * 4096)\n    sys.stdout.flush()`,
        new AbortController().signal,
        {},
      ),
    (err: unknown) => err instanceof NativeExecutionError && err.kind === 'output-limit',
  );

  await assert.rejects(
    () =>
      runNative(
        'python',
        `import sys\nfor _ in range(${chunkCount}):\n    sys.stderr.write("E" * 4096)\n    sys.stderr.flush()`,
        new AbortController().signal,
        {},
      ),
    (err: unknown) => err instanceof NativeExecutionError && err.kind === 'output-limit',
  );
});

test('c compiles, links math, and throws compile/runtime errors', async (t) => {
  if (!(await probeAvailable('c'))) {
    t.skip('C compiler not installed');
    return;
  }

  const ok = await runNative(
    'c',
    '#include <math.h>\n#include <stdio.h>\nint main(void) { printf("%.0f", sqrt(81.0)); return 0; }',
    new AbortController().signal,
    {},
  );
  assert.equal(ok.text, '9');
  assert.equal(ok.images.length, 0);

  await assert.rejects(
    () => runNative('c', 'int main(void) { return missing_symbol; }', new AbortController().signal, {}),
    (err: unknown) => err instanceof NativeExecutionError && err.kind === 'compile' && err.message.includes('compilation failed'),
  );

  await assert.rejects(
    () => runNative('c', '#include <stdio.h>\nint main(void) { fprintf(stderr, "c-fail"); return 3; }', new AbortController().signal, {}),
    (err: unknown) =>
      err instanceof NativeExecutionError &&
      err.kind === 'runtime' &&
      err.exitCode === 3 &&
      err.message.includes('c-fail'),
  );
});

test('cpp compiles C++17 and throws compile/runtime errors', async (t) => {
  if (!(await probeAvailable('cpp'))) {
    t.skip('C++ compiler not installed');
    return;
  }

  const ok = await runNative(
    'cpp',
    [
      '#include <iostream>',
      '#include <tuple>',
      '#include <vector>',
      'int main() {',
      '  std::vector<int> v{1, 2, 3};',
      '  auto [a, b] = std::pair{v.size(), v.back()};',
      '  std::cout << a << ":" << b;',
      '  std::cerr << "cpp-note";',
      '  return 0;',
      '}',
    ].join('\n'),
    new AbortController().signal,
    {},
  );
  assert.equal(ok.text, '3:3\n[stderr]\ncpp-note');
  assert.equal(ok.images.length, 0);

  await assert.rejects(
    () => runNative('cpp', 'int main() { unknown_type x; }', new AbortController().signal, {}),
    (err: unknown) => err instanceof NativeExecutionError && err.kind === 'compile' && err.message.includes('compilation failed'),
  );

  await assert.rejects(
    () => runNative('cpp', '#include <iostream>\nint main() { std::cerr << "cpp-boom"; return 7; }', new AbortController().signal, {}),
    (err: unknown) =>
      err instanceof NativeExecutionError &&
      err.kind === 'runtime' &&
      err.exitCode === 7 &&
      err.message.includes('cpp-boom'),
  );
});

test('julia runs when installed or reports missing-runtime', async (t) => {
  if (!(await probeAvailable('julia'))) {
    await assert.rejects(
      () => runNative('julia', 'println("hi")', new AbortController().signal, {}),
      (err: unknown) => err instanceof NativeExecutionError && err.kind === 'missing-runtime',
    );
    t.skip('Julia not installed');
    return;
  }

  const ok = await runNative('julia', 'println("hello julia")', new AbortController().signal, {});
  assert.equal(ok.text, 'hello julia');
  assert.equal(ok.images.length, 0);

  await assert.rejects(
    () => runNative('julia', 'error("jl-boom")', new AbortController().signal, {}),
    (err: unknown) => err instanceof NativeExecutionError && err.kind === 'runtime' && err.message.includes('jl-boom'),
  );
});
