import {test} from "node:test";
import assert from "node:assert/strict";
import {equation,labelled,tikzSource,geogebraUrl,quartoMarkdown,sympyProgram} from "../src/math-tools";
import {typeset,disposeTypesetWorkers} from "../src/typeset";
import {runNative} from "../src/native";
import {documentHtml,mdx} from "../src/documents";
import {resolve} from "node:path";
import {existsSync} from "node:fs";
const signal=new AbortController().signal;

test("labels and aligned derivations",()=>{
  const map=labelled("~~~latex\nx=2\\label{a}\n~~~\n~~~tex\ny=4\\label{b}\n~~~");
  const e=equation("x &= 2 \\\\ y &= \\eqref{a}\\label{b}",map,"");
  assert.equal(e.number,2);assert.match(e.formula,/aligned/);assert.match(e.formula,/\(1\)/);
  assert.throws(()=>geogebraUrl("https://example.invalid"));
  assert.match(geogebraUrl("https://www.geogebra.org/m/abcd1234"),/iframe\/id\/abcd1234/);
  assert.match(quartoMarkdown("---\ntitle: Test\n---\n::: {.callout-note}\nBody\n:::"),/# Test/);
});
test("document conversions",async t=>{
  assert.match(await documentHtml("asciidoc","= Example\n\n*Bold*",signal,{}),/<strong>Bold/);
  assert.match(await mdx("# Hello {1+1}"),/MDXContent/);
  const pandoc=process.env.LOCALAPPDATA?resolve(process.env.LOCALAPPDATA,"InlineRenderers/pandoc.exe"):resolve(".generated/pandoc/pypandoc/files/pandoc.exe");
  if(!existsSync(pandoc))return t.skip("no test Pandoc");
  assert.match(await documentHtml("rst","Heading\n=======\n\n**Text**",signal,{pandoc}),/<strong>Text/);
  assert.match(await documentHtml("quarto","---\ntitle: Example\n---\n\nBody",signal,{pandoc}),/Example/);
});
test("SymPy differentiates and returns TeX",async()=>{
  const res=await runNative("python",sympyProgram("diff(x**3,x)"),signal,{});
  assert.match(res.text,/__IR_LATEX__3 x\^\{2\}/);
});
test("local Typst imports, plots and circuits",async()=>{
  const dist=resolve("dist");
  try{
    const pkg={"@local/tools:1.0.0":"#let twice(x) = x * 2"};
    for(const [name,source] of [
      ["typst",'#import "@local/tools:1.0.0": twice\n#twice(5)'],
      ["pgfplots","\\addplot coordinates {(0,0) (1,1)};"],
      ["circuitikz","\\draw (0,0) to[R] (3,0);"]
    ]){
      const [svg]=await typeset(name==="typst"?name:"tikz",name==="typst"?source:tikzSource(name,source,""),signal,dist,pkg);
      assert.match(svg,/<svg/);
    }
  }finally{disposeTypesetWorkers();}
});
