import { spawn, type ChildProcessByStdio } from 'child_process';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import type { Readable } from 'stream';
import { NATIVE_LIMITS, NativeExecutionError } from './native-types';

export interface ProcessRunOptions {
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  signal: AbortSignal;
  timeoutMs: number;
  maxStdoutBytes: number;
  maxStderrBytes: number;
  label: string;
}

export interface ProcessRunResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  exitSignal: NodeJS.Signals | null;
}

export interface TempWorkspace {
  rootDir: string;
  workDir: string;
  runnerDir: string;
  imagesDir: string;
  cleanup: () => Promise<void>;
}

export function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new NativeExecutionError('aborted', 'Execution cancelled.');
  }
}

export async function createTempWorkspace(): Promise<TempWorkspace> {
  const baseTmp = os.tmpdir();
  const rootDir = await fs.mkdtemp(path.join(baseTmp, 'obsidian-inline-render-'));
  const workDir = path.join(rootDir, 'work');
  const runnerDir = path.join(rootDir, 'runner');
  const imagesDir = path.join(runnerDir, 'images');

  try {
    await fs.mkdir(workDir, { mode: 0o700 });
    await fs.mkdir(runnerDir, { mode: 0o700 });
    await fs.mkdir(imagesDir, { mode: 0o700 });
  } catch (err) {
    await removeTempDir(rootDir);
    throw err;
  }

  let cleaned = false;
  return {
    rootDir,
    workDir,
    runnerDir,
    imagesDir,
    cleanup: async () => {
      if (cleaned) return;
      cleaned = true;
      await removeTempDir(rootDir);
    },
  };
}

export async function removeTempDir(dirPath: string): Promise<void> {
  if (!dirPath || !path.isAbsolute(dirPath)) return;
  try {
    await fs.rm(dirPath, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  } catch {
    // Cleanup failures should not mask execution errors or crash callers.
  }
}

export function buildExecutionEnv(options: { prependPathDirs?: string[]; extra?: Record<string, string> } = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };

  if (options.prependPathDirs && options.prependPathDirs.length > 0) {
    const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
    const current = env[pathKey] ?? '';
    const additions = options.prependPathDirs.filter((dir) => dir.length > 0);
    if (additions.length > 0) {
      env[pathKey] = current ? `${additions.join(path.delimiter)}${path.delimiter}${current}` : additions.join(path.delimiter);
    }
  }

  const defaults: Record<string, string> = {
    PYTHONUNBUFFERED: '1',
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
    MPLBACKEND: 'Agg',
    NO_COLOR: '1',
    GCC_COLORS: '',
    TERM: 'dumb',
  };

  for (const [key, value] of Object.entries(defaults)) {
    env[key] = value;
  }

  if (options.extra) {
    for (const [key, value] of Object.entries(options.extra)) {
      env[key] = value;
    }
  }

  return env;
}

export function formatExitDetail(exitCode: number | null, exitSignal: NodeJS.Signals | null): string {
  if (exitSignal) {
    return `terminated by signal ${exitSignal}`;
  }
  if (typeof exitCode === 'number') {
    if (process.platform === 'win32' && (exitCode < 0 || exitCode > 255)) {
      const hex = (exitCode >>> 0).toString(16).toUpperCase().padStart(8, '0');
      return `exit code ${exitCode} (0x${hex})`;
    }
    return `exit code ${exitCode}`;
  }
  return 'unknown exit status';
}

