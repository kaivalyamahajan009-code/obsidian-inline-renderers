import { escapeInlineStyle } from "./web-policy";

export interface WebThemeSnapshot {
  colorScheme: "dark" | "light";
  color: string;
  fontFamily: string;
  fontSize: string;
  lineHeight: string;
  variables: Record<string, string>;
}

const THEME_VARIABLES = [
  "--font-text",
  "--font-monospace",
  "--font-ui-medium",
  "--font-text-size",
  "--text-normal",
  "--text-muted",
  "--text-faint",
  "--text-accent",
  "--text-accent-hover",
  "--text-on-accent",
  "--text-error",
  "--text-warning",
  "--text-success",
  "--background-primary",
  "--background-primary-alt",
  "--background-secondary",
  "--background-secondary-alt",
  "--background-modifier-border",
  "--background-modifier-hover",
  "--background-modifier-form-field",
  "--background-modifier-error",
  "--background-modifier-success",
  "--interactive-normal",
  "--interactive-hover",
  "--interactive-accent",
  "--interactive-accent-hover",
  "--radius-s",
  "--radius-m",
  "--radius-l",
  "--code-background",
  "--code-normal",
  "--divider-color",
];

const UNSAFE_CSS_VALUE = /[;{}<>]|url\s*\(|expression\s*\(|@import|javascript:/i;

function sanitizeCssValue(raw: string): string {
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (!cleaned || cleaned.length > 512) return "";
  if (UNSAFE_CSS_VALUE.test(cleaned)) return "";
  return cleaned;
}

function detectColorScheme(
  doc: Document,
  computed: CSSStyleDeclaration | null,
): "dark" | "light" {
  const body = doc.body;
  const root = doc.documentElement;
  if (body?.classList.contains("theme-dark") || root?.classList.contains("theme-dark")) {
    return "dark";
  }
  if (body?.classList.contains("theme-light") || root?.classList.contains("theme-light")) {
    return "light";
  }
  const declared = computed?.colorScheme?.toLowerCase() ?? "";
  if (declared.includes("dark") && !declared.includes("light")) {
    return "dark";
  }
  const bg = computed?.backgroundColor ?? "";
  const match = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (match) {
    const alpha = match[4] !== undefined ? Number.parseFloat(match[4]) : 1;
    if (alpha > 0.1) {
      const r = Number.parseInt(match[1], 10);
      const g = Number.parseInt(match[2], 10);
      const b = Number.parseInt(match[3], 10);
      const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      return luminance < 0.5 ? "dark" : "light";
    }
  }
  const win = doc.defaultView;
  if (win && typeof win.matchMedia === "function") {
    try {
      if (win.matchMedia("(prefers-color-scheme: dark)").matches) {
        return "dark";
      }
    } catch {
      // Ignore matchMedia errors in headless environments
    }
  }
  return "light";
}

export function captureHostTheme(host: HTMLElement): WebThemeSnapshot {
  const doc = host.ownerDocument;
  const win = doc.defaultView;
  const computed =
    win && typeof win.getComputedStyle === "function"
      ? win.getComputedStyle(host)
      : null;
  const bodyComputed =
    win && doc.body && typeof win.getComputedStyle === "function"
      ? win.getComputedStyle(doc.body)
      : null;

  const colorScheme = detectColorScheme(doc, computed ?? bodyComputed);
  const defaultColor = colorScheme === "dark" ? "#dcddde" : "#222222";

  const color = sanitizeCssValue(computed?.color ?? "") || defaultColor;
  const fontFamily =
    sanitizeCssValue(computed?.fontFamily ?? "") ||
    'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const fontSize = sanitizeCssValue(computed?.fontSize ?? "") || "16px";
  const lineHeight = sanitizeCssValue(computed?.lineHeight ?? "") || "1.5";

  const variables: Record<string, string> = {};
  for (const name of THEME_VARIABLES) {
    const val = sanitizeCssValue(
      computed?.getPropertyValue(name) ||
        bodyComputed?.getPropertyValue(name) ||
        "",
    );
    if (val) {
      variables[name] = val;
    }
  }

  return {
    colorScheme,
    color,
    fontFamily,
    fontSize,
    lineHeight,
    variables,
  };
}

export function formatThemeCss(
  theme: WebThemeSnapshot,
  extraCss = "",
): string {
  const varLines = Object.entries(theme.variables)
    .filter(([name]) => /^--[a-z0-9-]+$/i.test(name))
    .map(([name, value]) => `  ${name}: ${value};`)
    .join("\n");

  const css = [
    ":root {",
    `  color-scheme: ${theme.colorScheme};`,
    varLines,
    "}",
    "html, body {",
    "  margin: 0;",
    "  padding: 0;",
    "  background: transparent;",
    `  color: ${theme.color};`,
    `  font-family: ${theme.fontFamily};`,
    `  font-size: ${theme.fontSize};`,
    `  line-height: ${theme.lineHeight};`,
    "}",
    // Contain child margins so they count towards the measured frame height.
    "body { display: flow-root; }",
    extraCss,
  ]
    .filter(Boolean)
    .join("\n");

  return escapeInlineStyle(css);
}
