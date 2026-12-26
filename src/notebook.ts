export function lines(value:unknown):string {
  if(typeof value==="string") return value;
  if(Array.isArray(value) && value.every(s=>typeof s==="string")) return value.join("");
  throw new Error("Expected a string or an array of lines.");
}
export interface Output {
  output_type:string;
  data?:Record<string,string|string[]>;
  traceback?:string[];
  evalue?:string;
  text?:string|string[];
}
export interface Cell {type:string;source:string;outputs:Output[]}
export function parseNotebook(raw:string){
  const nb=JSON.parse(raw);
  if(nb?.nbformat!==4 || !Array.isArray(nb.cells)) throw new Error("Expected a Jupyter v4 notebook.");
  const kernel=String(nb.metadata?.kernelspec?.language??nb.metadata?.language_info?.name??nb.metadata?.kernelspec?.name??"").toLowerCase();
  if(nb.cells.length>500) throw new Error("Preview supports up to 500 notebook cells.");
  const cells:Cell[]=nb.cells.map((cell:{cell_type:string;source:unknown;outputs?:Output[]})=>({
    type:cell.cell_type,source:lines(cell.source),outputs:Array.isArray(cell.outputs)?cell.outputs:[]
  }));
  return {cells,python:!kernel||/^python(?:[0-9.]+)?$/.test(kernel)};
}
