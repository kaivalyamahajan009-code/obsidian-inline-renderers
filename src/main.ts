import {
  Component, Editor, FileSystemAdapter, FuzzySuggestModal, MarkdownPostProcessorContext,
  MarkdownRenderChild, MarkdownRenderer, MarkdownView, Notice, Plugin, TFile,
  finishRenderMath, loadMathJax, loadMermaid, renderMath, editorLivePreviewField
} from "obsidian";
import { join } from "node:path";
import { EditorView } from "@codemirror/view";
import { createBlock, element, showText } from "./block";
import { activeWeb, blockAt, dataFormats, pastedBlock, extensions, fence, insideFence, languages, native } from "./formats";
import { renderData } from "./data";
import { renderModel } from "./models";
import { lines, parseNotebook } from "./notebook";
import { isActiveHtml, renderWeb } from "./web";
import { GRAPH_CSP } from "./web-policy";
import { confirmNative, Preferences } from "./preferences";
import { runNative, runNotebook } from "./native";
import { typeset, disposeTypesetWorkers } from "./typeset";
import { equation,labelled,sympyProgram,tikzSource } from "./math-tools";
import { installInline } from "./inline";
import { mdx,documentHtml } from "./documents";
import { mathField,geogebra,graphDocument } from "./interact";
import { drawing } from "./drawing";

class Picker extends FuzzySuggestModal<string> {
  constructor(plugin:Plugin,private items:string[],private choose:(item:string)=>void){
    super(plugin.app);
  }
  getItems(){return this.items;}
  getItemText(item:string){return item;}
  onChooseItem(item:string){this.choose(item);}
}

function image(host:HTMLElement,url:string,signal:AbortSignal,alt:string){
  const img=element(host,"img");
  img.alt=alt;
  img.src=url;
  signal.addEventListener("abort",()=>{img.removeAttribute("src");},{once:true});
  return img;
}
function vector(host:HTMLElement,svg:string,signal:AbortSignal){
  const url=URL.createObjectURL(new Blob([svg],{type:"image/svg+xml"}));
  signal.addEventListener("abort",()=>URL.revokeObjectURL(url),{once:true});
  image(host,url,signal,"Rendered diagram").className="ir-paper";
}
function result(out:HTMLElement,value:{text:string;images:string[]},signal:AbortSignal){
  if(signal.aborted)return;
  if(value.text) showText(out,value.text);
  for(const data of value.images) image(out,data,signal,"Plot");
}
function webKind(lang:string,source:string){
  return lang==="html" && isActiveHtml(source)?"html-live":lang;
}

