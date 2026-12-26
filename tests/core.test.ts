import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { blockAt, detectRaw, fence, insideFence, languages, pastedBlock } from "../src/formats";
import { renderData,parseData } from "../src/data";
import { parseNotebook } from "../src/notebook";
import { loadModel } from "../src/models";
test("paste is conservative and handles nested fences",()=>{
  assert.equal(detectRaw(" <svg viewBox='0 0 1 1'></svg> "),"svg");
  assert.equal(detectRaw("print(1)"),undefined);
  assert.equal(detectRaw("Here is an <svg></svg>"),undefined);
  assert.equal(detectRaw('<html><script>alert(1)</script></html>'),"html");
  assert.equal(detectRaw('{"nbformat":4,"cells":[]}'),"ipynb");
  const note=fence("```python\n123\n```","md");
  assert.equal(blockAt(note.split("\n"),2)?.language,"markdown");
  assert.equal(insideFence(note),false);
  assert.equal(insideFence("~~~py\n#1\n"),true);
  assert.equal(languages.get("c++"),"cpp");
  assert.equal(blockAt(["~~~cpp","abc","~~~"],1)?.source,"abc");
  assert.equal(blockAt(["~~~py","foo","~~"],1),undefined);
  assert.equal(pastedBlock("~~~C++\nreturn 0;\n~~~"),"~~~cpp\nreturn 0;\n~~~");
  assert.equal(pastedBlock("~~~mermaid\ngraph LR\n~~~"),"~~~mermaid-live\ngraph LR\n~~~");
  assert.equal(pastedBlock("~~~js\nf()"),undefined);
  assert.equal(pastedBlock("~~~js\nx\n~~~\ntext\n~~~js\ny\n~~~"),undefined);
});
test("table parses quoted commas, sorts numbers and never injects markup",()=>{
  const host=new JSDOM().window.document.body;
  renderData(host,"csv",'x,y\n10,"a,b"\n-2,<img src=x>');
  assert.equal(host.querySelector("img"),null);
  assert.equal(host.querySelectorAll("td")[1].textContent,"a,b");
  host.querySelector("button")!.click();
  assert.equal(host.querySelector("td")!.textContent,"-2");
  assert.throws(()=>parseData("json","{"));
  assert.throws(()=>parseData("csv",'hello,"world'));
  assert.throws(()=>parseData("jsonl","{}\n{"),/line 2/);
  assert.deepEqual(parseData("yaml","x: 1"),{x:1});
});
test("notebook validates v4 and respects kernel",()=>{
  const nb=parseNotebook('{"nbformat":4,"metadata":{"kernelspec":{"language":"R"}},"cells":[{"cell_type":"code","source":["1","+2"]}]}');
  assert.equal(nb.python,false);
  assert.equal(nb.cells[0].source,"1+2");
  assert.throws(()=>parseNotebook("{}"));
});
test("OBJ loader uses real geometry and GLTF rejects external assets",async()=>{
  const buf=(s:string)=>new TextEncoder().encode(s).buffer as ArrayBuffer;
  const mesh=await loadModel("obj",buf("v 0 0 0\nv 1 0 0\nv 1 1 0\nf 1 2 3"));
  assert.equal(mesh.children.length,1);
  await assert.rejects(loadModel("gltf",buf(JSON.stringify({
    asset:{version:"2.0"}, scene:0, scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0}}]}],
    accessors:[{bufferView:0,componentType:5126,type:"VEC3",count:3,min:[0,0,0],max:[1,1,1]}],
    bufferViews:[{buffer:0,byteLength:36}],buffers:[{uri:"https://example.invalid/mesh.bin",byteLength:36}]
  }))),/embedded/);
});
