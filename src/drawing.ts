// Use the official scene exporter. Render the result as an image, never insert
// arbitrary SVG or embed HTML into the note.
export async function drawing(text:string):Promise<string>{
  const scene=JSON.parse(text);
  if(!Array.isArray(scene.elements)||!scene.elements.length)throw Error("Expected Excalidraw scene JSON with elements.");
  if(scene.elements.length>5000)throw Error("Scene exceeds 5000 elements.");
  const elements=scene.elements.filter((el:any)=>!el.isDeleted).map((el:any)=>{
    if(![el.x,el.y,el.width,el.height].every(Number.isFinite))throw Error("Invalid scene geometry.");
    return {...el,link:null};
  });
  const files=Object.fromEntries(Object.entries(scene.files??{}).filter(([,v]:[string,any])=>
    /^data:image\/(png|jpeg|webp|gif);base64,/.test(v?.dataURL)));
  const {exportScene}=await import("@excalidraw/utils");
  const svg=await exportScene({type:"svg",data:{elements,files,appState:{exportBackground:false,exportEmbedScene:false}}});
  return new XMLSerializer().serializeToString(svg);
}
