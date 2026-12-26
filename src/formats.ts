// Aliases are deliberately explicit. An unknown fence must stay ordinary code.
const groups: Record<string, string[]> = {
  asciidoc:["adoc","asc"],rst:["rest","restructuredtext"],mdx:[],quarto:["qmd"],"quarto-cli":[],
  excalidraw:[],geogebra:["ggb-live"],jsxgraph:["jxg"],sympy:[],mathlive:[],
  pgfplots:["pgfplot"],circuitikz:["circuit"],
  markdown: ["md", "markdown-live"], latex: ["tex", "math", "katex"], typst: ["typ"],
  tikz: [], mermaid: ["mermaid-live"], dot: ["graphviz"], svg: ["svg-live"],
  html: ["htm"], "html-live": ["html-js"], js: ["javascript", "javascript-live", "js-live"],
  ts: ["typescript", "ts-live"], jsx: [], tsx: [], react: ["react-live"],
  python: ["py", "python-live", "py-live"], julia: ["jl", "julia-live"],
  c: ["c-live"], cpp: ["c++", "cpp-live"], ipynb: ["jupyter", "notebook"],
  json: ["json-live"], jsonl: ["ndjson"], yaml: ["yml"], csv: [], tsv: [],
  model: ["3d", "gltf", "glb", "stl", "ply", "obj", "model3d"]
};
export const languages = new Map<string,string>();
for (const [name,aliases] of Object.entries(groups)) {
  for (const alias of [name,...aliases]) languages.set(alias,name);
}
export const native = new Set(["python","julia","c","cpp"]);
export const activeWeb = new Set(["html-live","js","ts","jsx","tsx","react","mdx","geogebra","jsxgraph","sympy","quarto-cli"]);
export const dataFormats = new Set(["csv","tsv","json","yaml","jsonl"]);
export const extensions = ["adoc","asc","asciidoc","rst","mdx","qmd","excalidraw","typ","tikz","csv","tsv","json","jsonl","yaml","yml","ipynb","dot","html","htm","obj","stl","ply","glb","gltf","py","jl","cpp","c","jsx","tsx","ts","js","tex"];
export function fence(text:string, language:string) {
  const longest = (text.match(/^ {0,3}`+/gm)??[]).reduce((n,s)=>Math.max(n,s.trim().length),2);
  const mark = "`".repeat(longest+1);
  return mark + language + "\n" + text.replace(/\r\n?/g,"\n").replace(/\n$/,"") + "\n" + mark;
}
export function pastedBlock(text:string){
  const language=detectRaw(text);
  if(language)return fence(text,language);
  const lines=text.trimEnd().replace(/\r\n?/g,"\n").split("\n");
  const block=blockAt(lines,0);
  if(!block || block.end!==lines.length-1)return;
  // Obsidian forms CSS selectors from fence names. Plus signs are invalid
  // in the generated selector. Mermaid's native fence is reserved by core.
  lines[0]=lines[0].replace(/^( {0,3}(?:`{3,}|~{3,})\s*)([\w+-]+)/,(_,start:string,name:string)=>{
    const alias=name.toLowerCase();
    return start+(alias==="c++"?"cpp":alias==="mermaid"?"mermaid-live":alias);
  });
  return lines.join("\n");
}
export function detectRaw(text:string) {
  const raw=text.trim();
  if(raw.startsWith("{") && raw.includes('"excalidraw"')){
    try { if(JSON.parse(raw).type==="excalidraw") return "excalidraw"; } catch {}
  }
  if (/^(?:<\?xml[^>]*>\s*)?<svg(?:\s|>)[\s\S]*<\/svg>$/i.test(raw)) return "svg";
  if (/^(?:<!doctype\s+html\s*>\s*)?<html(?:\s|>)[\s\S]*<\/html>$/i.test(raw)) return "html";
  if (/^\\begin\{tikzpicture\}[\s\S]*\\end\{tikzpicture\}$/.test(raw)) return "tikz";
  if (/^\{/.test(raw) && raw.includes('"nbformat"')) {
    try {
      const obj=JSON.parse(raw);
      if (obj.nbformat===4 && Array.isArray(obj.cells)) return "ipynb";
    } catch { /* plain text */ }
  }
}
export type Block={language:string;source:string;start:number;end:number};
export function blockAt(lines:string[],cursor:number):Block|undefined {
  for(let i=0;i<lines.length;i++) {
    const open=/^ {0,3}(`{3,}|~{3,})\s*([^\s]*)/.exec(lines[i]);
    if(!open) continue;
    const close=new RegExp("^ {0,3}"+open[1][0]+"{"+open[1].length+",}\\s*$");
    const start=i;
    while(++i<lines.length && !close.test(lines[i])) { /* find matching end */ }
    if(i>=lines.length) break;
    if(start<=cursor && cursor<=i) {
      const language=languages.get(open[2].toLowerCase());
      if(language) return {language, source:lines.slice(start+1,i).join("\n"),start,end:i};
      break;
    }
  }
}
// Used on paste only. Avoid rewriting text pasted into a code example.
export function insideFence(before:string):boolean {
  let close: RegExp|undefined;
  for(const line of before.split("\n")) {
    if(close) { if(close.test(line)) close=undefined; }
    else {
      const match=/^ {0,3}(`{3,}|~{3,})/.exec(line);
      if(match) close=new RegExp("^ {0,3}"+match[1][0]+"{"+match[1].length+",}\\s*$");
    }
  }
  return !!close;
}
