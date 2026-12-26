import { transform, type Transform } from "sucrase";
import { isReactWebLanguage, type ScriptWebLanguage } from "./web-policy";

export interface TranspileResult {
  code: string;
  isReactLanguage: boolean;
}

const LANGUAGE_CONFIG: Record<
  ScriptWebLanguage,
  { transforms: Transform[]; jsx: boolean; filePath: string }
> = {
  js: {
    transforms: ["imports"],
    jsx: false,
    filePath: "snippet.js",
  },
  ts: {
    transforms: ["typescript", "imports"],
    jsx: false,
    filePath: "snippet.ts",
  },
  jsx: {
    transforms: ["jsx", "imports"],
    jsx: true,
    filePath: "snippet.jsx",
  },
  tsx: {
    transforms: ["typescript", "jsx", "imports"],
    jsx: true,
    filePath: "snippet.tsx",
  },
  react: {
    transforms: ["typescript", "jsx", "imports"],
    jsx: true,
    filePath: "snippet.tsx",
  },
};

export function transpileWebScript(
  language: ScriptWebLanguage,
  source: string,
): TranspileResult {
  const config = LANGUAGE_CONFIG[language];
  const result = transform(source, {
    transforms: config.transforms,
    filePath: config.filePath,
    ...(config.jsx
      ? {
          jsxRuntime: "automatic" as const,
          production: true,
        }
      : {}),
  });

  return {
    code: result.code,
    isReactLanguage: isReactWebLanguage(language),
  };
}
