export type NativeLanguage = 'python' | 'julia' | 'cpp' | 'c';

export interface NativeResult {
  text: string;
  images: string[];
}

export type NativeErrorKind =
  | 'unsupported'
  | 'missing-runtime'
  | 'invalid-path'
  | 'compile'
  | 'runtime'
  | 'timeout'
  | 'aborted'
  | 'output-limit';

export interface NativeErrorDetails {
  exitCode?: number | null;
  signal?: NodeJS.Signals | null;
  stdout?: string;
  stderr?: string;
  failedCell?: number;
}

export class NativeExecutionError extends Error {
  readonly kind: NativeErrorKind;
  readonly exitCode: number | null | undefined;
  readonly signal: NodeJS.Signals | null | undefined;
  readonly stdout: string | undefined;
  readonly stderr: string | undefined;
  readonly failedCell: number | undefined;

  constructor(kind: NativeErrorKind, message: string, details: NativeErrorDetails = {}) {
    super(message);
    this.name = 'NativeExecutionError';
    this.kind = kind;
    this.exitCode = details.exitCode;
    this.signal = details.signal;
    this.stdout = details.stdout;
    this.stderr = details.stderr;
    this.failedCell = details.failedCell;
  }
}

export const SUPPORTED_LANGUAGES: readonly NativeLanguage[] = ['python', 'julia', 'cpp', 'c'];

export const NATIVE_LIMITS = {
  executionTimeoutMs: 60_000,
  compileTimeoutMs: 120_000,
  probeTimeoutMs: 10_000,
  killTimeoutMs: 5_000,
  pipeDrainGraceMs: 2_000,
  maxStdoutBytes: 1024 * 1024,
  maxStderrBytes: 1024 * 1024,
  maxErrorPreviewChars: 8_000,
  maxMetaBytes: 8 * 1024 * 1024,
  maxImages: 20,
  maxImageBytes: 10 * 1024 * 1024,
  maxTotalImageBytes: 25 * 1024 * 1024,
} as const;
