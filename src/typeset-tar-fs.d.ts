declare module "tar-fs" {
  import type { Writable } from "node:stream";
  import type fs from "node:fs";

  export interface ExtractOptions {
    fs?: typeof fs;
    ignore?: (name: string) => boolean;
    strip?: number;
  }

  export function extract(cwd: string, options?: ExtractOptions): Writable;
}
