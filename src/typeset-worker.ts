import {
  formatError,
  type TypesetWorkerRequest,
  type TypesetWorkerResponse,
} from "./typeset-shared";
import { renderTikz } from "./typeset-tikz";
import { renderTypst } from "./typeset-typst";

if (!process.send) throw new Error("Missing typeset IPC channel.");
process.once("disconnect",()=>process.exit(0));
let chain: Promise<void> = Promise.resolve();

async function handleRequest(req: TypesetWorkerRequest): Promise<void> {
  let response: TypesetWorkerResponse;
  try {
    const svgs =
      req.language === "typst"
        ? await renderTypst(req.source, req.assetDir,req.packages)
        : await renderTikz(req.source, req.assetDir);
    response = { id: req.id, ok: true, svgs };
  } catch (err) {
    response = { id: req.id, ok: false, error: formatError(err) };
  }
  process.send!(response);
}

process.on("message", (msg: TypesetWorkerRequest) => {
  // Serialize strictly so global TeX/Typst WASM state is never accessed concurrently.
  chain = chain.then(() => handleRequest(msg));
});
