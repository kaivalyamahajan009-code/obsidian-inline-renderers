import Papa from "papaparse";
import { parse } from "yaml";

export function parseData(kind:string,source:string):unknown {
  if(kind==="yaml") return parse(source,{maxAliasCount:30,uniqueKeys:true, schema:"core"});
  if(kind==="jsonl") return source.trim().split(/\r?\n/).map((line,i)=>{
    try {return JSON.parse(line);}
    catch {throw new Error("Invalid JSON on line "+(i+1));}
  });
  if(kind==="json") return JSON.parse(source);
  const result=Papa.parse<string[]>(source.trimEnd(),{
    delimiter:kind==="tsv"?"\t":",",skipEmptyLines:true
  });
  if(result.errors.length) throw new Error(result.errors[0].message);
  if(!result.data.length) throw new Error("No rows to display.");
  return result.data;
}

function table(host:HTMLElement, rows:string[][]) {
  const doc=host.ownerDocument;
  const [header,...body]=rows;
  const width=rows.reduce((max,row)=>Math.max(max,row.length),0);
  if(width>200) throw new Error("Preview supports up to 200 columns.");
  const wrap=host.appendChild(doc.createElement("div"));
  wrap.className="ir-scroll";
  const grid=wrap.appendChild(doc.createElement("table"));
  const head=grid.createTHead().insertRow();
  const data=grid.createTBody();
  const collator=new Intl.Collator(undefined,{numeric:true,sensitivity:"base"});
  let sortBy=-1, ascending=true, shown=0;
  const more=host.appendChild(doc.createElement("button"));
  more.className="ir-more";
  function appendRows(){
    const next=Math.min(shown+100,body.length);
    for(;shown<next;shown++){
      const row=data.insertRow();
      for(let col=0;col<width;col++) row.insertCell().textContent=body[shown][col]??"";
    }
    more.hidden=shown===body.length;
    more.textContent="Show more ("+(body.length-shown)+")";
  }
  more.onclick=appendRows;
  for(let col=0;col<width;col++) {
    const th=head.appendChild(doc.createElement("th"));
    const button=th.appendChild(doc.createElement("button"));
    button.textContent=header[col]||"Column "+(col+1);
    button.title="Sort by "+button.textContent;
    button.onclick=()=>{
      ascending=sortBy!==col || !ascending;
      if(sortBy!==-1) head.cells[sortBy].removeAttribute("aria-sort");
      sortBy=col;
      th.setAttribute("aria-sort",ascending?"ascending":"descending");
      body.sort((a,b)=>{
        const x=a[col]??"",y=b[col]??"";
        const delta=x.trim()&&y.trim()&&isFinite(+x)&&isFinite(+y)?+x-+y:collator.compare(x,y);
        return ascending?delta:-delta;
      });
      shown=0;
      data.replaceChildren();
      appendRows();
    };
  }
  appendRows();
}

function tree(host:HTMLElement,value:unknown,label:string,depth=0) {
  const doc=host.ownerDocument;
  if(value===null || typeof value!=="object" || depth>40) {
    const row=host.appendChild(doc.createElement("div"));
    row.textContent=label+(depth>40?"…":JSON.stringify(value));
    return;
  }
  const keys=Object.keys(value);
  const node=host.appendChild(doc.createElement("details"));
  const summary=node.appendChild(doc.createElement("summary"));
  summary.textContent=label+(Array.isArray(value)?"["+keys.length+"]":"{"+keys.length+"}");
  const children=node.appendChild(doc.createElement("div"));
  let shown=0;
  function expand(){
    const end=Math.min(keys.length,shown+80);
    for(;shown<end;shown++){
      const key=keys[shown];
      tree(children,(value as Record<string,unknown>)[key],key+": ",depth+1);
    }
    if(shown<keys.length) {
      const more=children.appendChild(doc.createElement("button"));
      more.className="ir-more"; more.textContent="Show more";
      more.onclick=()=>{more.remove();expand();};
    }
  }
  if(depth===0){node.open=true;expand();}
  else node.ontoggle=()=>{if(node.open && shown===0) expand();};
}
export function renderData(host:HTMLElement,kind:string,source:string){
  const value=parseData(kind,source);
  if(kind==="csv"||kind==="tsv") return table(host,value as string[][]);
  const container=host.appendChild(host.ownerDocument.createElement("div"));
  container.className="ir-tree";
  tree(container,value,"");
}
