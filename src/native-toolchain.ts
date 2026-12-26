import * as fs from 'fs/promises';
import { constants as fsConstants } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { buildExecutionEnv, runProcess, throwIfAborted } from './native-process';
import { NATIVE_LIMITS, NativeExecutionError, SUPPORTED_LANGUAGES, type NativeLanguage } from './native-types';

export interface ResolvedExecutable {
  command: string;
  prefixArgs: string[];
  isOverride: boolean;
  isMsvc: boolean;
  binDir: string | null;
}

const LANGUAGE_LABELS: Record<NativeLanguage, string> = {
  python: 'Python',
  julia: 'Julia',
  cpp: 'C++',
  c: 'C',
};

export function getLanguageLabel(language: NativeLanguage): string {
  return LANGUAGE_LABELS[language];
}

export function normalizeLanguage(language: string): NativeLanguage {
  if (typeof language !== 'string') {
    throw new NativeExecutionError(
      'unsupported',
      `Unsupported language. Expected one of: ${SUPPORTED_LANGUAGES.join(', ')}.`,
    );
  }
  const normalized = language.trim().toLowerCase();
  if (normalized === 'python' || normalized === 'julia' || normalized === 'cpp' || normalized === 'c') {
    return normalized;
  }
  throw new NativeExecutionError(
    'unsupported',
    `Unsupported language "${language}". Expected one of: ${SUPPORTED_LANGUAGES.join(', ')}.`,
  );
}

function getOwnOverride(paths: Record<string, string> | undefined, language: NativeLanguage): string | null {
  if (!paths || typeof paths !== 'object') return null;
  if (!Object.prototype.hasOwnProperty.call(paths, language)) return null;
  const raw = paths[language];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.includes('\0')) {
    throw new NativeExecutionError('invalid-path', `Invalid ${getLanguageLabel(language)} executable override path.`);
  }
  return trimmed;
}

function hasPathSeparator(value: string): boolean {
  return value.includes('/') || value.includes('\\') || /^[a-zA-Z]:/.test(value);
}

function isMsvcCompiler(command: string): boolean {
  const base = path.basename(command).toLowerCase();
  return base === 'cl' || base === 'cl.exe';
}

function isWindowsAppsPath(filePath: string): boolean {
  return filePath.toLowerCase().includes('\\microsoft\\windowsapps\\');
}

function getPathDirs(): string[] {
  const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
  const raw = process.env[pathKey] ?? '';
  return raw
    .split(path.delimiter)
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter((entry) => entry.length > 0);
}

