import * as fs from 'fs/promises';
import * as path from 'path';
import {
  buildExecutionEnv,
  createTempWorkspace,
  formatExitDetail,
  normalizeLineEndings,
  runProcess,
  throwIfAborted,
  truncatePreview,
} from './native-process';
import { getPythonRunnerScript } from './native-python';
import { getLanguageLabel, normalizeLanguage, resolveExecutable } from './native-toolchain';
import {
  NATIVE_LIMITS,
  NativeExecutionError,
  type NativeLanguage,
  type NativeResult,
} from './native-types';

export type { NativeLanguage, NativeResult, NativeErrorKind, NativeErrorDetails } from './native-types';
export { NativeExecutionError, NATIVE_LIMITS, SUPPORTED_LANGUAGES } from './native-types';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface PythonMeta {
  lastExpr?: string;
  failedCell?: number;
  imageLimitNotice?: string;
  figureErrors?: string[];
}

function formatResultText(stdout: string, stderr: string, extras: string[] = []): string {
  const parts: string[] = [];
  const cleanOut = normalizeLineEndings(stdout).replace(/\n+$/, '');
  const cleanErr = normalizeLineEndings(stderr).replace(/\n+$/, '');

  if (cleanOut.length > 0) {
    parts.push(cleanOut);
  }
  for (const extra of extras) {
    const cleanExtra = normalizeLineEndings(extra).replace(/\n+$/, '');
    if (cleanExtra.length > 0) {
      parts.push(cleanExtra);
    }
  }
  if (cleanErr.length > 0) {
    parts.push(`[stderr]\n${cleanErr}`);
  }
  return parts.join('\n');
}

function formatFailureMessage(
  heading: string,
  exitCode: number | null,
  exitSignal: NodeJS.Signals | null,
  stdout: string,
  stderr: string,
): string {
  const detail = formatExitDetail(exitCode, exitSignal);
  const errPreview = truncatePreview(stderr);
  const outPreview = truncatePreview(stdout);
  const body = errPreview || outPreview;
  if (body) {
    return `${heading} (${detail}):\n${body}`;
  }
  return `${heading} (${detail}).`;
}

async function readPythonMeta(metaPath: string): Promise<PythonMeta> {
  try {
    const stat = await fs.lstat(metaPath);
    if (!stat.isFile() || stat.size > NATIVE_LIMITS.maxMetaBytes) {
      return {};
    }
    const raw = await fs.readFile(metaPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const record = parsed as Record<string, unknown>;
    const meta: PythonMeta = {};
    if (typeof record.lastExpr === 'string') {
      meta.lastExpr = record.lastExpr;
    }
    if (typeof record.failedCell === 'number' && Number.isInteger(record.failedCell) && record.failedCell > 0) {
      meta.failedCell = record.failedCell;
    }
    if (typeof record.imageLimitNotice === 'string') {
      meta.imageLimitNotice = record.imageLimitNotice;
    }
    if (Array.isArray(record.figureErrors)) {
      meta.figureErrors = record.figureErrors.filter((item): item is string => typeof item === 'string');
    }
    return meta;
  } catch {
    return {};
  }
}

function compareImageNames(a: string, b: string): number {
  const na = Number.parseInt(path.parse(a).name, 10);
  const nb = Number.parseInt(path.parse(b).name, 10);
  if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) {
    return na - nb;
  }
  return a.localeCompare(b);
}

async function readCapturedImages(imagesDir: string): Promise<{ images: string[]; notice: string | null }> {
  let entries: string[];
  try {
    entries = await fs.readdir(imagesDir);
  } catch {
    return { images: [], notice: null };
  }

  const pngFiles = entries.filter((name) => name.toLowerCase().endsWith('.png')).sort(compareImageNames);
  const images: string[] = [];
  let totalBytes = 0;
  let notice: string | null = null;

  for (const name of pngFiles) {
    if (images.length >= NATIVE_LIMITS.maxImages) {
      notice = `[Showing first ${NATIVE_LIMITS.maxImages} figures; figure limit reached.]`;
      break;
    }
    const fullPath = path.join(imagesDir, name);
    try {
      const stat = await fs.lstat(fullPath);
      if (!stat.isFile()) continue;
      if (stat.size > NATIVE_LIMITS.maxImageBytes) {
        notice ??= `[Skipped a figure exceeding the ${NATIVE_LIMITS.maxImageBytes / (1024 * 1024)} MiB image limit.]`;
        continue;
      }
      if (totalBytes + stat.size > NATIVE_LIMITS.maxTotalImageBytes) {
        notice ??= `[Stopped capturing figures after reaching the ${NATIVE_LIMITS.maxTotalImageBytes / (1024 * 1024)} MiB total image limit.]`;
        break;
      }
      const data = await fs.readFile(fullPath);
      if (data.length < PNG_MAGIC.length || !data.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
        continue;
      }
      totalBytes += data.length;
      images.push(`data:image/png;base64,${data.toString('base64')}`);
    } catch {
      continue;
    }
  }

  return { images, notice };
}

