import {EditorView, Decoration, ViewPlugin, WidgetType, type ViewUpdate} from "@codemirror/view";
import {editorLivePreviewField, MarkdownRenderChild, type Plugin} from "obsidian";
import {labelled} from "./math-tools";

type Compile=(s:string,signal:AbortSignal)=>Promise<string[]>;
const markers=/^(typ|eq):\s*(.+)$/;
function fill(el:HTMLElement,kind:string,text:string,doc:string,compile:Compile){
  const controller=new AbortController();
  let url="";
  el.className="ir-inline";
  el.textContent=text;
  function error(message:string){
    el.textContent="⚠";el.title=message;el.tabIndex=0;el.classList.add("ir-inline-error");
    el.onclick=()=>{el.textContent=el.textContent==="⚠"?message:"⚠";};
  }
  if(kind==="eq"){
    const n=labelled(doc).get(text);
    if(n)el.textContent="("+n+")";else error("Unknown equation "+text);
  }else{
    compile(text,controller.signal).then(([svg])=>{
      if(controller.signal.aborted)return;
      const img=el.ownerDocument.createElement("img");
      img.alt=text;
      img.src=url=URL.createObjectURL(new Blob([svg],{type:"image/svg+xml"}));
      el.replaceChildren(img);
    }).catch(e=>{if(!controller.signal.aborted)error(e.message);});
  }
  return ()=>{controller.abort();if(url)URL.revokeObjectURL(url);};
}

export function installInline(plugin:Plugin,compile:Compile){
  class Inline extends WidgetType{
    close?:()=>void;
    constructor(readonly kind:string,readonly source:string,readonly doc:string){super();}
    eq(other:Inline){return this.kind===other.kind&&this.source===other.source&&this.doc===other.doc;}
    toDOM(view:EditorView){
      const span=view.dom.ownerDocument.createElement("span");
      this.close=fill(span,this.kind,this.source,this.doc,compile);
      return span;
    }
    ignoreEvent(){return false;}
    destroy(){this.close?.();}
  }
  function build(view:EditorView){
    if(!view.state.field(editorLivePreviewField,false))return Decoration.none;
    const ranges=[];
    const {doc,selection}=view.state;
    let fence="";
    for(let i=1;i<=doc.lines;i++){
      const line=doc.line(i);
      if(line.from>view.viewport.to)break;
      const open=/^ {0,3}(\x60{3,}|~{3,})/.exec(line.text);
      if(open){
        if(!fence)fence=open[1];
        else if(line.text.trim().startsWith(fence)&&!line.text.trim().replaceAll(fence[0],""))fence="";
        continue;
      }
      if(fence||line.to<view.viewport.from)continue;
      for(const m of line.text.matchAll(/(?<![\\\x60])\x60(typ|eq):\s*([^\x60]+)\x60(?!\x60)/g)){
        const from=line.from+m.index,to=from+m[0].length;
        if(selection.ranges.some(sel=>sel.from<=to && sel.to>=from))continue;
        const widget=new Inline(m[1],m[2],m[1]==="eq"?doc.toString():"");
        ranges.push(Decoration.replace({widget}).range(from,to));
      }
    }
    return Decoration.set(ranges);
  }
  plugin.registerEditorExtension(ViewPlugin.fromClass(class{
    decorations;
    constructor(view:EditorView){this.decorations=build(view);}
    update(u:ViewUpdate){if(u.docChanged||u.viewportChanged||u.selectionSet||u.state.field(editorLivePreviewField,false)!==u.startState.field(editorLivePreviewField,false))this.decorations=build(u.view);}
  },{decorations:v=>v.decorations}));
  plugin.registerMarkdownPostProcessor(async(el,ctx)=>{
    for(const code of el.querySelectorAll("code")){
      if(code.closest("pre"))continue;
      const match=markers.exec(code.textContent??"");
      if(!match)continue;
      const file=plugin.app.vault.getFileByPath(ctx.sourcePath);
      const doc=match[1]==="eq"&&file?await plugin.app.vault.cachedRead(file):"";
      const span=el.ownerDocument.createElement("span");
      code.replaceWith(span);
      const child=new MarkdownRenderChild(span);
      ctx.addChild(child);
      child.register(fill(span,match[1],match[2],doc,compile));
    }
  });
}
