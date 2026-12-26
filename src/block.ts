import { Modal, setIcon, type App } from "obsidian";

export type Job = (output: HTMLElement, signal: AbortSignal, fail: (err:unknown)=>void)=>Promise<void>;

export function element<K extends keyof HTMLElementTagNameMap>(parent:HTMLElement, tag:K, cls=""){
  const el=parent.ownerDocument.createElement(tag);
  if(cls) el.className=cls;
  return parent.appendChild(el);
}
function icon(host:HTMLElement,name:string,label:string) {
  const button=element(host,"button","ir-icon");
  button.type="button";
  describe(button,name,label);
  return button;
}
function describe(button:HTMLButtonElement,name:string,label:string){
  setIcon(button,name);
  button.setAttribute("aria-label",label);
  button.title=label;
}

export function showText(parent:HTMLElement,source:string){
  const pre=element(parent,"pre","ir-text");
  element(pre,"code").textContent=source;
  return pre;
}

function diagnostic(host:HTMLElement, lifetime:AbortSignal) {
  const button=icon(host,"circle-alert","Show error");
  button.classList.add("ir-error");
  button.removeAttribute("title");
  button.hidden=true;
  const doc=host.ownerDocument;
  const popup=element(doc.body,"pre","ir-diagnostic");
  popup.setAttribute("role","tooltip");
  popup.id="ir-"+crypto.randomUUID();
  button.setAttribute("aria-describedby",popup.id);
  popup.hidden=true;
  let pinned=false, timer:ReturnType<typeof setTimeout>|undefined;
  function hide(){
    clearTimeout(timer);
    pinned=false;
    button.setAttribute("aria-expanded","false");
    popup.hidden=true;
  }
  function open(){
    clearTimeout(timer);
    if(button.hidden || lifetime.aborted) return;
    const r=button.getBoundingClientRect();
    popup.hidden=false;
    const width=doc.documentElement.clientWidth,height=doc.documentElement.clientHeight;
    popup.style.left=Math.max(8,Math.min(width-popup.offsetWidth-8,r.right-popup.offsetWidth))+"px";
    popup.style.top=Math.max(8,r.bottom+popup.offsetHeight+6<height?r.bottom+4:r.top-popup.offsetHeight-4)+"px";
    button.setAttribute("aria-expanded","true");
  }
  function leave(){if(!pinned) timer=setTimeout(hide,180);}
  button.onmouseenter=button.onfocus=open;
  button.onmouseleave=button.onblur=leave;
  popup.onmouseenter=()=>clearTimeout(timer);
  popup.onmouseleave=leave;
  button.onclick=e=>{
    e.stopPropagation();
    if(pinned) hide();
    else {pinned=true;open();}
  };
  const outside=(e:Event)=>{
    const target=e.target as Node;
    if(!button.contains(target)&&!popup.contains(target)) hide();
  };
  const key=(e:KeyboardEvent)=>{if(e.key==="Escape") hide();};
  doc.addEventListener("pointerdown",outside,true);
  doc.addEventListener("keydown",key,true);
  doc.addEventListener("scroll",outside,true);
  lifetime.addEventListener("abort",()=>{
    hide();popup.remove();
    doc.removeEventListener("pointerdown",outside,true);
    doc.removeEventListener("keydown",key,true);
    doc.removeEventListener("scroll",outside,true);
  },{once:true});
  return (err?:unknown)=>{
    hide();
    const message=err instanceof Error?err.message:String(err??"");
    popup.textContent=message.slice(0,32768);
    button.hidden=!message;
  };
}

// The user's source is only ever inserted as text. Each attempt owns its output
// element so a slow, cancelled render cannot overwrite its replacement.
export function createBlock(app:App,parent:HTMLElement,source:string,lifetime:AbortSignal,
  options:{runLabel?:string;editable?:boolean;canExpand?:boolean}={}) {
  const box=element(parent,"div","ir-block");
  const tools=element(box,"div","ir-tools");
  const error=diagnostic(tools,lifetime);
  const runLabel=options.runLabel;
  const play=runLabel?icon(tools,"play",runLabel):null;
  play?.classList.add("ir-run");
  const input=showText(box,source);
  input.hidden=!play;
  let rendered=element(box,"div","ir-output");
  rendered.hidden=!!play;
  let current:AbortController|undefined;
  let busy=false, job:Job;
  let modal:Modal|undefined;
  const toggle=options.editable===false?null:icon(tools,"code-xml","View source");
  if(toggle) {
    toggle.hidden=!!play;
    toggle.onclick=e=>{
      e.stopPropagation();
      input.hidden=!input.hidden;
      rendered.hidden=!input.hidden;
      describe(toggle,input.hidden?"code-xml":"eye",input.hidden?"View source":"Show preview");
    };
  }
  function idle(){
    busy=false;
    box.removeAttribute("aria-busy");
    if(play && runLabel) describe(play,"play",runLabel);
  }
  function cancel(){
    current?.abort();
    idle();
  }
  lifetime.addEventListener("abort",()=>{modal?.close();cancel();},{once:true});
  async function start(){
    if(lifetime.aborted || !job) return;
    if(busy){cancel();return;}
    cancel();
    error();
    const request=current=new AbortController();
    const {signal}=request;
    const output=box.ownerDocument.createElement("div");
    output.className="ir-output";
    const fail=(err:unknown)=>{
      if(!signal.aborted) {
        error(err??"Render failed");
        if(!output.hasChildNodes()) {input.hidden=false; rendered.hidden=true;}
      }
    };
    busy=true;
    box.setAttribute("aria-busy","true");
    if(play) describe(play,"square","Stop");
    output.hidden=true;
    rendered.replaceWith(output);
    rendered=output;
    if(play) input.hidden=false;
    if(toggle) toggle.hidden=true;
    try {
      await job(output,signal,fail);
      if(signal.aborted) return;
      if(output.hasChildNodes()){
        output.hidden=false;
        input.hidden=true;
        if(toggle){toggle.hidden=false;describe(toggle,"code-xml","View source");}
      } else input.hidden=false;
    }catch(e){
      if(!signal.aborted){
        output.replaceChildren();
        fail(e);
      }
    }finally{
      if(current===request) idle();
    }
  }
  if(play) play.onclick=e=>{e.stopPropagation();void start();};
  box.addEventListener("keydown",event=>{
    if(play && event.shiftKey && event.key==="Enter" && !event.repeat && !event.defaultPrevented){
      event.preventDefault();event.stopPropagation();void start();
    }
  });
  if(play) box.tabIndex=0;
  if(options.canExpand!==false) box.ondblclick=e=>{
    if(input.hidden && rendered.contains(e.target as Node) && !modal &&
      !(e.target as Element).closest("button,a,summary,input,textarea,select,canvas") &&
      !box.ownerDocument.getSelection()?.toString()) {
      e.stopPropagation();
      const position=box.ownerDocument.createComment("preview");
      box.before(position);
      modal=new Modal(app);
      modal.modalEl.classList.add("ir-expanded");
      modal.onOpen=()=>{modal!.contentEl.append(box);};
      modal.onClose=()=>{position.replaceWith(box);modal=undefined;};
      modal.open();
    }
  };
  return {box,error,start,setJob(fn:Job){job=fn;if(!play) void start();}};
}