async function executePython(
  mode: 'script' | 'notebook',
  payload: string | string[],
  signal: AbortSignal,
  paths: Record<string, string>,
): Promise<NativeResult> {
  const executable = await resolveExecutable('python', paths, signal);
  const workspace = await createTempWorkspace();
  try {
    const runnerPath = path.join(workspace.runnerDir, 'runner.py');
    const payloadPath = path.join(workspace.runnerDir, mode === 'script' ? 'script.py' : 'cells.json');
    const metaPath = path.join(workspace.runnerDir, 'meta.json');

    await fs.writeFile(runnerPath, getPythonRunnerScript(), 'utf8');
    await fs.writeFile(
      payloadPath,
      mode === 'script' ? (payload as string) : JSON.stringify(payload),
      'utf8',
    );

    throwIfAborted(signal);

    const res = await runProcess({
      command: executable.command,
      args: [
        ...executable.prefixArgs,
        '-u',
        runnerPath,
        mode,
        payloadPath,
        workspace.workDir,
        workspace.imagesDir,
        metaPath,
      ],
      cwd: workspace.workDir,
      env: buildExecutionEnv({ prependPathDirs: executable.binDir ? [executable.binDir] : undefined }),
      signal,
      timeoutMs: NATIVE_LIMITS.executionTimeoutMs,
      maxStdoutBytes: NATIVE_LIMITS.maxStdoutBytes,
      maxStderrBytes: NATIVE_LIMITS.maxStderrBytes,
      label: mode === 'notebook' ? 'Python notebook' : 'Python',
    });

    const meta = await readPythonMeta(metaPath);
    if (res.exitCode !== 0 || res.exitSignal !== null) {
      const heading =
        mode === 'notebook' && meta.failedCell
          ? `Python notebook cell ${meta.failedCell} failed`
          : mode === 'notebook'
            ? 'Python notebook execution failed'
            : 'Python execution failed';
      throw new NativeExecutionError(
        'runtime',
        formatFailureMessage(heading, res.exitCode, res.exitSignal, res.stdout, res.stderr),
        {
          exitCode: res.exitCode,
          signal: res.exitSignal,
          stdout: res.stdout,
          stderr: res.stderr,
          failedCell: meta.failedCell,
        },
      );
    }

    const { images, notice: readNotice } = await readCapturedImages(workspace.imagesDir);
    const extras: string[] = [];
    if (mode === 'notebook' && typeof meta.lastExpr === 'string') {
      extras.push(meta.lastExpr);
    }
    const imageNotice = meta.imageLimitNotice ?? readNotice;
    if (imageNotice) {
      extras.push(imageNotice);
    }
    if (meta.figureErrors && meta.figureErrors.length > 0) {
      extras.push(meta.figureErrors.join('\n'));
    }

    return {
      text: formatResultText(res.stdout, res.stderr, extras),
      images,
    };
  } finally {
    await workspace.cleanup();
  }
}

async function executeJulia(
  source: string,
  signal: AbortSignal,
  paths: Record<string, string>,
): Promise<NativeResult> {
  const executable = await resolveExecutable('julia', paths, signal);
  const workspace = await createTempWorkspace();
  try {
    const scriptPath = path.join(workspace.runnerDir, 'script.jl');
    await fs.writeFile(scriptPath, source, 'utf8');
    throwIfAborted(signal);

    const res = await runProcess({
      command: executable.command,
      args: [...executable.prefixArgs, '--startup-file=no', '--history-file=no', '--color=no', scriptPath],
      cwd: workspace.workDir,
      env: buildExecutionEnv({ prependPathDirs: executable.binDir ? [executable.binDir] : undefined }),
      signal,
      timeoutMs: NATIVE_LIMITS.executionTimeoutMs,
      maxStdoutBytes: NATIVE_LIMITS.maxStdoutBytes,
      maxStderrBytes: NATIVE_LIMITS.maxStderrBytes,
      label: 'Julia',
    });

    if (res.exitCode !== 0 || res.exitSignal !== null) {
      throw new NativeExecutionError(
        'runtime',
        formatFailureMessage('Julia execution failed', res.exitCode, res.exitSignal, res.stdout, res.stderr),
        {
          exitCode: res.exitCode,
          signal: res.exitSignal,
          stdout: res.stdout,
          stderr: res.stderr,
        },
      );
    }

    return {
      text: formatResultText(res.stdout, res.stderr),
      images: [],
    };
  } finally {
    await workspace.cleanup();
  }
}

