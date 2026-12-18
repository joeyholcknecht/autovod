import {execFileSync} from "node:child_process";
import {dirname,join} from "node:path";
import {readFileSync,readdirSync,statSync,writeFileSync} from "node:fs";

const text = file => readFileSync(file, "utf8");
const rust = JSON.parse(execFileSync("cargo", [
  "metadata","--format-version","1","--locked","--offline",
  "--manifest-path","src-tauri/Cargo.toml","--filter-platform","x86_64-pc-windows-msvc",
],{encoding:"utf8",maxBuffer:32*1024*1024})).packages;
const extra = {
  "webview2-com":"webview2-com-MIT.txt",
  "webview2-com-sys":"webview2-com-MIT.txt",
  "webview2-com-macros":"webview2-com-macros-MIT.txt",
  "alloc-stdlib":"alloc-stdlib-BSD.txt",
  "tauri-plugin":"tauri-plugin-MIT.txt",
  "@tauri-apps/plugin-dialog":"tauri-plugin-MIT.txt",
};
const npm=Object.entries(JSON.parse(text("package-lock.json")).packages)
  .filter(([key,p])=>key&&!p.dev).map(([key])=>({...JSON.parse(text(join(key,"package.json"))),dir:key}));
const css=rust.find(p=>p.name==="cssparser");
const sections = new Map();
const index = ["autovod · Windows dependency notices", "Includes build dependencies. Source package URLs are provided for each version.",""];
for (const p of [...rust.filter(p=>p.source), ...npm]){
  const base=p.dir??dirname(p.manifest_path);
  const id=p.name+" "+p.version;
  const url=p.dir?"https://www.npmjs.com/package/"+p.name+"/v/"+p.version:
    "https://crates.io/api/v1/crates/"+p.name+"/"+p.version+"/download";
  index.push(id+" | "+p.license+" | "+url);
  const files=readdirSync(base).filter(n=>/^(license|licence|notice|copying|copyright|unlicense)([-._]|$)/i.test(n))
    .map(n=>join(base,n)).filter(file=>statSync(file).isFile());
  if(extra[p.name])files.push(join("scripts","notices",extra[p.name]));
  if(p.name==="selectors")files.push(join(dirname(css.manifest_path),"LICENSE"));
  if(!files.length || !p.license)throw Error("Review notices for "+id);
  for(const file of files){
    const body=text(file).trim().replaceAll("\r\n","\n");
    if(!body)continue;
    if(!sections.has(body))sections.set(body,new Set());
    sections.get(body).add(id);
  }
}
const output=index.join("\n")+"\n"+[...sections].map(([body,packages])=>
  "\n---\n"+[...packages].join(", ")+"\n\n"+body+"\n").join("");
writeFileSync(process.argv[2],output);