export default class InlineRenderers extends Plugin {
  options={detect:true,paths:{} as Record<string,string>,typst:"",tikz:"",latex:"",packages:"{}"};
  private cache=new Map<string,string[]>();
  private async compile(lang:string,source:string,signal:AbortSignal,inline=false){
    const typ=lang==="typst";
    const content=typ
      ? [!/#set\s+page\s*\(/.test(source)?"#set page(width: auto, height: auto, margin: 2pt, fill: none)\n#set text(size: 17pt)":"",this.options.typst,inline?"$"+source+"$":source].join("\n")
      : tikzSource(lang,source,this.options.tikz);
    const packages=typ?JSON.parse(this.options.packages||"{}"):{};
    const key=JSON.stringify([lang,content,packages]);
    const hit=this.cache.get(key);
    if(hit)return hit;
    const pages=await typeset(typ?"typst":"tikz",content,signal,this.assets,packages);
    if(key.length<300000&&pages.join("").length<500000){
      if(this.cache.size>=32)this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(key,pages);
    }
    return pages;
  }
  private assets="";
  private pending?:{view:MarkdownView;source:string;lang:string;line:number;until:number};
  private live=new Set<AbortController>();
  async onload(){
    const saved=await this.loadData();
    this.options={...this.options,...saved,detect:saved?.detect!==false,paths:saved?.paths??{}};
    this.addSettingTab(new Preferences(this.app,this));
    this.addCommand({id:"math-template",name:"Insert a math template",editorCallback:editor=>{
      const templates:Record<string,[string,string]>={
        "Scientific plot":["pgfplots","\\addplot[blue,thick,domain=-3:3,samples=100] {exp(-x^2)};"],
        "Circuit":["circuitikz","\\draw (0,0) to[V,l=$V$] (0,2) to[R,l=$R$] (3,2) to[C,l=$C$] (3,0) -- (0,0);"],
        "Vector diagram":["tikz","\\begin{tikzpicture}\n\\draw[->,thick] (0,0) -- (3,2) node[right] {$v$};\n\\end{tikzpicture}"],
        "Numbered derivation":["latex","\\label{eq:example}\nf(x) &= x^2 \\\\\nf'(x) &= 2x"],
        "Editable equation":["mathlive","\\frac{a}{b}"],
        "Interactive curve":["jsxgraph","const a = board.create('slider', [[-4,4],[2,4],[-2,1,2]]);\nboard.create('functiongraph',[x => a.Value() * x * x]);"],
        "Symbolic derivative":["sympy","diff(exp(-x**2), x)"]
      };
      new Picker(this,Object.keys(templates),name=>{
        const [kind,body]=templates[name];
        const cursor=editor.getCursor("from");
        const snippet=(cursor.ch?"\n":"")+fence(body,kind)+"\n";
        editor.replaceSelection(snippet);
        editor.setCursor({line:cursor.line+snippet.split("\n").length-1,ch:0});
      }).open();
    }});
    const adapter=this.app.vault.adapter;
    if(!(adapter instanceof FileSystemAdapter)) throw new Error("A local desktop vault is required.");
    this.assets=join(adapter.getBasePath(),this.manifest.dir??this.app.vault.configDir+"/plugins/"+this.manifest.id);
    installInline(this,(s,signal)=>this.compile("typst",s,signal,true));
    for(const [alias,language] of [...languages,["render-file","file"] as const]){
      if(alias==="c++" || alias==="mermaid") continue;
      // Core and other plugins can already own a fence, especially Mermaid.
      try{
        this.registerMarkdownCodeBlockProcessor(alias,(source,el,ctx)=>{
          this.mount(language,source,el,ctx);
        });
      } catch(error){console.warn("Inline Renderers could not register",alias,error);}
    }
    this.registerEvent(this.app.workspace.on("editor-paste",(evt,editor)=>{
      if(evt.defaultPrevented || !this.options.detect || editor.somethingSelected())return;
      const text=evt.clipboardData?.getData("text/plain");
      if(!text || text.length>2_000_000)return;
      const cursor=editor.getCursor();
      if(editor.getLine(cursor.line).trim() || insideFence(editor.getRange({line:0,ch:0},cursor)))return;
      const wrapped=pastedBlock(text);
      if(!wrapped)return;
      evt.preventDefault();
      editor.replaceRange(wrapped+"\n",{line:cursor.line,ch:0},{line:cursor.line,ch:editor.getLine(cursor.line).length});
      editor.setCursor({line:cursor.line+wrapped.split("\n").length,ch:0});
    }));
    this.addCommand({id:"wrap",name:"Render selection as…",editorCallback:editor=>{
      const selection=editor.getSelection();
      if(!selection){new Notice("Select the text you want to render.");return;}
      const range={from:editor.getCursor("from"),to:editor.getCursor("to")};
      const items=Array.from(new Set(languages.values())).sort();
      new Picker(this,items,lang=>{
        if(editor.getRange(range.from,range.to)!==selection) return;
        const prefix=range.from.ch?"\n":"";
        const wrapped=prefix+fence(selection,lang==="mermaid"?"mermaid-live":lang)+"\n";
        editor.replaceRange(wrapped,range.from,range.to);
        editor.setCursor({line:range.from.line+wrapped.split("\n").length-1,ch:0});
      }).open();
    }});
    this.addCommand({id:"file",name:"Embed a vault file",editorCallback:editor=>{
      const paths=this.app.vault.getFiles().filter(f=>extensions.includes(f.extension.toLowerCase())).map(f=>f.path);
      new Picker(this,paths,path=>editor.replaceSelection("\n"+fence(path,"render-file")+"\n")).open();
    }});
    // Capture before Obsidian's soft-line-break binding. Leave all other Enter
    // presses alone, including source mode, selections and embedded inputs.
    const keys=(event:KeyboardEvent)=>{
      if(event.key!=="Enter" || !event.shiftKey || event.altKey || event.metaKey || event.ctrlKey ||
        event.repeat || event.isComposing || event.defaultPrevented) return;
      const view=this.app.workspace.getActiveViewOfType(MarkdownView);
      const target=event.target as HTMLElement;
      if(!view || !target?.classList?.contains("cm-content") || !view.contentEl.contains(target) ||
        view.getMode()!=="source" || view.editor.somethingSelected()) return;
      const cm=EditorView.findFromDOM(target);
      if(!cm?.state.field(editorLivePreviewField,false))return;
      if(this.runAt(view.editor,view)){
        event.preventDefault();event.stopPropagation();
      }
    };
    this.registerDomEvent(document,"keydown",keys,true);
    this.registerEvent(this.app.workspace.on("window-open",(_,win)=>{
      this.registerDomEvent(win.document,"keydown",keys,true);
    }));
    this.register(()=>{for(const ctrl of this.live)ctrl.abort();this.live.clear();disposeTypesetWorkers();});
  }

  private runAt(editor:Editor,view:MarkdownView){
    const lines=editor.getValue().split("\n");
    const block=blockAt(lines,editor.getCursor().line);
    if(!block)return false;
    const lang=webKind(block.language,block.source);
    if(!native.has(lang)&&!activeWeb.has(lang))return false;
    const rendered=Array.from(view.contentEl.querySelectorAll<HTMLElement>(".ir-block"))
      .find(el=>el.dataset.irLine===String(block.start));
    const play=rendered?.querySelector<HTMLButtonElement>(".ir-tools button.ir-run");
    if(play){play.click();return true;}
    this.pending={view,lang,source:block.source,line:block.start,until:Date.now()+2500};
    if(block.end===lines.length-1)editor.replaceRange("\n",{line:block.end,ch:lines[block.end].length});
    editor.setCursor({line:block.end+1,ch:0});
    return true;
  }

  private mount(lang:string,raw:string,host:HTMLElement,ctx:MarkdownPostProcessorContext){
    const child=new MarkdownRenderChild(host);
    ctx.addChild(child);
    const lifetime=new AbortController();
    this.live.add(lifetime);
    child.register(()=>{lifetime.abort();this.live.delete(lifetime);});
    const source=raw.replace(/\n$/,"");
    const line=ctx.getSectionInfo(host)?.lineStart;
    void this.route(lang,source,host,ctx.sourcePath,child,lifetime.signal,line).catch(error=>{
      if(!lifetime.signal.aborted)createBlock(this.app,host,source,lifetime.signal).error(error);
    });
  }

  private findFile(path:string,from:string) {
    const target=path.trim().replace(/^!?\[\[([^\]]+)\]\]$/,"$1");
    const file=this.app.vault.getAbstractFileByPath(target)??this.app.metadataCache.getFirstLinkpathDest(target,from);
    if(!(file instanceof TFile)) throw new Error("Vault file not found: "+target);
    if(file.stat.size>32*1024*1024) throw new Error("File exceeds the 32 MB preview limit.");
    return file;
  }

