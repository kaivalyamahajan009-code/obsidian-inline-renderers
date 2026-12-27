// Exercise the installed desktop executable against an isolated throwaway vault.
import { chromium } from "playwright-core";
import {spawn} from "node:child_process";
import {mkdir,writeFile,copyFile,cp,readFile,rm} from "node:fs/promises";
import {join,resolve} from "node:path";
import assert from "node:assert/strict";

const base=resolve(".test-vault");
const profile=join(base,"profile-"+Date.now()),vault=join(profile,"Vault"),user=join(profile,"obsidian"),cfg=join(vault,".obsidian");
const exe=process.env.OBSIDIAN_EXE || join(process.env.LOCALAPPDATA,"Programs","Obsidian","Obsidian.exe");
for(const dir of [cfg,user])await mkdir(dir,{recursive:true});
await cp("dist",join(cfg,"plugins","inline-renderers"),{recursive:true});
await copyFile("Examples.md",join(vault,"Examples.md"));
await writeFile(join(vault,"Test.md"),"# Gradient clipping\n\nA gradient with components **3** and **4** has length **5**.\n\n```python\nprint(3+4)\n```\n\n```csv\nx,y\n3,4\n```\n\n```json\n{broken\n```\n\nA normal paragraph.\n");
await writeFile(join(cfg,"community-plugins.json"),'["inline-renderers"]');
await writeFile(join(cfg,"app.json"),'{"livePreview":true}');
await writeFile(join(user,"obsidian.json"),JSON.stringify({vaults:{"660122bb76133111":{path:vault,ts:Date.now(),open:true}},disableUpdate:true}));
await rm(join(user,"DevToolsActivePort"),{force:true});
const proc=spawn(exe,["--user-data-dir="+user,"--remote-debugging-port=0","--remote-debugging-address=127.0.0.1","--no-first-run","--window-position=-3000,-3000","--disable-background-networking"],{
  windowsHide:true,env:{...process.env,APPDATA:profile},stdio:"ignore"
});
let browser;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
try {
  let port;
  for(let i=0;i<120 && !port;i++){
    await delay(250);
    try{port=Number((await readFile(join(user,"DevToolsActivePort"),"utf8")).split("\n")[0]);}catch{}
    if(proc.exitCode!=null)break;
  }
  if(!port)throw Error("No test profile debugging port. Exit "+proc.exitCode);
  browser=await chromium.connectOverCDP("http://127.0.0.1:"+port);
  const pages=()=>browser.contexts().flatMap(c=>c.pages());
  for(let i=0;i<80 && !pages().some(p=>p.url().includes("index.html"));i++)await delay(250);
  console.log("Windows",pages().map(p=>p.url()));
  const page=pages().find(p=>p.url().includes("index.html"))??pages()[0];
  page.setDefaultTimeout(45000);
  page.on("pageerror",e=>console.error(e.message.slice(0,240)));
  page.on("console",m=>{if(m.type()==="error"||m.type()==="warning") console.log(m.text().slice(0,240));});
  await page.waitForFunction(()=>!!window.app?.vault?.adapter);
  assert.equal(await page.evaluate(()=>app.vault.adapter.getBasePath()),vault);
  await page.waitForFunction(()=>window.app?.workspace?.layoutReady);
  const trust=page.getByText("Trust author and enable plugins",{exact:true});
  await trust.waitFor({timeout:15000}).catch(()=>{});
  if(await trust.isVisible()){await trust.click();await delay(2000);}
  await page.waitForFunction(()=>!!window.app?.plugins?.plugins?.["inline-renderers"],null,{timeout:22000}).catch(()=>{});
  await page.waitForFunction(()=>window.app?.workspace?.layoutReady);
  console.log("loaded",await page.evaluate(()=>Object.keys(app.plugins.plugins)));
  await page.evaluate(async()=>{
    if(!app.plugins.plugins["inline-renderers"])await app.plugins.enablePlugin("inline-renderers");
    await app.workspace.getLeaf().openFile(app.vault.getFileByPath("Test.md"));
  });
  await delay(1000);
  await page.screenshot({path:".generated/desktop.png"});
  await page.locator(".ir-error:visible").first().hover();
  await page.waitForSelector(".ir-diagnostic:visible");
  await page.locator(".ir-error:visible").first().click();
  await page.mouse.move(5,5);
  assert.equal(await page.locator(".ir-diagnostic:visible").count(),1);
  await page.keyboard.press("Escape");
  await page.locator(".ir-run:visible").first().click();
  let confirm;
  for(let i=0;i<60&&!confirm;i++){
    for(const popup of pages()){
      const btn=popup.locator(".ir-confirm .mod-cta");
      if(await btn.isVisible().catch(()=>false))confirm=btn;
    }
    if(!confirm)await delay(200);
  }
  assert.ok(confirm,"Native execution must require explicit confirmation");
  await confirm.click();
  await page.waitForSelector(".ir-output .ir-text:visible",{timeout:30000});
  assert.equal((await page.locator(".ir-output .ir-text:visible").first().textContent()).trim(),"7");
  console.log("Diagnostics and Python OK");
  await page.evaluate(()=>{
    const view=app.workspace.getMostRecentLeaf().view;
    view.editor.setValue("Control\n\n```js\nconsole.log(42)\n```\n\n");
    view.editor.setCursor({line:3,ch:7});
    view.editor.focus();
  });
  await delay(500);
  await page.keyboard.press("Shift+Enter");
  await page.waitForSelector(".ir-web-console-line");
  assert.equal(await page.locator(".ir-web-console-line").first().textContent(),"42");
  await page.evaluate(()=>{
    const view=app.workspace.getMostRecentLeaf().view;
    view.editor.setValue("Paste sample\n\n");view.editor.setCursor({line:2,ch:0});view.editor.focus();
    const dt=new DataTransfer();
    dt.setData("text/plain","<svg viewBox='0 0 10 10'><circle cx='5' cy='5' r='4'/></svg>");
    document.activeElement.dispatchEvent(new ClipboardEvent("paste",{clipboardData:dt,cancelable:true,bubbles:true}));
  });
  await page.waitForSelector(".block-language-svg .ir-web-frame");
  console.log("Shift+Enter and SVG paste OK");
  await page.evaluate(async()=>{
    const leaf=app.workspace.getMostRecentLeaf();
    const file=await app.vault.create("Bridge.md","Web\n\n```tsx\nexport default function App(){return <button>Mounted</button>}\n```\n\n```html-live\n<button onclick='this.innerText=123'>Run</button>\n```\n\n```js\nthrow Error('sample failure')\n```\n");
    await leaf.openFile(file);
  });
  await page.waitForSelector(".block-language-tsx .ir-run");
  for(const play of await page.locator(".ir-run:visible").all())await play.click();
  await page.frameLocator(".block-language-tsx iframe").getByText("Mounted").waitFor();
  const control=page.frameLocator(".block-language-html-live iframe").locator("button");
  await control.click();
  assert.equal(await control.innerText(),"123");
  await page.waitForFunction(()=>[...document.querySelectorAll(".ir-diagnostic")].some(el=>el.textContent.includes("sample failure")));
  console.log("Interactive HTML, React and runtime error OK");
  await page.evaluate(async()=>{
    const leaf=app.workspace.getMostRecentLeaf();
    await app.vault.create("triangle.obj","v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3");
    const file=await app.vault.create("Model.md","Model\n\n```model\ntriangle.obj\n```\n\n```ipynb\n{\"nbformat\":4,\"cells\":[{\"cell_type\":\"code\",\"source\":\"print(3)\",\"outputs\":[{\"output_type\":\"stream\",\"text\":\"3\"}]}]}\n```\n");
    await leaf.openFile(file);
  });
  await page.waitForSelector("canvas.ir-model");
  await page.waitForSelector(".ir-saved .ir-text");
  assert.equal(await page.locator(".ir-saved .ir-text").first().textContent(),"3");
  console.log("Model and notebook OK");
  const check=async(lang,code,selector,run=false)=>{
    await page.evaluate(({lang,code})=>{
      const ed=app.workspace.getMostRecentLeaf().view.editor;
      ed.setValue("Example\n\n~~~"+lang+"\n"+code+"\n~~~\n\n");
      ed.setCursor({line:0,ch:0});
    },{lang,code});
    const block=page.locator(".block-language-"+lang).first();
    await block.waitFor();
    if(run)await block.locator(".ir-run").click();
    await block.locator(selector+",.ir-error:visible").first().waitFor({timeout:35000});
    const error=await block.locator(".ir-error").first().evaluate(el=>document.getElementById(el.getAttribute("aria-describedby"))?.textContent);
    console.log(lang,error||"OK");
    if(error)failed.push(lang);
  };
  const failed=[];
  await check("asciidoc","= Demo\n\n*Bold*","iframe");
  await check("rst","Title\n=====\n\n**Bold**","iframe");
  await check("quarto","---\ntitle: Demo\n---\nTest","iframe");
  await check("mdx","# Hello {2+3}","iframe",true);
  await delay(500);
  console.log("MDX content",await Promise.all(page.frames().slice(1).map(f=>f.locator("body").innerText({timeout:2000}).catch(()=>"-"))));
  await check("jsxgraph","board.create('functiongraph',[x=>x*x]);","iframe",true);
  await delay(700);
  console.log("Board",await page.evaluate(()=>[...document.querySelectorAll(".ir-diagnostic")].map(e=>e.textContent)),await Promise.all(page.frames().slice(1).map(f=>f.locator("svg").count())));
  assert.equal(await page.locator(".block-language-jsxgraph .ir-web-console-line").count(),0,"JSXGraph curves must compile");
  await check("excalidraw",JSON.stringify({type:"excalidraw",version:2,elements:[{type:"rectangle",id:"a",x:0,y:0,width:140,height:50,strokeWidth:1,angle:0,strokeColor:"#111111",backgroundColor:"transparent",fillStyle:"solid",roughness:1,opacity:100,seed:1,groupIds:[],boundElements:[]}]}),"img");
  await check("mathlive","x^2","math-field");
  await page.evaluate(()=>{
    const field=document.querySelector(".ir-field math-field");
    field.value="z+1";field.dispatchEvent(new Event("input",{bubbles:true}));
  });
  await page.locator(".ir-field button").first().click();
  await page.waitForFunction(()=>app.workspace.getMostRecentLeaf().view.editor.getValue()==="Example\n\n~~~mathlive\nz+1\n~~~\n\n",null,{timeout:8000});
  console.log("MathLive save OK");
  await check("latex","x=2\\label{test}",".ir-num");
  await page.evaluate(()=>{
    const ed=app.workspace.getMostRecentLeaf().view.editor;
    ed.setValue("Equation\n\nAn inline `typ: x^2` result.\n");ed.setCursor({line:0,ch:0});
  });
  await page.waitForSelector(".ir-inline img",{timeout:65000});
  console.log("Inline Typst OK");
  assert.deepEqual(failed,[]);
  await page.evaluate(async()=>{
    const leaf=app.workspace.getMostRecentLeaf();
    await leaf.setViewState({type:"markdown",state:{file:"Examples.md",mode:"preview"}});
  });
  await page.waitForFunction(()=>["typst","tikz","dot"].every(k=>[...document.querySelectorAll(".block-language-"+k+" img")].some(im=>im.naturalWidth)),null,{timeout:80000});
  assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll(".ir-diagnostic")].map(el=>el.textContent).filter(Boolean)),[]);
  console.log("Reading view, Typst, TikZ and Graphviz OK");
  await page.screenshot({path:".generated/reading.png"});
} finally {
  if(browser?.isConnected()) {
    await browser.newBrowserCDPSession().then(session=>session.send("Browser.close")).catch(()=>{});
    await browser.close();
    await delay(800);
  }
  if(proc.exitCode===null)proc.kill();
}
