import fs from "node:fs";
import path from "node:path";
import { fork, type ChildProcess } from "node:child_process";
import {
  IDLE_TERMINATE_MS,
  MAX_QUEUE_LENGTH,
  TIKZ_TIMEOUT_MS,
  TYPST_TIMEOUT_MS,
  WORKER_FILENAME,
  createAbortError,
  normalizeLanguage,
  validateSource,
  type TypesetLanguage,
  type TypesetWorkerRequest,
  type TypesetWorkerResponse,
} from "./typeset-shared";

interface PendingJob {
  packages:Record<string,string>;
  id: number;
  language: TypesetLanguage;
  source: string;
  assetDir: string;
  signal: AbortSignal;
  timeoutMs: number;
  abortListener: () => void;
  resolve: (svgs: string[]) => void;
  reject: (err: Error) => void;
}

interface WorkerSlot {
  language: TypesetLanguage;
  worker: ChildProcess | null;
  workerAssetDir: string | null;
  activeJob: PendingJob | null;
  activeTimer: ReturnType<typeof setTimeout> | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  queue: PendingJob[];
}


const slots: Record<TypesetLanguage, WorkerSlot> = {
  typst: {
    language: "typst",
    worker: null,
    workerAssetDir: null,
    activeJob: null,
    activeTimer: null,
    idleTimer: null,
    queue: [],
  },
  tikz: {
    language: "tikz",
    worker: null,
    workerAssetDir: null,
    activeJob: null,
    activeTimer: null,
    idleTimer: null,
    queue: [],
  },
};

let nextJobId = 1;

function clearTimers(slot: WorkerSlot): void {
  if (slot.activeTimer !== null) {
    clearTimeout(slot.activeTimer);
    slot.activeTimer = null;
  }
  if (slot.idleTimer !== null) {
    clearTimeout(slot.idleTimer);
    slot.idleTimer = null;
  }
}

function detachAbort(job: PendingJob): void {
  job.signal.removeEventListener("abort", job.abortListener);
}

function terminateSlotWorker(slot: WorkerSlot): void {
  clearTimers(slot);
  const w = slot.worker;
  slot.worker = null;
  slot.workerAssetDir = null;
  if (w) {
    w.removeAllListeners();
    w.kill("SIGKILL");
  }
}

function scheduleIdleTerminate(slot: WorkerSlot): void {
  if (slot.idleTimer !== null) {
    clearTimeout(slot.idleTimer);
  }
  if (!slot.worker || slot.activeJob || slot.queue.length > 0) {
    return;
  }
  slot.worker.unref();
  slot.worker.channel?.unref();
  slot.idleTimer = setTimeout(() => {
    slot.idleTimer = null;
    if (!slot.activeJob && slot.queue.length === 0) {
      terminateSlotWorker(slot);
    }
  }, IDLE_TERMINATE_MS);
  if (typeof slot.idleTimer.unref === "function") {
    slot.idleTimer.unref();
  }
}

function rejectActiveAndTerminate(slot: WorkerSlot, err: Error): void {
  const active = slot.activeJob;
  slot.activeJob = null;
  if (slot.activeTimer !== null) {
    clearTimeout(slot.activeTimer);
    slot.activeTimer = null;
  }
  terminateSlotWorker(slot);
  if (active) {
    detachAbort(active);
    active.reject(err);
  }
  pumpSlot(slot);
}

function ensureWorker(slot: WorkerSlot, assetDir: string): ChildProcess {
  if (slot.worker && slot.workerAssetDir === assetDir) {
    return slot.worker;
  }
  if (slot.worker) {
    terminateSlotWorker(slot);
  }
  const workerPath = path.join(assetDir, WORKER_FILENAME);
  if (!fs.existsSync(workerPath)) {
    throw new Error(
      `Missing typeset worker bundle "${workerPath}". Run "node typeset-build.mjs" to build dist/ assets.`,
    );
  }

  // Obsidian desktop's renderer cannot start node:worker_threads. Use the
  // local Node runtime and exchange source as data on an IPC pipe.
  const isElectron=!!process.versions.electron;
  const candidates=process.platform==="win32"
    ? [path.join(process.env.ProgramFiles || "C:\\Program Files","nodejs","node.exe")]
    : ["/opt/homebrew/bin/node","/usr/local/bin/node","/usr/bin/node"];
  const binary=process.platform==="win32"?"node.exe":"node";
  const dirs=(process.env.PATH??"").split(path.delimiter).filter(dir=>path.isAbsolute(dir));
  const runtime=isElectron
    ? [...candidates,...dirs.map(dir=>path.join(dir,binary))].find(p=>fs.existsSync(p))
    : process.execPath;
  if(!runtime)throw new Error("Install Node.js 20 or newer and restart Obsidian to enable Typst and TikZ.");
  const worker = fork(workerPath, [], {
    env: { PATH:process.env.PATH, SystemRoot: process.env.SystemRoot },
    execPath: runtime,
    execArgv: ["--max-old-space-size=512"],
    stdio: ["ignore","ignore","ignore","ipc"],
    windowsHide: true
  });

  worker.on("message", (msg: TypesetWorkerResponse) => {
    const active = slot.activeJob;
    if (!active || msg.id !== active.id) {
      return;
    }
    slot.activeJob = null;
    if (slot.activeTimer !== null) {
      clearTimeout(slot.activeTimer);
      slot.activeTimer = null;
    }
    detachAbort(active);
    if (msg.ok) {
      active.resolve(msg.svgs);
    } else {
      active.reject(new Error(msg.error));
    }
    pumpSlot(slot);
  });

  worker.on("error", (err: Error) => {
    if (slot.worker !== worker) return;
    rejectActiveAndTerminate(
      slot,
      new Error(`Typeset worker (${slot.language}) requires Node.js 20 or newer. ${err.message}`),
    );
  });

  worker.on("exit", (code: number) => {
    if (slot.worker !== worker) return;
    const active = slot.activeJob;
    slot.activeJob = null;
    clearTimers(slot);
    slot.worker = null;
    slot.workerAssetDir = null;
    if (active) {
      detachAbort(active);
      active.reject(
        new Error(`Typeset worker (${slot.language}) exited unexpectedly (code ${code}).`),
      );
    }
    pumpSlot(slot);
  });

  slot.worker = worker;
  slot.workerAssetDir = assetDir;
  return worker;
}

