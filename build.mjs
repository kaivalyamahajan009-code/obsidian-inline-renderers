import {build} from "esbuild";
import {mkdir,copyFile,readFile,writeFile,readdir,cp} from "node:fs/promises";
import {buildWebRuntime} from "./web-build.mjs";
import {buildTypesetAssets} from "./typeset-build.mjs";
await mkdir("dist",{recursive:true});
await buildWebRuntime();
await cp("node_modules/mathlive/fonts","dist/fonts",{recursive:true});
for(const name of ["jsxgraphcore.js","jsxgraph.css"])await copyFile("node_modules/jsxgraph/distrib/"+name,"dist/"+name);
await buildTypesetAssets();
const {metafile}=await build({
  entryPoints:["src/main.ts"], platform:"node",format:"cjs",bundle:true,
  outfile:"dist/main.js",target:"es2022",minify:true,metafile:true,
  external:["obsidian","electron","@codemirror/*","@lezer/*"],
  alias:{"mathlive":"./node_modules/mathlive/mathlive.mjs","@asciidoctor/core":"./node_modules/@asciidoctor/core/dist/browser/asciidoctor.js"},
  plugins:[{name:"mathlive-obsidian",setup(api){
    // Obsidian loads the bundle via eval, so there is no script element or
    // file URL to discover. Fonts use the vault resource URL set in interact.ts.
    api.onLoad({filter:/[\\/]mathlive\.mjs$/},async ({path})=>({
      contents:(await readFile(path,"utf8")).replace("|| getFileUrl();","|| globalThis.location.href;"),loader:"js"
    }));
  }}],
  define:{"process.env.NODE_ENV":'"production"'}, legalComments:"eof"
});
for(const file of ["manifest.json","styles.css"]) await copyFile(file,"dist/"+file);
const packages=new Set(["react","react-dom","scheduler","jsxgraph","mathlive","@excalidraw/utils"]);
for(const input of Object.keys(metafile.inputs)){
  const name=input.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1];
  if(name)packages.add(name);
}
const notices=[];
for(const name of Array.from(packages).sort()){
  const dir="node_modules/"+name;
  const license=(await readdir(dir)).find(n=>/^licen[cs]e(\.md|\.txt|\.MIT)?$/i.test(n));
  if(license) notices.push(name+"\n"+await readFile(dir+"/"+license,"utf8"));
}
await writeFile("dist/THIRD-PARTY.txt",notices.join("\n\n"));
console.log("Built dist/main.js with "+packages.size+" bundled packages.");
