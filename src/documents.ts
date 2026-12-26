import { join } from "node:path";
import { readFile,writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createTempWorkspace,runProcess } from "./native-process";
import { quartoMarkdown } from "./math-tools";

export async function mdx(source:string){
  const {compile}=await import("@mdx-js/mdx");
  const compiled=await compile(source,{jsx:true,outputFormat:"program",development:false});
  return String(compiled);
}
export async function documentHtml(lang:string,source:string,signal:AbortSignal,paths:Record<string,string>){
  if(lang==="asciidoc"){
    const make=(await import("@asciidoctor/core")).default;
    return String(make().convert(source,{safe:"secure",header_footer:false,attributes:{showtitle:true}}));
  }
  const work=await createTempWorkspace();
  try{
    const cli=lang==="quarto-cli";
    const installed=join(process.env.LOCALAPPDATA||"","InlineRenderers","pandoc.exe");
    const defaultPandoc=process.platform==="win32"&&process.env.LOCALAPPDATA&&existsSync(installed)?installed:"pandoc";
    const bin=join(process.env.LOCALAPPDATA||"","InlineRenderers","quarto-1.11.10");
    const quarto=process.platform==="win32"&&process.env.LOCALAPPDATA
      ? [join(bin,"bin","quarto.exe"),join(bin,"quarto-1.11.10","bin","quarto.exe")].find(p=>existsSync(p)):undefined;
    const command=cli?(paths.quarto||quarto||"quarto"):(paths.pandoc||defaultPandoc);
    const input=lang==="rst"?"input.rst":"input.qmd";
    const file=join(work.workDir,"output.html");
    await writeFile(join(work.workDir,input),lang==="quarto"?quartoMarkdown(source):source);
    const args=cli?["render",input,"--to","html","--no-execute","--output","output.html","--no-highlight","-M","theme:none"]:
      ["--sandbox","--from",lang==="rst"?"rst":"markdown","--to","html5","--wrap=none","--output","output.html",input];
    const res=await runProcess({command,args,signal,env:{...process.env},cwd:work.workDir,
      label:cli?"Quarto":"Pandoc",timeoutMs:cli?90000:45000,maxStdoutBytes:500000,maxStderrBytes:100000});
    if(res.exitCode!==0) throw Error(res.stderr||res.stdout||"Document conversion failed.");
    return await readFile(file,"utf8");
  } finally {await work.cleanup();}
}