function pumpSlot(slot: WorkerSlot): void {
  if (slot.activeJob) {
    return;
  }

  while (slot.queue.length > 0) {
    const next = slot.queue.shift()!;
    if (next.signal.aborted) {
      detachAbort(next);
      next.reject(createAbortError());
      continue;
    }

    if (slot.idleTimer !== null) {
      clearTimeout(slot.idleTimer);
      slot.idleTimer = null;
    }

    const cold=!slot.worker;
    let worker: ChildProcess;
    try {
      worker = ensureWorker(slot, next.assetDir);
    } catch (err) {
      detachAbort(next);
      next.reject(err instanceof Error ? err : new Error(String(err)));
      continue;
    }

    slot.activeJob = next;
    worker.ref();
    worker.channel?.ref();

    const deadline=cold?Math.max(60000,next.timeoutMs):next.timeoutMs;
    slot.activeTimer = setTimeout(() => {
      if (slot.activeJob === next) {
        rejectActiveAndTerminate(
          slot,
          new Error(
            `Typeset (${slot.language}) timed out after ${Math.round(deadline / 1000)}s.`,
          ),
        );
      }
    }, deadline);

    const request: TypesetWorkerRequest = {
      packages:next.packages,
      id: next.id,
      language: next.language,
      source: next.source,
      assetDir: next.assetDir,
    };
    try {
      worker.send(request);
    } catch (err) {
      rejectActiveAndTerminate(
        slot,
        err instanceof Error ? err : new Error(String(err)),
      );
    }
    return;
  }

  scheduleIdleTerminate(slot);
}

/**
 * Compile Typst or TikZ source offline via isolated WASM processes into standalone SVG strings.
 */
export async function typeset(
  language: string,
  source: string,
  signal: AbortSignal,
  assetDir: string,
  packages:Record<string,string>={},
): Promise<string[]> {
  const lang = normalizeLanguage(language);
  const validSource = validateSource(source);

  if (typeof assetDir !== "string" || assetDir.trim().length === 0) {
    throw new Error("Typeset assetDir must be a non-empty directory path.");
  }
  if (!signal || typeof signal.aborted !== "boolean") {
    throw new Error("Typeset requires a valid AbortSignal.");
  }
  if (signal.aborted) {
    throw createAbortError();
  }

  const resolvedAssetDir = path.resolve(assetDir);
  const slot = slots[lang];
  if (slot.queue.length >= MAX_QUEUE_LENGTH) {
    throw new Error(
      `Typeset queue (${lang}) is full (${MAX_QUEUE_LENGTH} pending jobs).`,
    );
  }

  const timeoutMs = lang === "typst" ? TYPST_TIMEOUT_MS : TIKZ_TIMEOUT_MS;
  const id = nextJobId++;

  return new Promise<string[]>((resolve, reject) => {
    const job: PendingJob = {
      packages,
      id,
      language: lang,
      source: validSource,
      assetDir: resolvedAssetDir,
      signal,
      timeoutMs,
      abortListener: () => {
        const idx = slot.queue.indexOf(job);
        if (idx !== -1) {
          slot.queue.splice(idx, 1);
          detachAbort(job);
          job.reject(createAbortError());
          return;
        }
        if (slot.activeJob === job) {
          rejectActiveAndTerminate(slot, createAbortError());
        }
      },
      resolve,
      reject,
    };

    signal.addEventListener("abort", job.abortListener, { once: true });
    slot.queue.push(job);
    pumpSlot(slot);
  });
}

/**
 * Terminate cached typeset workers and reject any pending jobs. Safe to call on plugin unload.
 */
export function disposeTypesetWorkers(): void {
  const err = createAbortError("Typeset workers disposed.");
  for (const lang of ["typst", "tikz"] as const) {
    const slot = slots[lang];
    const queued = slot.queue.splice(0, slot.queue.length);
    for (const job of queued) {
      detachAbort(job);
      job.reject(err);
    }
    const active = slot.activeJob;
    slot.activeJob = null;
    terminateSlotWorker(slot);
    if (active) {
      detachAbort(active);
      active.reject(err);
    }
  }
}