async function isRunnableFile(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) return false;
    if (process.platform === 'win32') {
      await fs.access(filePath, fsConstants.F_OK);
      return true;
    }
    await fs.access(filePath, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function findInPath(
  names: string[],
  options: { excludeWindowsApps?: boolean; onlyWindowsApps?: boolean } = {},
): Promise<string | null> {
  const dirs = getPathDirs();
  for (const name of names) {
    for (const dir of dirs) {
      const candidate = path.join(dir, name);
      if (process.platform === 'win32') {
        const isStoreAlias = isWindowsAppsPath(candidate);
        if (options.excludeWindowsApps && isStoreAlias) continue;
        if (options.onlyWindowsApps && !isStoreAlias) continue;
      }
      if (await isRunnableFile(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

async function findFirstExistingFile(candidates: string[]): Promise<string | null> {
  for (const candidate of candidates) {
    if (await isRunnableFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

function parseVersionSegments(name: string): number[] {
  const match = name.match(/(\d+(?:\.\d+)*)/);
  if (!match) return [0];
  return match[1].split('.').map((part) => Number.parseInt(part, 10) || 0);
}

function compareVersionsDesc(a: string, b: string): number {
  const va = parseVersionSegments(a);
  const vb = parseVersionSegments(b);
  const len = Math.max(va.length, vb.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (vb[i] ?? 0) - (va[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return b.localeCompare(a);
}

async function findWindowsPythonLocalInstalls(): Promise<string[]> {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) return [];
  const pythonBase = path.join(localAppData, 'Programs', 'Python');
  try {
    const entries = await fs.readdir(pythonBase, { withFileTypes: true });
    const dirs = entries
      .filter((entry) => entry.isDirectory() && /^Python3\d+$/i.test(entry.name))
      .map((entry) => entry.name)
      .sort(compareVersionsDesc);
    return dirs.map((dir) => path.join(pythonBase, dir, 'python.exe'));
  } catch {
    return [];
  }
}

async function findWindowsJuliaLocalInstalls(): Promise<string[]> {
  const results: string[] = [];
  const userProfile = process.env.USERPROFILE || os.homedir();
  if (userProfile) {
    results.push(path.join(userProfile, '.juliaup', 'bin', 'julia.exe'));
  }
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    const programsDir = path.join(localAppData, 'Programs');
    try {
      const entries = await fs.readdir(programsDir, { withFileTypes: true });
      const juliaDirs = entries
        .filter((entry) => entry.isDirectory() && /^Julia-/i.test(entry.name))
        .map((entry) => entry.name)
        .sort(compareVersionsDesc);
      for (const dir of juliaDirs) {
        results.push(path.join(programsDir, dir, 'bin', 'julia.exe'));
      }
    } catch {
      // Ignore missing Programs directory.
    }
  }
  return results;
}

async function probePython(command: string, prefixArgs: string[], signal: AbortSignal): Promise<boolean> {
  try {
    const res = await runProcess({
      command,
      args: [...prefixArgs, '-c', 'import sys; sys.stdout.write("ok")'],
      cwd: os.tmpdir(),
      env: buildExecutionEnv(),
      signal,
      timeoutMs: NATIVE_LIMITS.probeTimeoutMs,
      maxStdoutBytes: 8 * 1024,
      maxStderrBytes: 8 * 1024,
      label: 'Python probe',
    });
    return res.exitCode === 0 && res.stdout.trim() === 'ok';
  } catch (err) {
    if (err instanceof NativeExecutionError && err.kind === 'aborted') {
      throw err;
    }
    return false;
  }
}

async function probeJulia(command: string, signal: AbortSignal): Promise<boolean> {
  try {
    const res = await runProcess({
      command,
      args: ['--version'],
      cwd: os.tmpdir(),
      env: buildExecutionEnv(),
      signal,
      timeoutMs: NATIVE_LIMITS.probeTimeoutMs,
      maxStdoutBytes: 8 * 1024,
      maxStderrBytes: 8 * 1024,
      label: 'Julia probe',
    });
    return res.exitCode === 0 && res.stdout.toLowerCase().includes('julia');
  } catch (err) {
    if (err instanceof NativeExecutionError && err.kind === 'aborted') {
      throw err;
    }
    return false;
  }
}

async function resolveOverride(language: NativeLanguage, override: string): Promise<ResolvedExecutable> {
  const label = getLanguageLabel(language);
  const isWin = process.platform === 'win32';

  // Reject .cmd/.bat wrappers because shell:false cannot spawn them directly on Node 20+/24+.
  if (isWin && /\.(cmd|bat)$/i.test(override)) {
    throw new NativeExecutionError(
      'invalid-path',
      `Batch wrappers (.cmd/.bat) are not supported without a shell for ${label}: "${override}". Provide the .exe path instead.`,
    );
  }

  if (hasPathSeparator(override)) {
    const runnable = await isRunnableFile(override);
    if (!runnable) {
      throw new NativeExecutionError(
        'invalid-path',
        `Configured ${label} executable does not exist or is not runnable: "${override}".`,
      );
    }
    const resolved = path.resolve(override);
    return {
      command: resolved,
      prefixArgs: [],
      isOverride: true,
      isMsvc: (language === 'cpp' || language === 'c') && isMsvcCompiler(resolved),
      binDir: path.dirname(resolved),
    };
  }

  const names = isWin && !/\.[a-z0-9]+$/i.test(override) ? [`${override}.exe`, override] : [override];
  const found = await findInPath(names);
  if (!found) {
    throw new NativeExecutionError(
      'missing-runtime',
      `Configured ${label} executable was not found on PATH: "${override}".`,
    );
  }

  return {
    command: found,
    prefixArgs: [],
    isOverride: true,
    isMsvc: (language === 'cpp' || language === 'c') && isMsvcCompiler(found),
    binDir: path.dirname(found),
  };
}

const discoveredCache = new Map<string, ResolvedExecutable>();

function getEnvPathKey(): string {
  return Object.keys(process.env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
}

function getCacheKey(language: NativeLanguage): string {
  const pathVal = process.env[getEnvPathKey()] ?? '';
  return `${process.platform}:${language}:${pathVal}`;
}

function makeFound(command: string, prefixArgs: string[] = []): ResolvedExecutable {
  return {
    command,
    prefixArgs,
    isOverride: false,
    isMsvc: false,
    binDir: path.isAbsolute(command) ? path.dirname(command) : null,
  };
}

async function cacheAndReturn(language: NativeLanguage, resolved: ResolvedExecutable): Promise<ResolvedExecutable> {
  discoveredCache.set(getCacheKey(language), resolved);
  return resolved;
}

export async function resolveExecutable(
  language: NativeLanguage,
  paths: Record<string, string> | undefined,
  signal: AbortSignal,
): Promise<ResolvedExecutable> {
  throwIfAborted(signal);

  const override = getOwnOverride(paths, language);
  if (override !== null) {
    return await resolveOverride(language, override);
  }

  const cacheKey = getCacheKey(language);
  const cached = discoveredCache.get(cacheKey);
  if (cached && (await isRunnableFile(cached.command))) {
    return cached;
  }
  discoveredCache.delete(cacheKey);

  const isWin = process.platform === 'win32';

  if (language === 'python') {
    if (isWin) {
      // 1. Prefer real python.exe / python3.exe on PATH (e.g. active venv, conda, user install), skipping WindowsApps stubs.
      const nonStore = await findInPath(['python.exe', 'python3.exe'], { excludeWindowsApps: true });
      if (nonStore) {
        return await cacheAndReturn(language, makeFound(nonStore));
      }

      // 2. Prefer the Windows Python launcher (py -3).
      const pyLauncher =
        (await findInPath(['py.exe'])) ??
        (await findFirstExistingFile([path.join(process.env.SystemRoot ?? 'C:\\Windows', 'py.exe')]));
      if (pyLauncher && (await probePython(pyLauncher, ['-3'], signal))) {
        return await cacheAndReturn(language, makeFound(pyLauncher, ['-3']));
      }

      // 3. Check standard per-user Python.org installs.
      const localPy = await findFirstExistingFile(await findWindowsPythonLocalInstalls());
      if (localPy) {
        return await cacheAndReturn(language, makeFound(localPy));
      }

      // 4. Last resort: WindowsApps alias (may be Python Install Manager or Store stub), verified by probe.
      const storeCandidate = await findInPath(['python.exe', 'python3.exe'], { onlyWindowsApps: true });
      if (storeCandidate && (await probePython(storeCandidate, [], signal))) {
        return await cacheAndReturn(language, makeFound(storeCandidate));
      }
    } else {
      const found =
        (await findInPath(['python3', 'python'])) ??
        (await findFirstExistingFile(['/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3']));
      if (found) {
        return await cacheAndReturn(language, makeFound(found));
      }
    }
    throw new NativeExecutionError(
      'missing-runtime',
      'Python executable not found. Install Python 3 or configure the python executable path.',
    );
  }

  if (language === 'julia') {
    if (isWin) {
      const nonStore = await findInPath(['julia.exe'], { excludeWindowsApps: true });
      if (nonStore) {
        return await cacheAndReturn(language, makeFound(nonStore));
      }
      const localJulia = await findFirstExistingFile(await findWindowsJuliaLocalInstalls());
      if (localJulia) {
        return await cacheAndReturn(language, makeFound(localJulia));
      }
      const storeJulia = await findInPath(['julia.exe'], { onlyWindowsApps: true });
      if (storeJulia && (await probeJulia(storeJulia, signal))) {
        return await cacheAndReturn(language, makeFound(storeJulia));
      }
    } else {
      const home = os.homedir();
      const found =
        (await findInPath(['julia'])) ??
        (await findFirstExistingFile([
          ...(home ? [path.join(home, '.juliaup', 'bin', 'julia')] : []),
          '/opt/homebrew/bin/julia',
          '/usr/local/bin/julia',
          '/usr/bin/julia',
        ]));
      if (found) {
        return await cacheAndReturn(language, makeFound(found));
      }
    }
    throw new NativeExecutionError(
      'missing-runtime',
      'Julia executable not found. Install Julia or configure the julia executable path.',
    );
  }

  if (language === 'cpp') {
    if (isWin) {
      const onPath = await findInPath(['g++.exe', 'clang++.exe']);
      if (onPath) {
        return await cacheAndReturn(language, makeFound(onPath));
      }
      const fallback = await findFirstExistingFile([
        'C:\\msys64\\mingw64\\bin\\g++.exe',
        'C:\\msys64\\ucrt64\\bin\\g++.exe',
        'C:\\msys64\\clang64\\bin\\clang++.exe',
        'C:\\Program Files\\LLVM\\bin\\clang++.exe',
      ]);
      if (fallback) {
        return await cacheAndReturn(language, makeFound(fallback));
      }
    } else {
      const found =
        (await findInPath(['g++', 'clang++', 'c++'])) ??
        (await findFirstExistingFile(['/opt/homebrew/bin/g++', '/usr/local/bin/g++', '/usr/bin/g++', '/usr/bin/clang++']));
      if (found) {
        return await cacheAndReturn(language, makeFound(found));
      }
    }
    throw new NativeExecutionError(
      'missing-runtime',
      'C++ compiler not found. Install MinGW-w64 (g++) or LLVM (clang++), or configure the cpp executable path.',
    );
  }

  // language === 'c'
  if (isWin) {
    const onPath = await findInPath(['gcc.exe', 'clang.exe']);
    if (onPath) {
      return await cacheAndReturn(language, makeFound(onPath));
    }
    const fallback = await findFirstExistingFile([
      'C:\\msys64\\mingw64\\bin\\gcc.exe',
      'C:\\msys64\\ucrt64\\bin\\gcc.exe',
      'C:\\msys64\\clang64\\bin\\clang.exe',
      'C:\\Program Files\\LLVM\\bin\\clang.exe',
    ]);
    if (fallback) {
      return await cacheAndReturn(language, makeFound(fallback));
    }
  } else {
    const found =
      (await findInPath(['gcc', 'clang', 'cc'])) ??
      (await findFirstExistingFile(['/opt/homebrew/bin/gcc', '/usr/local/bin/gcc', '/usr/bin/gcc', '/usr/bin/clang']));
    if (found) {
      return await cacheAndReturn(language, makeFound(found));
    }
  }
  throw new NativeExecutionError(
    'missing-runtime',
    'C compiler not found. Install MinGW-w64 (gcc) or LLVM (clang), or configure the c executable path.',
  );
}
