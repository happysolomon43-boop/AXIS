import {readFile,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {parseArgs} from "node:util";

const here=new URL("./",import.meta.url);
export const fonts={
  literary:{em:30,target:64,lh:[1.55,1.60],indent:1.4},
  modern:{em:28,target:56,lh:[1.75,1.80],indent:0},
  warm:{em:34,target:72,lh:[1.62,1.67],indent:0},
};
export const sizes=[14,17,19,22,28],themes=["light","dark","sepia"],offsets=[-1,-0.5,0,0.5,1];
export const manuscriptParagraphs=source=>source.trim().split(/\n\s*\n/);
const sha=b=>createHash("sha256").update(b).digest("hex");

export function inspectLengths(lines,target) {
  if(!Number.isInteger(target)||target<1||lines.length<1||
     !lines.every(n=>Number.isInteger(n)&&n>0))throw new Error("invalid_measure");
  const n=lines.length,sum=lines.reduce((a,b)=>a+b,0),max=Math.max(...lines);
  return {mean:sum/n,max,fullLines:n,passes:sum*100>=n*target*96&&sum*100<=n*target*104&&max*100<=target*108};
}

export function validateBaseline(rows) {
  if(rows.length!==45)throw new Error("incomplete_measure");
  const keys=new Set();
  for(const item of rows){
    if(!Object.hasOwn(fonts,item.profile)||!sizes.includes(item.size)||!themes.includes(item.theme)||
      item.delta!==0||item.target!==fonts[item.profile].target)throw new Error("invalid_measure");
    const key=[item.profile,item.theme,item.size].join(":");
    if(keys.has(key)||typeof item.passes!=="boolean")throw new Error("invalid_measure");
    keys.add(key);
  }
  return rows.every(item=>item.passes===true);
}

function verifyFirst(assets){
  const p=spawnSync("python3",[fileURLToPath(new URL("verify.py",here)),"--assets",assets],{encoding:"utf8",maxBuffer:96*1024});
  if(p.status!==0){
    try{
      const report=JSON.parse(p.stderr);
      const code=["manifest_invalid","asset_missing","asset_mismatch","source_unavailable"].includes(report.error)?report.error:"asset_verification_failed";
      throw Object.assign(new Error(code),{logicalAsset:report.asset});
    }catch(err){
      if(err instanceof Error&&typeof err.logicalAsset!=="undefined")throw err;
      throw new Error("asset_verification_failed");
    }
  }
  const receipt=JSON.parse(p.stdout);
  if(receipt.status!=="verified"||receipt.assets?.length!==17)throw new Error("asset_verification_failed");
  return receipt;
}

export async function measureColumns(page,source){
  return page.evaluate(async({fonts,paras,sizes,themes,offsets})=>{
      const article=document.querySelector("article");
      const results=[];
      for(const [profile,cfg] of Object.entries(fonts)){
        article.replaceChildren(...paras.map(text=>Object.assign(document.createElement("p"),{textContent:text})));
        for(const size of sizes)for(const theme of themes){
          const dark=theme==="dark";
          const weight=dark&&profile!=="modern"?380:400;
          const admitted=await document.fonts.load(weight+" "+size+"px "+profile);
          if(admitted.length!==1||admitted[0].family!==profile||admitted[0].status!=="loaded")throw new Error("source_face_not_loaded");
          for(const delta of offsets){
            Object.assign(article.style,{width:(cfg.em+delta)+"em",fontFamily:profile,fontSize:size+"px",fontWeight:weight,
              letterSpacing:dark?".01em":"0",lineHeight:String(cfg.lh[dark?1:0]),fontOpticalSizing:"auto"});
            const lengths=[];
            for(const [i,p] of Array.from(article.children).entries()){
              p.style.textIndent=i>0?cfg.indent+"em":"0";
              const chars=p.firstChild,range=document.createRange(),rows=new Map();
              let start=0;
              for(const ch of chars.textContent){
                range.setStart(chars,start); range.setEnd(chars,start+ch.length); start+=ch.length;
                const rect=range.getClientRects()[0];
                if(!rect)continue;
                const center=Math.round((rect.top+rect.bottom)*8)/16;
                rows.set(center,(rows.get(center)||"")+ch);
              }
              lengths.push(...Array.from(rows.values()).slice(0,-1).map(s=>[...s.trim()].length));
            }
            results.push({profile,theme,size,em:cfg.em+delta,delta,target:cfg.target,lengths});
          }
        }
      }
      return results;
    },{fonts,paras:manuscriptParagraphs(source),sizes,themes,offsets});
}

async function measure(assets, browserModule){
  const receipt=verifyFirst(assets);
  if(!browserModule)throw new Error("browser_module_required");
  const manifest=JSON.parse(await readFile(new URL("sources.json",here),"utf8"));
  const sample=await readFile(new URL("golden.txt",here));
  if(sha(sample)!==receipt.fixture_sha256||manifest.revision!==receipt.revision)throw new Error("asset_verification_failed");
  const roleFonts={};
  let css="";
  for(const family of manifest.families){
    if(!(family.role in fonts))continue;
    const normal=family.faces.find(x=>family.role==="modern"?x.filename.endsWith("-Regular.ttf"):!x.filename.includes("-Italic"));
    const id=family.id+"/"+normal.filename;
    const font=await readFile(resolve(assets,id));
    if(sha(font)!==normal.sha256||receipt.assets.find(x=>x.asset===id)?.sha256!==normal.sha256)throw new Error("asset_verification_failed");
    const weight=normal.axes.wght?[normal.axes.wght[0],normal.axes.wght[2]].join(" "):"400";
    css+='@font-face{font-family:'+family.role+';src:url(data:font/ttf;base64,'+font.toString("base64")+') format(truetype);font-weight:'+weight+';font-display:swap}';
    roleFonts[family.role]={asset:id,sha256:normal.sha256};
  }
  if(Object.keys(roleFonts).length!==3)throw new Error("asset_verification_failed");
  const {chromium}=await import(pathToFileURL(resolve(browserModule)).href);
  const b=await chromium.launch({headless:true});
  let hostRequests=0;
  try{
    const page=await b.newPage({viewport:{width:1600,height:1100}});
    await page.route(/^https?:\/\//,async route=>{hostRequests++;await route.abort();});
    await page.setContent("<style>"+css+"body{margin:0}p{margin:0;white-space:pre-wrap;hyphens:none;text-wrap:pretty}</style><article></article>");
    const cases=await measureColumns(page,sample.toString("utf8"));
    if(hostRequests!==0)throw new Error("font_host_request");
    const summary=cases.map(({lengths,...row})=>({...row,...inspectLengths(lengths,row.target),font_sha256:roleFonts[row.profile].sha256}));
    const nominal=summary.filter(row=>row.delta===0);
    const eligible=validateBaseline(nominal);
    return {status:"measured", asset_kind:"verified-source-ttf",scope:"development qualification; no activation",
      chromium:await b.version(),source_revision:receipt.revision,fixture_sha256:receipt.fixture_sha256,
      font_host_requests:hostRequests,consumed_faces:roleFonts,activation_eligible:eligible,
      nominal_passed:nominal.filter(x=>x.passes).length,nominal_total:nominal.length,cases:summary};
  }finally{await b.close();}
}

async function main(){
  const {values}=parseArgs({options:{assets:{type:"string"},out:{type:"string"},strict:{type:"boolean",default:false}}});
  if(!values.assets||!values.out)throw new Error("usage_requires_assets_and_out");
  const report=await measure(resolve(values.assets),process.env.AXIS_BROWSER_MODULE);
  await writeFile(resolve(values.out),JSON.stringify(report,null,2)+"\n",{flag:"wx"});
  console.log(JSON.stringify({status:report.status,nominal_passed:report.nominal_passed,nominal_total:report.nominal_total,
    activation_eligible:report.activation_eligible,font_host_requests:report.font_host_requests}));
  if(values.strict&&!report.activation_eligible)process.exitCode=2;
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
  main().catch(err=>{ console.error(JSON.stringify({status:"refused",error:err.message.split("\n",1)[0],asset:err.logicalAsset??null})); process.exitCode=1; });
}