  private async route(lang:string,source:string,host:HTMLElement,path:string,child:Component,life:AbortSignal,line?:number){
    const {app}=this;
    let file:TFile|undefined;
    if(lang==="file" || lang==="model" || (lang==="ipynb" && !source.trimStart().startsWith("{"))){
      file=this.findFile(source,path);
      const ext=file.extension.toLowerCase();
      if(!extensions.includes(ext)||!languages.has(ext))throw new Error("Unsupported file extension: "+ext);
      lang=languages.get(ext)!;
      if(lang!=="model") source=await app.vault.read(file);
      if(life.aborted)return;
    }
    if(source.length>4_000_000 && lang!=="ipynb")throw new Error("Text is too large for an inline preview.");
    lang=webKind(lang,source);
    const runnable=activeWeb.has(lang)||native.has(lang);
    const block=createBlock(app,host,source,life,{
      runLabel:runnable?"Run (Shift + Enter)":undefined,
      editable:!!file||!host.closest(".markdown-source-view"),
      canExpand:!activeWeb.has(lang)&&lang!=="ipynb"
    });
    if(line!==undefined)block.box.dataset.irLine=String(line);
    block.setJob(async(out,signal,fail)=>{
      if(lang==="sympy"||lang==="latex"){
        let expression=source;
        if(lang==="sympy"){
          if(!await confirmNative(app,source,signal))return;
          const res=await runNative("python",sympyProgram(source),signal,this.options.paths);
          const mark=res.text.lastIndexOf("__IR_LATEX__");
          if(mark<0)throw Error(res.text||"No symbolic output");
          expression=res.text.slice(mark+"__IR_LATEX__".length).split("\n")[0];
        }
        const current=app.workspace.getActiveViewOfType(MarkdownView);
        const note=app.vault.getFileByPath(path);
        const text=current?.file?.path===path&&current.getMode()==="source"?current.editor.getValue():note?await app.vault.cachedRead(note):"";
        const eq=equation(expression,labelled(text),this.options.latex);
        await loadMathJax();
        const node=renderMath(eq.formula,true);
        const problem=node.querySelector("[data-mjx-error],mjx-merror");
        if(problem)throw Error(problem.getAttribute("data-mjx-error")||problem.textContent||"Invalid equation");
        const row=element(out,"div","ir-formula");
        row.append(node);
        if(eq.number)element(row,"span","ir-num").textContent="("+eq.number+")";
        await finishRenderMath();
      }else if(lang==="mathlive"){
        await mathField(app,out,source,path,line,this.manifest.dir!,fail);
      }else if(lang==="geogebra"){
        geogebra(out,source);
      }else if(lang==="jsxgraph"){
        renderWeb(out,"html-live",await graphDocument(source,this.assets),signal,fail,GRAPH_CSP);
      }else if(lang==="mdx"){
        renderWeb(out,"jsx",await mdx(source),signal,fail);
      }else if(["quarto","quarto-cli","rst","asciidoc"].includes(lang)){
        if(lang==="quarto-cli"&&!await confirmNative(app,source,signal))return;
        const html=await documentHtml(lang,source,signal,this.options.paths);
        renderWeb(out,"html",html,signal,fail);
      }else if(lang==="excalidraw"){
        const svg=await drawing(source);
        if(!signal.aborted)vector(out,svg,signal);
      }else if(native.has(lang)){
        if(!await confirmNative(app,source,signal))return;
        result(out,await runNative(lang,source,signal,this.options.paths),signal);
      }else if(activeWeb.has(lang)||lang==="html"||lang==="svg"){
        await renderWeb(out,lang,source,signal,fail);
      }else if(lang==="model" && file){
        await renderModel(out,file.extension.toLowerCase(),await app.vault.readBinary(file),signal);
      }else if(dataFormats.has(lang)){
        renderData(out,lang,source);
      }else if(lang==="ipynb"){
        await this.notebook(out,source,file?.path??path,child,signal);
      }else if(lang==="markdown"){
        await MarkdownRenderer.render(app,source,out,path,child);
      }else if(["typst","tikz","pgfplots","circuitikz"].includes(lang)){
        const pages=await this.compile(lang,source,signal);
        if(!signal.aborted)for(const svg of pages)vector(out,svg,signal);
      }else if(lang==="dot"){
        const {instance}=await import("@viz-js/viz");
        const graph=await instance();
        if(!signal.aborted)vector(out,graph.renderString(source,{format:"svg"}),signal);
      }else if(lang==="mermaid"){
        const mermaid=await loadMermaid();
        const temp=element(out.ownerDocument.body,"div");
        temp.style.cssText="position:absolute;visibility:hidden;pointer-events:none";
        try{
          const {svg}=await mermaid.render("ir-"+crypto.randomUUID(),source,temp);
          if(!signal.aborted) vector(out,svg,signal);
        }finally{temp.remove();}
      }else throw new Error("Unsupported renderer.");
    });
    const pending=this.pending;
    if(pending && pending.lang===lang && pending.line===line && pending.source===source &&
       pending.until>Date.now() && pending.view.file?.path===path && !file){
      this.pending=undefined;
      void block.start();
    }
  }

