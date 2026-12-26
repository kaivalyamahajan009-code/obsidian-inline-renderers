import { parse } from "yaml";

export function labelled(text:string){
  const numbers=new Map<string,number>();
  let end="",math=false,n=0;
  for(const line of text.split("\n")){
    if(!end){
      const match=/^ {0,3}(\x60{3,}|~{3,})\s*(\S*)/.exec(line);
      if(match){end=match[1];math=/^(latex|math|tex|katex)$/.test(match[2]);}
    }else if(line.trim().startsWith(end)&&!line.trim().replaceAll(end[0],"")){
      end="";math=false;
    }else if(math){
      for(const m of line.matchAll(/\\label\{([\w:.-]+)\}/g)){
        if(!numbers.has(m[1]))numbers.set(m[1],++n);
      }
    }
  }
  return numbers;
}

export function equation(raw:string,numbers:Map<string,number>,macros:string){
  const reference=(_:string,key:string)=>{
    const num=numbers.get(key);
    if(!num)throw Error("Unknown equation "+key);
    return "("+num+")";
  };
  let formula=raw.trim().replace(/^\$\$([\s\S]*)\$\$$/,"$1").replace(/^\$([^$]*)\$$/,"$1")
    .replace(/\\eqref\{([\w:.-]+)\}/g,reference);
  const key=formula.match(/\\label\{([\w:.-]+)\}/)?.[1];
  formula=formula.replace(/\\label\{[\w:.-]+\}/g,"");
  if(formula.includes("\\\\")&&!formula.includes("\\begin{"))formula="\\begin{aligned}"+formula+"\\end{aligned}";
  return {formula:macros+"\n"+formula,key,number:key?numbers.get(key):undefined};
}
export function tikzSource(lang:string,source:string,preamble:string){
  if(lang==="pgfplots"){
    const axis=source.includes("\\begin{axis}")?source:"\\begin{axis}[width=10cm,grid=major]\n"+source+"\n\\end{axis}";
    source="\\usepackage{pgfplots}\n\\pgfplotsset{compat=1.16}\n\\begin{tikzpicture}\n"+axis+"\n\\end{tikzpicture}";
  }else if(lang==="circuitikz"){
    source="\\usepackage{circuitikz}\n"+(source.includes("\\begin{circuitikz}")?source:"\\begin{circuitikz}\n"+source+"\n\\end{circuitikz}");
  }
  return preamble+"\n"+source;
}
export function sympyProgram(source:string){
  return [
    "import sympy as sp, ast",
    "from sympy import *",
    "x,y,z,t,a,b,c,n = sp.symbols('x y z t a b c n')",
    "tree = ast.parse("+JSON.stringify(source)+")",
    "if not tree.body or not isinstance(tree.body[-1],ast.Expr): raise ValueError('End with an expression to render')",
    "last = tree.body.pop().value",
    "exec(compile(tree,'<sympy>','exec'))",
    "value = eval(compile(ast.Expression(last),'<sympy>','eval'))",
    "print('\\n__IR_LATEX__'+sp.latex(value))"
  ].join("\n");
}
export function geogebraUrl(source:string){
  const raw=source.trim();
  if(["graphing","geometry","classic","3d","cas"].includes(raw))return "https://www.geogebra.org/"+raw;
  const id=raw.match(/^(?:https:\/\/(?:www\.)?geogebra\.org\/m\/)?([a-zA-Z0-9]{5,20})\/?$/)?.[1];
  if(!id)throw Error("Enter graphing, geometry, classic, 3d, cas or a GeoGebra material ID.");
  return "https://www.geogebra.org/material/iframe/id/"+id+"/width/800/height/500/border/ffffff";
}
export function quartoMarkdown(raw:string){
  let title="";
  const body=raw.replace(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/,(_,header:string)=>{
    const meta=parse(header,{maxAliasCount:20});
    if(typeof meta?.title==="string")title="# "+meta.title+"\n\n";
    return "";
  });
  return title+body.replace(/^:::\s*\{\.callout-(note|tip|important|caution|warning)[^}]*\}\s*\n([\s\S]*?)^:::\s*$/gm,
    (_,kind:string,content:string)=>"> **"+kind.toUpperCase()+"**\n"+content.trim().split("\n").map(l=>"> "+l).join("\n")+"\n")
    .replace(/^(\x60{3,}|~{3,})\{([\w+-]+)[^}]*\}/gm,"$1$2");
}
