import { App, MarkdownView, setIcon } from "obsidian";
import { element } from "./block";
import { blockAt } from "./formats";
import { geogebraUrl } from "./math-tools";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { escapeInlineScript } from "./web-policy";

export function geogebra(out:HTMLElement,source:string){
  const url=geogebraUrl(source);
  const iframe=element(out,"iframe","ir-geogebra");
  iframe.sandbox.add("allow-scripts","allow-same-origin","allow-forms");
  iframe.referrerPolicy="no-referrer";
  iframe.title="GeoGebra";
  iframe.src=url;
}
export async function graphDocument(source:string,assets:string){
  const script=await readFile(join(assets,"jsxgraphcore.js"),"utf8");
  const css=await readFile(join(assets,"jsxgraph.css"),"utf8");
  return '<style>'+css+'</style><div id="box" class="jxgbox" style="width:100%;height:360px;border:none"></div>'+
    '<script>'+escapeInlineScript(script)+'</script><script>const board=JXG.JSXGraph.initBoard("box",{boundingbox:[-5,5,5,-5],axis:true,showCopyright:true,showNavigation:false});\n'+escapeInlineScript(source)+'</script>';
}

export async function mathField(app:App,out:HTMLElement,source:string,path:string,line:number|undefined,dir:string,fail:(e:unknown)=>void){
  // Only load the browser component if a note actually uses it.
  const {MathfieldElement}=await import("mathlive");
  if(!document.querySelector("math-field")){
    MathfieldElement.fontsDirectory=app.vault.adapter.getResourcePath(dir+"/fonts").split("?")[0];
    MathfieldElement.soundsDirectory=null;
  }
  const field=new MathfieldElement();
  field.value=source.trim();
  field.mathVirtualKeyboardPolicy="manual";
  const row=element(out,"div","ir-field");
  row.appendChild(field);
  const save=element(row,"button","ir-icon");
  setIcon(save,"check");
  save.title="Save equation to note";
  save.setAttribute("aria-label",save.title);
  save.hidden=true;
  field.addEventListener("input",()=>{save.hidden=field.value===source.trim();});
  save.onclick=async()=>{
    try{
      const file=app.vault.getFileByPath(path);
      if(!file||line===undefined)throw Error("Edit the original Markdown block to save this equation.");
      const value=field.value;
      if(/^\s*(?:\x60{3}|~{3})/m.test(value))throw Error("Invalid equation.");
      function locate(text:string){
        const block=blockAt(text.split(/\r?\n/),line!);
        if(!block||block.start!==line||block.language!=="mathlive"||block.source!==source)
          throw Error("The original block changed. Reopen the note before saving.");
        return block;
      }
      const view=app.workspace.getLeavesOfType("markdown").map(l=>l.view).find((v):v is MarkdownView=>v instanceof MarkdownView&&v.file===file&&v.getMode()==="source");
      if(view){
        const block=locate(view.editor.getValue());
        view.editor.replaceRange(value+"\n",{line:line+1,ch:0},{line:block.end,ch:0});
      }else await app.vault.process(file,text=>{
        const block=locate(text),rows=text.split(/\r?\n/);
        rows.splice(line+1,block.end-line-1,value);
        return rows.join(text.includes("\r\n")?"\r\n":"\n");
      });
      save.hidden=true;
    }catch(e){fail(e);}
  };
}
