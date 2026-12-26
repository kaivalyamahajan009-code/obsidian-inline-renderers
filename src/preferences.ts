import { App, Modal, PluginSettingTab, Setting } from "obsidian";
import type InlineRenderers from "./main";
import { showText } from "./block";

export class Preferences extends PluginSettingTab {
  constructor(app:App,private owner:InlineRenderers) {super(app,owner);}
  display(){
    const {containerEl:el,owner}=this;
    el.empty();
    new Setting(el).setName("Recognize pasted documents")
      .setDesc("On a blank line, wrap complete SVG, HTML, TikZ and Jupyter documents in preview blocks.")
      .addToggle(toggle=>toggle.setValue(owner.options.detect).onChange(async value=>{
        owner.options.detect=value; await owner.saveData(owner.options);
      }));
    new Setting(el).setName("Reusable math definitions").setHeading();
    for(const [key,name,description] of [
      ["typst","Typst preamble","Definitions and imports for blocks and inline equations."],
      ["packages","Typst packages","JSON object mapping versioned package names to single-file Typst source."],
      ["tikz","TikZ preamble","Shared commands, libraries and reusable styles."],
      ["latex","MathJax macros","TeX definitions for equations and SymPy results."]
    ] as const){
      new Setting(el).setName(name).setDesc(description).addTextArea(input=>{
        input.inputEl.rows=4;
        input.inputEl.spellcheck=false;
        input.setValue(owner.options[key]).onChange(async v=>{
          owner.options[key]=v;await owner.saveData(owner.options);
        });
      });
    }
    new Setting(el).setName("Local runtimes").setHeading();
    for(const [key,label,placeholder] of [
      ["python","Python","python"],["julia","Julia","julia"],["cpp","C++ compiler","g++"],["c","C compiler","gcc"],
      ["pandoc","Pandoc","pandoc"],["quarto","Quarto CLI","quarto"]
    ]){
      new Setting(el).setName(label).setDesc("Executable name or full path without arguments.")
        .addText(input=>input.setPlaceholder(placeholder).setValue(owner.options.paths[key]??"").onChange(async value=>{
          owner.options.paths[key]=value.trim();await owner.saveData(owner.options);
        }));
    }
  }
}

export function confirmNative(app:App,source:string,signal:AbortSignal,notebook=false){
  return new Promise<boolean>(resolve=>{
    if(signal.aborted) return resolve(false);
    const modal=new Modal(app);
    const abort=()=>modal.close();
    modal.onOpen=()=>{
      modal.setTitle(notebook?"Run all code through this cell?":"Run on this computer?");
      modal.contentEl.classList.add("ir-confirm");
      modal.contentEl.createEl("p",{text:"This code can read and change files and access the network. Run only code you trust."});
      showText(modal.contentEl,source);
      new Setting(modal.contentEl)
        .addButton(b=>b.setButtonText("Cancel").onClick(()=>modal.close()))
        .addButton(b=>b.setButtonText("Run").setCta().onClick(()=>{resolve(true);modal.close();}));
    };
    modal.onClose=()=>{signal.removeEventListener("abort",abort);resolve(false);};
    signal.addEventListener("abort",abort,{once:true});
    modal.open();
  });
}