  private async notebook(host:HTMLElement,text:string,path:string,child:Component,signal:AbortSignal){
    const {python,cells}=parseNotebook(text);
    const sources:string[]=[];
    host.classList.add("ir-notebook");
    for(const cell of cells){
      if(signal.aborted)return;
      if(cell.type==="markdown"){
        await MarkdownRenderer.render(this.app,cell.source,element(host,"div"),path,child);
        continue;
      }
      if(cell.type!=="code"){showText(host,cell.source);continue;}
      const count=sources.push(cell.source);
      const block=createBlock(this.app,host,cell.source,signal,{
        runLabel:python?"Run through this cell (1–"+count+")":undefined,canExpand:false
      });
      const stored=element(block.box,"div","ir-saved");
      for(const record of cell.outputs){
        if(record.output_type==="error")block.error(record.traceback?.join("\n")||record.evalue||"Cell error");
        else if(record.data?.["image/png"]){
          const data=lines(record.data["image/png"]).replace(/\s/g,"");
          if(/^[A-Za-z\d+/]+=*$/.test(data))image(stored,"data:image/png;base64,"+data,signal,"Saved plot");
        }else if(record.text||record.data?.["text/plain"])showText(stored,lines(record.text??record.data?.["text/plain"]));
      }
      if(!python) continue;
      block.setJob(async(out,jobSignal)=>{
        const prefix=sources.slice(0,count);
        if(!await confirmNative(this.app,prefix.join("\n\n"),jobSignal,true))return;
        stored.remove();
        result(out,await runNotebook(prefix,jobSignal,this.options.paths),jobSignal);
      });
    }
  }
}
