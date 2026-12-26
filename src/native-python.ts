import { NATIVE_LIMITS } from './native-types';

// Embedded Python runner scripts keep esbuild single-file CommonJS bundling free of runtime asset lookups.
const SHARED_PYTHON_PREAMBLE = `
import ast
import __future__
import importlib.abc
import io
import json
import os
import sys
import traceback

_MODE = sys.argv[1]
_PAYLOAD_PATH = sys.argv[2]
_WORK_DIR = sys.argv[3]
_IMAGES_DIR = sys.argv[4]
_META_PATH = sys.argv[5]
_MAX_IMAGES = ${NATIVE_LIMITS.maxImages}
_MAX_IMAGE_BYTES = ${NATIVE_LIMITS.maxImageBytes}
_MAX_TOTAL_IMAGE_BYTES = ${NATIVE_LIMITS.maxTotalImageBytes}
_MAX_EXPR_CHARS = ${NATIVE_LIMITS.maxStdoutBytes}

os.environ["MPLBACKEND"] = "Agg"

_capture_enabled = True
_capturing = False
_image_index = 0
_total_image_bytes = 0
_skipped_images = 0
_limit_notice = None
_figure_errors = []
_patched_modules = set()


def _has_visible_content(fig):
    try:
        return bool(
            fig.get_axes()
            or fig.texts
            or fig.images
            or fig.artists
            or fig.lines
            or fig.patches
            or getattr(fig, "legends", ())
        )
    except Exception:
        return True


def _save_single_figure(fig):
    global _image_index, _total_image_bytes, _skipped_images, _limit_notice
    if not _capture_enabled:
        return
    if not _has_visible_content(fig):
        return
    if _image_index >= _MAX_IMAGES:
        _skipped_images += 1
        _limit_notice = f"[Showing first {_MAX_IMAGES} figures; figure limit reached.]"
        return

    buf = io.BytesIO()
    try:
        try:
            fig.savefig(buf, format="png", dpi=150, bbox_inches="tight")
        except Exception:
            buf = io.BytesIO()
            fig.savefig(buf, format="png", dpi=150)
    except Exception as exc:
        if len(_figure_errors) < 5:
            _figure_errors.append(f"Failed to render matplotlib figure: {exc}")
        return

    data = buf.getvalue()
    if len(data) > _MAX_IMAGE_BYTES:
        _skipped_images += 1
        if _limit_notice is None:
            _limit_notice = f"[Skipped a figure exceeding the {_MAX_IMAGE_BYTES // (1024 * 1024)} MiB image limit.]"
        return
    if _total_image_bytes + len(data) > _MAX_TOTAL_IMAGE_BYTES:
        _skipped_images += 1
        if _limit_notice is None:
            _limit_notice = f"[Stopped capturing figures after reaching the {_MAX_TOTAL_IMAGE_BYTES // (1024 * 1024)} MiB total image limit.]"
        return

    _image_index += 1
    out_path = os.path.join(_IMAGES_DIR, f"{_image_index:04d}.png")
    with open(out_path, "wb") as handle:
        handle.write(data)
    _total_image_bytes += len(data)


def _flush_pyplot(plt, save_figures):
    global _capturing
    if _capturing:
        return
    _capturing = True
    try:
        nums = list(plt.get_fignums())
        for num in nums:
            fig = plt.figure(num)
            if save_figures:
                _save_single_figure(fig)
            plt.close(fig)
    finally:
        _capturing = False


def _flush_all_open_figures(save_figures):
    plt = sys.modules.get("matplotlib.pyplot")
    if plt is None:
        return
    try:
        _flush_pyplot(plt, save_figures)
    except Exception as exc:
        if len(_figure_errors) < 5:
            _figure_errors.append(f"Failed to flush matplotlib figures: {exc}")


def _patch_matplotlib(fullname, module):
    if fullname in _patched_modules:
        return
    _patched_modules.add(fullname)

    if fullname == "matplotlib.pyplot":
        def _hooked_show(*args, **kwargs):
            _flush_pyplot(module, _capture_enabled)
        module.show = _hooked_show
    elif fullname == "matplotlib.figure":
        fig_cls = getattr(module, "Figure", None)
        if fig_cls is not None:
            def _hooked_fig_show(self, *args, **kwargs):
                global _capturing
                if _capturing:
                    return
                _capturing = True
                try:
                    if _capture_enabled:
                        _save_single_figure(self)
                    plt = sys.modules.get("matplotlib.pyplot")
                    if plt is not None:
                        plt.close(self)
                finally:
                    _capturing = False
            fig_cls.show = _hooked_fig_show


class _MatplotlibImportHook(importlib.abc.MetaPathFinder):
    def find_spec(self, fullname, path, target=None):
        if fullname not in ("matplotlib.pyplot", "matplotlib.figure"):
            return None
        skip_self = True
        for finder in sys.meta_path:
            if skip_self:
                if finder is self:
                    skip_self = False
                continue
            find_spec = getattr(finder, "find_spec", None)
            if find_spec is None:
                continue
            spec = find_spec(fullname, path, target)
            if spec is not None:
                loader = spec.loader
                if loader is not None and hasattr(loader, "exec_module"):
                    orig_exec_module = loader.exec_module

                    def _wrapped_exec_module(module, _orig=orig_exec_module, _name=fullname):
                        _orig(module)
                        try:
                            _patch_matplotlib(_name, module)
                        except Exception:
                            pass

                    loader.exec_module = _wrapped_exec_module
                return spec
        return None


class _DiscardBinaryStream(io.RawIOBase):
    def writable(self):
        return True

    def write(self, b):
        return len(b)


class _SinkWriter(io.TextIOBase):
    def __init__(self, keep_tail=False):
        self._keep_tail = keep_tail
        self._tail = ""
        self._limit = 8192
        self.buffer = _DiscardBinaryStream()

    @property
    def encoding(self):
        return "utf-8"

    def writable(self):
        return True

    def isatty(self):
        return False

    def write(self, text):
        if not isinstance(text, str):
            text = str(text)
        if self._keep_tail and text:
            combined = self._tail + text
            if len(combined) > self._limit:
                combined = combined[-self._limit:]
            self._tail = combined
        return len(text)

    def get_tail(self):
        return self._tail


def _extract_future_flags(body):
    flags = 0
    for node in body:
        if isinstance(node, ast.ImportFrom) and node.module == "__future__":
            for alias in node.names:
                feature = getattr(__future__, alias.name, None)
                if feature is not None and hasattr(feature, "compiler_flag"):
                    flags |= feature.compiler_flag
        elif not (
            isinstance(node, ast.Expr)
            and isinstance(node.value, ast.Constant)
            and isinstance(node.value.value, str)
        ):
            break
    return flags


def _write_meta(meta):
    with open(_META_PATH, "w", encoding="utf-8") as handle:
        json.dump(meta, handle, ensure_ascii=False)


def _format_last_expr(value):
    text = repr(value)
    if len(text) > _MAX_EXPR_CHARS:
        return text[:_MAX_EXPR_CHARS] + f"\\n... [truncated {len(text) - _MAX_EXPR_CHARS} chars]"
    return text


def _run_script(ns):
    with open(_PAYLOAD_PATH, "r", encoding="utf-8") as handle:
        source = handle.read()
    ns["__file__"] = _PAYLOAD_PATH
    code = compile(source, _PAYLOAD_PATH, "exec", dont_inherit=True)
    exec(code, ns, ns)


def _run_notebook(ns, meta):
    global _capture_enabled
    with open(_PAYLOAD_PATH, "r", encoding="utf-8") as handle:
        cells = json.load(handle)

    real_stdout = sys.stdout
    real_stderr = sys.stderr
    total = len(cells)

    for idx, cell_source in enumerate(cells):
        is_last = idx == total - 1
        cell_path = os.path.join(os.path.dirname(_PAYLOAD_PATH), f"cell_{idx + 1}.py")
        with open(cell_path, "w", encoding="utf-8") as handle:
            handle.write(cell_source)

        _capture_enabled = is_last
        err_sink = None
        if not is_last:
            sys.stdout = _SinkWriter(keep_tail=False)
            err_sink = _SinkWriter(keep_tail=True)
            sys.stderr = err_sink
        else:
            sys.stdout = real_stdout
            sys.stderr = real_stderr

        try:
            tree = ast.parse(cell_source, filename=cell_path, mode="exec")
            if tree.body:
                flags = _extract_future_flags(tree.body)
                last_node = tree.body[-1]
                if is_last and isinstance(last_node, ast.Expr):
                    if len(tree.body) > 1:
                        stmt_mod = ast.Module(body=tree.body[:-1], type_ignores=[])
                        stmt_code = compile(stmt_mod, cell_path, "exec", flags=flags, dont_inherit=True)
                        exec(stmt_code, ns, ns)
                    expr_mod = ast.Expression(body=last_node.value)
                    expr_code = compile(expr_mod, cell_path, "eval", flags=flags, dont_inherit=True)
                    result = eval(expr_code, ns, ns)
                    if result is not None:
                        meta["lastExpr"] = _format_last_expr(result)
                else:
                    code = compile(tree, cell_path, "exec", flags=flags, dont_inherit=True)
                    exec(code, ns, ns)
        except SystemExit as exc:
            _flush_all_open_figures(save_figures=is_last)
            code_val = exc.code
            if code_val in (None, 0):
                return 0
            meta["failedCell"] = idx + 1
            sys.stdout = real_stdout
            sys.stderr = real_stderr
            if err_sink is not None and err_sink.get_tail():
                real_stderr.write(err_sink.get_tail())
            if isinstance(code_val, int):
                return code_val
            real_stderr.write(f"{code_val}\\n")
            return 1
        except BaseException:
            _flush_all_open_figures(save_figures=False)
            meta["failedCell"] = idx + 1
            sys.stdout = real_stdout
            sys.stderr = real_stderr
            if err_sink is not None and err_sink.get_tail():
                real_stderr.write(err_sink.get_tail())
            traceback.print_exc(file=real_stderr)
            return 1
        else:
            _flush_all_open_figures(save_figures=is_last)
        finally:
            try:
                sys.stdout.flush()
                sys.stderr.flush()
            except Exception:
                pass
            sys.stdout = real_stdout
            sys.stderr = real_stderr

    return 0


def _main():
    sys.argv = [_PAYLOAD_PATH] if _MODE == "script" else [""]
    hook = _MatplotlibImportHook()
    sys.meta_path.insert(0, hook)
    os.chdir(_WORK_DIR)
    sys.path.insert(0, _WORK_DIR)

    ns = {"__name__": "__main__"}
    meta = {}
    exit_code = 0
    real_stdout = sys.stdout
    real_stderr = sys.stderr

    try:
        if _MODE == "script":
            try:
                _run_script(ns)
            except SystemExit as exc:
                code_val = exc.code
                if code_val in (None, 0):
                    exit_code = 0
                elif isinstance(code_val, int):
                    exit_code = code_val
                else:
                    real_stderr.write(f"{code_val}\\n")
                    exit_code = 1
            except BaseException:
                traceback.print_exc(file=real_stderr)
                exit_code = 1
            finally:
                _flush_all_open_figures(save_figures=True)
        elif _MODE == "notebook":
            exit_code = _run_notebook(ns, meta)
        else:
            real_stderr.write(f"Unknown runner mode: {_MODE}\\n")
            exit_code = 2
    finally:
        if hook in sys.meta_path:
            sys.meta_path.remove(hook)
        sys.stdout = real_stdout
        sys.stderr = real_stderr
        if _limit_notice:
            meta["imageLimitNotice"] = _limit_notice
        if _figure_errors:
            meta["figureErrors"] = _figure_errors
        try:
            _write_meta(meta)
        except Exception:
            pass
        try:
            real_stdout.flush()
            real_stderr.flush()
        except Exception:
            pass

    raise SystemExit(exit_code)


_main()
`;

export function getPythonRunnerScript(): string {
  return SHARED_PYTHON_PREAMBLE;
}