export function truncatePreview(text: string, maxChars: number = NATIVE_LIMITS.maxErrorPreviewChars): string {
  const normalized = normalizeLineEndings(text).trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars)}\n... [truncated ${normalized.length - maxChars} chars]`;
}

export function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function getTaskkillPath(): string {
  const systemRoot = process.env.SystemRoot ?? process.env.WINDIR;
  if (systemRoot) {
    return path.join(systemRoot, 'System32', 'taskkill.exe');
  }
  return 'taskkill';
}

export async function killProcessTree(child: ChildProcessByStdio<null, Readable, Readable>): Promise<void> {
  const pid = child.pid;
  if (typeof pid !== 'number' || pid <= 0) {
    try {
      child.kill();
    } catch {
      // Ignore already exited processes.
    }
    return;
  }

  if (process.platform === 'win32') {
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };

      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // Ignore.
        }
        done();
      }, NATIVE_LIMITS.killTimeoutMs);
      timer.unref?.();

      let killer: ReturnType<typeof spawn> | null = null;
      try {
        killer = spawn(getTaskkillPath(), ['/PID', String(pid), '/T', '/F'], {
          shell: false,
          windowsHide: true,
          stdio: 'ignore',
        });
      } catch {
        try {
          child.kill();
        } catch {
          // Ignore.
        }
        done();
        return;
      }

      killer.once('error', () => {
        try {
          child.kill();
        } catch {
          // Ignore.
        }
        done();
      });
      killer.once('close', () => {
        if (child.exitCode === null && child.signalCode === null) {
          try {
            child.kill();
          } catch {
            // Ignore.
          }
        }
        done();
      });
    });
    return;
  }

  // POSIX: child was spawned detached so its PID is also its process group ID.
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      child.kill('SIGTERM');
    } catch {
      // Process already exited.
    }
  }

  const exitedGracefully = await waitForChildExit(child, 500);
  if (!exitedGracefully) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore.
      }
    }
    await waitForChildExit(child, 1_500);
  }
}

function waitForChildExit(child: ChildProcessByStdio<null, Readable, Readable>, timeoutMs: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(true);
  }
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      child.removeListener('exit', onExit);
      resolve(child.exitCode !== null || child.signalCode !== null);
    }, timeoutMs);
    timer.unref?.();

    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    child.once('exit', onExit);
  });
}

function decodeChunks(chunks: Buffer[]): string {
  if (chunks.length === 0) return '';
  return Buffer.concat(chunks).toString('utf8');
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 && bytes % (1024 * 1024) === 0) {
    return `${bytes / (1024 * 1024)} MiB`;
  }
  if (bytes >= 1024 && bytes % 1024 === 0) {
    return `${bytes / 1024} KiB`;
  }
  return `${bytes} bytes`;
}

export async function runProcess(options: ProcessRunOptions): Promise<ProcessRunResult> {
  throwIfAborted(options.signal);

  const isWin = process.platform === 'win32';
  let child: ChildProcessByStdio<null, Readable, Readable>;

  try {
    child = spawn(options.command, options.args, {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      windowsHide: true,
      detached: !isWin,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new NativeExecutionError('runtime', `Failed to start ${options.label}: ${message}`);
  }

  return await new Promise<ProcessRunResult>((resolve, reject) => {
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;

    let stopReason: { kind: 'aborted' | 'timeout' | 'output-limit'; message: string } | null = null;
    let killPromise: Promise<void> | null = null;
    let settled = false;
    let drainTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanupListeners = () => {
      clearTimeout(timeoutTimer);
      if (drainTimer) clearTimeout(drainTimer);
      options.signal.removeEventListener('abort', onAbort);
    };

    const finalize = (result?: ProcessRunResult, error?: Error) => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      if (error) {
        reject(error);
      } else {
        resolve(result!);
      }
    };

    const buildStoppedError = (reason: { kind: 'aborted' | 'timeout' | 'output-limit'; message: string }): NativeExecutionError => {
      const stdout = decodeChunks(stdoutChunks);
      const stderr = decodeChunks(stderrChunks);
      const details = {
        stdout: stdout || undefined,
        stderr: stderr || undefined,
      };
      let message = reason.message;
      if (reason.kind === 'output-limit') {
        const preview = truncatePreview(stderr || stdout, 1_500);
        if (preview) {
          message = `${message}\n${preview}`;
        }
      }
      return new NativeExecutionError(reason.kind, message, details);
    };

    const triggerStop = (kind: 'aborted' | 'timeout' | 'output-limit', message: string) => {
      if (stopReason) return;
      stopReason = { kind, message };
      cleanupListeners();

      killPromise = killProcessTree(child).finally(() => {
        try {
          child.stdout.destroy();
        } catch {
          // Ignore.
        }
        try {
          child.stderr.destroy();
        } catch {
          // Ignore.
        }
        if (settled) return;
        if (drainTimer) clearTimeout(drainTimer);
        drainTimer = setTimeout(() => {
          finalize(undefined, buildStoppedError(stopReason!));
        }, NATIVE_LIMITS.pipeDrainGraceMs);
        drainTimer.unref?.();
      });

      drainTimer = setTimeout(() => {
        finalize(undefined, buildStoppedError(stopReason!));
      }, NATIVE_LIMITS.killTimeoutMs + NATIVE_LIMITS.pipeDrainGraceMs);
      drainTimer.unref?.();
    };

    const onAbort = () => {
      triggerStop('aborted', `${options.label} cancelled.`);
    };

    const timeoutTimer = setTimeout(() => {
      const seconds = Math.round(options.timeoutMs / 100) / 10;
      triggerStop('timeout', `${options.label} timed out after ${seconds}s.`);
    }, options.timeoutMs);
    timeoutTimer.unref?.();

    options.signal.addEventListener('abort', onAbort, { once: true });

    const appendChunk = (stream: 'stdout' | 'stderr', raw: Buffer | string) => {
      if (stopReason) return;
      const chunk = typeof raw === 'string' ? Buffer.from(raw, 'utf8') : raw;
      const limit = stream === 'stdout' ? options.maxStdoutBytes : options.maxStderrBytes;
      const current = stream === 'stdout' ? stdoutBytes : stderrBytes;
      const chunks = stream === 'stdout' ? stdoutChunks : stderrChunks;

      if (current + chunk.length > limit) {
        const remaining = limit - current;
        if (remaining > 0) {
          chunks.push(chunk.subarray(0, remaining));
          if (stream === 'stdout') {
            stdoutBytes = limit;
          } else {
            stderrBytes = limit;
          }
        }
        triggerStop(
          'output-limit',
          `${options.label} stopped: ${stream} exceeded the ${formatBytes(limit)} output limit.`,
        );
        return;
      }

      chunks.push(chunk);
      if (stream === 'stdout') {
        stdoutBytes += chunk.length;
      } else {
        stderrBytes += chunk.length;
      }
    };

    child.stdout.on('data', (chunk: Buffer | string) => appendChunk('stdout', chunk));
    child.stderr.on('data', (chunk: Buffer | string) => appendChunk('stderr', chunk));

    child.once('error', (err: NodeJS.ErrnoException) => {
      if (stopReason) {
        const waiting = killPromise ?? Promise.resolve();
        void waiting.finally(() => finalize(undefined, buildStoppedError(stopReason!)));
        return;
      }
      if (err.code === 'ENOENT') {
        finalize(
          undefined,
          new NativeExecutionError('missing-runtime', `Executable not found for ${options.label}: "${options.command}".`),
        );
        return;
      }
      if (err.code === 'EACCES' || err.code === 'EPERM') {
        finalize(
          undefined,
          new NativeExecutionError('invalid-path', `Executable is not runnable for ${options.label}: "${options.command}" (${err.code}).`),
        );
        return;
      }
      finalize(undefined, new NativeExecutionError('runtime', `Failed to run ${options.label}: ${err.message}`));
    });

    child.once('close', (exitCode, exitSignal) => {
      if (stopReason) {
        const waiting = killPromise ?? Promise.resolve();
        void waiting.finally(() => finalize(undefined, buildStoppedError(stopReason!)));
        return;
      }
      finalize({
        stdout: decodeChunks(stdoutChunks),
        stderr: decodeChunks(stderrChunks),
        exitCode,
        exitSignal,
      });
    });

    // If signal flipped while attaching listeners, stop immediately.
    if (options.signal.aborted) {
      onAbort();
    }
  });
}