async function executeCompiled(
  language: 'cpp' | 'c',
  source: string,
  signal: AbortSignal,
  paths: Record<string, string>,
): Promise<NativeResult> {
  const isCpp = language === 'cpp';
  const label = getLanguageLabel(language);
  const executable = await resolveExecutable(language, paths, signal);
  const workspace = await createTempWorkspace();
  try {
    const ext = isCpp ? '.cpp' : '.c';
    const sourcePath = path.join(workspace.runnerDir, `snippet${ext}`);
    const binaryName = process.platform === 'win32' ? 'program.exe' : 'program';
    const binaryPath = path.join(workspace.runnerDir, binaryName);
    const objPath = path.join(workspace.runnerDir, 'snippet.obj');

    await fs.writeFile(sourcePath, source, 'utf8');
    throwIfAborted(signal);

    const compileArgs = executable.isMsvc
      ? [
          '/nologo',
          ...(isCpp ? ['/EHsc', '/std:c++17'] : ['/std:c11']),
          `/Fe:${binaryPath}`,
          `/Fo:${objPath}`,
          sourcePath,
        ]
      : [
          ...(isCpp ? ['-std=c++17'] : ['-std=c11']),
          sourcePath,
          '-o',
          binaryPath,
          ...(isCpp ? [] : ['-lm']),
        ];

    const compileEnv = buildExecutionEnv({
      prependPathDirs: executable.binDir ? [executable.binDir] : undefined,
    });

    const compileRes = await runProcess({
      command: executable.command,
      args: [...executable.prefixArgs, ...compileArgs],
      cwd: workspace.runnerDir,
      env: compileEnv,
      signal,
      timeoutMs: NATIVE_LIMITS.compileTimeoutMs,
      maxStdoutBytes: NATIVE_LIMITS.maxStdoutBytes,
      maxStderrBytes: NATIVE_LIMITS.maxStderrBytes,
      label: `${label} compiler`,
    });

    if (compileRes.exitCode !== 0 || compileRes.exitSignal !== null) {
      throw new NativeExecutionError(
        'compile',
        formatFailureMessage(
          `${label} compilation failed`,
          compileRes.exitCode,
          compileRes.exitSignal,
          compileRes.stdout,
          compileRes.stderr,
        ),
        {
          exitCode: compileRes.exitCode,
          signal: compileRes.exitSignal,
          stdout: compileRes.stdout,
          stderr: compileRes.stderr,
        },
      );
    }

    throwIfAborted(signal);

    const runRes = await runProcess({
      command: binaryPath,
      args: [],
      cwd: workspace.workDir,
      env: compileEnv,
      signal,
      timeoutMs: NATIVE_LIMITS.executionTimeoutMs,
      maxStdoutBytes: NATIVE_LIMITS.maxStdoutBytes,
      maxStderrBytes: NATIVE_LIMITS.maxStderrBytes,
      label,
    });

    if (runRes.exitCode !== 0 || runRes.exitSignal !== null) {
      throw new NativeExecutionError(
        'runtime',
        formatFailureMessage(`${label} execution failed`, runRes.exitCode, runRes.exitSignal, runRes.stdout, runRes.stderr),
        {
          exitCode: runRes.exitCode,
          signal: runRes.exitSignal,
          stdout: runRes.stdout,
          stderr: runRes.stderr,
        },
      );
    }

    return {
      text: formatResultText(runRes.stdout, runRes.stderr),
      images: [],
    };
  } finally {
    await workspace.cleanup();
  }
}

export async function runNative(
  language: string,
  source: string,
  signal: AbortSignal,
  paths: Record<string, string>,
): Promise<{ text: string; images: string[] }> {
  throwIfAborted(signal);
  const canonical = normalizeLanguage(language);

  if (canonical === 'python') {
    return await executePython('script', source, signal, paths);
  }
  if (canonical === 'julia') {
    return await executeJulia(source, signal, paths);
  }
  return await executeCompiled(canonical, source, signal, paths);
}

export async function runNotebook(
  sources: string[],
  signal: AbortSignal,
  paths: Record<string, string>,
): Promise<{ text: string; images: string[] }> {
  throwIfAborted(signal);
  if (!Array.isArray(sources) || sources.length === 0) {
    return { text: '', images: [] };
  }
  return await executePython('notebook', sources, signal, paths);
}
