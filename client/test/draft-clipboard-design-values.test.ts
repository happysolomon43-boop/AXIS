import {readFileSync} from "node:fs";
import {expect,test} from "vitest";
const themes=[
  {name:"Light",shell:"#ECEBE6",primary:"#1B1C1E",tertiary:"#62656A",severity:"#B42318",presence:"#B26F06",tint:"#F4DFB0"},
  {name:"Dark",shell:"#0B0C0E",primary:"#D9D6CD",tertiary:"#94938E",severity:"#F2766B",presence:"#F0B24A",tint:"#5A4520"},
  {name:"Sepia",shell:"#D8CAAD",primary:"#2B2418",tertiary:"#594F3D",severity:"#A31F14",presence:"#9A5C00",tint:"#E8C77A"},
];
const pages=[
  {profile:"Literary",pairs:[["#F8F8F6","#1E1F21"],["#17181A","#D4D0C6"],["#EDE3CE","#382F23"]]},
  {profile:"Modern",pairs:[["#FCFCFD","#17191C"],["#0F1113","#DDE0E3"],["#F0E6D6","#33291F"]]},
  {profile:"Warm",pairs:[["#FBF8F2","#2A2622"],["#1C1916","#E0D6C6"],["#E9DCC1","#2F261B"]]},
];
function contrast(a:string,b:string){
  function lum(hex:string){
    const [r,g,b]=[1,3,5].map(i=>{const c=parseInt(hex.slice(i,i+2),16)/255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;});
    return .2126*r+.7152*g+.0722*b;
  }
  const x=lum(a),y=lum(b);
  return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
}
test("DV24-1 all 27 unrounded colour ratios meet their floors",()=>{
  for(const [i,t] of themes.entries()){
    expect(contrast(t.tertiary,t.shell),t.name+" tertiary/shell").toBeGreaterThanOrEqual(3);
    expect(contrast(t.severity,t.shell),t.name+" Break/shell").toBeGreaterThanOrEqual(3);
    expect(contrast(t.primary,t.shell),t.name+" primary/shell").toBeGreaterThanOrEqual(7);
    for(const p of pages){
      const [paper,ink]=p.pairs[i]!;
      expect(contrast(ink,t.tint),p.profile+" "+t.name+" ink/selection").toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.presence,paper),p.profile+" "+t.name+" caret/paper").toBeGreaterThanOrEqual(3);
    }
  }
});
test("DV24 clipboard core contains no new presentation",()=>{
  const source=readFileSync(new URL("../src/editor/paragraphClipboard.ts",import.meta.url),"utf8");
  const stripped=source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,comment=>comment.replace(/[^\n]/g," "));
  const patterns=[/import\s+(?:[^;]*?from\s+)?['"][^'"]+\.css['"]/,/\bclassName\b/,/\bclassList\b/,/\.style\b/,/\bsetAttribute\s*\(/,/\bdataset\b/,/\baria-[a-z]/,/\brole\s*[=:]/,/\bcopy\s*[\[.]/,/\.animate\s*\(/,/keyframes/,/\btransition\b/,/scroll-?behavior/];
  for(const pattern of patterns){
    const match=pattern.exec(stripped);
    expect(match,pattern+" at line "+(match?stripped.slice(0,match.index).split("\n").length:"none")).toBeNull();
  }
});
