/* Browser proof renderer. Artwork never leaves the browser. The local Chromium
 * engine remains the reference for production until a browser proof is approved. */
const enc = new TextEncoder();
const mm = 72 / 25.4;
const screenCSS = `
html,body{margin:0!important;padding:0!important;display:block!important;overflow:hidden!important;background:white!important}
body{height:auto!important}
#print-safe-root{display:block;position:absolute;inset:0 auto auto 0;isolation:isolate}
#print-safe-root .print-page{display:block;box-shadow:none!important;isolation:isolate}
#print-safe-root .sheet{box-shadow:none!important;isolation:isolate}
#print-safe-root .element{outline:none!important}
#print-safe-root .resize-corner,#print-safe-root .multi-outline,#print-safe-root .snap-guide{display:none!important}
#print-safe-root .rat-window header{display:flex!important}
#print-safe-root .element[data-type=stripH] .modular-cell,#print-safe-root .element[data-type=stripV] .modular-cell{border-color:transparent!important}
`;
const assetRE = /__ASAP_ASSET_(\d+)__/g;
const xmlNS = 'http://www.w3.org/1999/xhtml';
const toData = blob => new Promise((resolve,reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(new Error('Cannot embed raster or font asset'));
  reader.readAsDataURL(blob);
});
async function replaceAsync(s,re,fn) {
  const matches = [...s.matchAll(re)];
  let out = '', pos = 0;
  for (const m of matches) { out += s.slice(pos,m.index) + await fn(m); pos=m.index+m[0].length; }
  return out+s.slice(pos);
}
async function fetchBlob(url) {
  const res = await fetch(url,{mode:'cors',credentials:'omit'});
  if(!res.ok) throw Error('Cannot load print asset: '+new URL(url).hostname);
  return res.blob();
}
export async function unpackPrintJob(payload) {
  const header = new Uint8Array(await payload.slice(0,15).arrayBuffer());
  if (new TextDecoder().decode(header.slice(0,11))!=='ASAPPRINT2\n') throw Error('Invalid print job');
  const len=new DataView(header.buffer).getUint32(11);
  if (!len || len>32*1024*1024) throw Error('Invalid print manifest');
  const manifest=JSON.parse(await payload.slice(15,15+len).text());
  let offset=15+len;
  const assets=manifest.assets.map(a=>{
    if(!Number.isSafeInteger(a.size)||a.size<=0) throw Error('Invalid print asset size');
    const blob=payload.slice(offset,offset+a.size,a.type); offset+=a.size; return blob;
  });
  if(offset!==payload.size) throw Error('Incomplete print job');
  return {manifest,assets};
}
export function geometry(w,h,b,dpi=300) {
  if(![w,h,b].every(Number.isFinite)||b<0||b>10||Math.abs(w-210-2*b)>.01||Math.abs(h-297-2*b)>.01)throw Error('Invalid page size');
  return {w,h,b,dpi,W:Math.round(w*dpi/25.4),H:Math.round(h*dpi/25.4),cw:w*96/25.4,ch:h*96/25.4};
}
async function fontCSS(stylesheets,required) {
  const results=[];
  for(const url of stylesheets) {
    if(new URL(url).hostname!=='fonts.googleapis.com') throw Error('Unsupported font stylesheet');
    const res=await fetch(url,{mode:'cors',credentials:'omit'});
    if(!res.ok)throw Error('Google fonts unavailable for export');
    const css=await res.text();
    // Only the families used in the page; keep unicode ranges intact.
    const blocks=css.match(/@font-face\s*\{[^}]*\}/g)||[];
    for (const block of blocks) {
      const family=block.match(/font-family:\s*['"]?([^;'"]+)/)?.[1]?.trim();
      if(!required.has(family))continue;
      results.push(await replaceAsync(block,/url\(\s*(['"]?)(https:\/\/fonts\.gstatic\.com\/[^)'"]+)\1\s*\)/g,async m=>'url("'+await toData(await fetchBlob(m[2]))+'")'));
    }
  }
  for(const family of required) {
    if(!results.some(s=>s.includes("'"+family+"'")||s.includes('"'+family+'"')||s.includes('font-family: '+family+';'))) throw Error('Font not embedded: '+family);
  }
  return results.join('\n');
}
function decodeImage(url) {
  return new Promise((resolve,reject)=>{
    const im=new Image();
    im.onload=()=>resolve(im);im.onerror=()=>reject(Error('Browser cannot rasterize the print composition'));
    im.src=url;
  });
}
async function drawSVG(markup,css,g) {
  const doc=document.implementation.createHTMLDocument('');
  const root=doc.createElement('main'); root.id='print-safe-root';
  root.innerHTML=markup;
  if(root.children.length!==1||!root.firstElementChild.classList.contains('print-page'))throw Error('Invalid print page');
  const wrap=doc.createElementNS(xmlNS,'div');
  wrap.style.cssText='position:relative;width:'+g.cw+'px;height:'+g.ch+'px;overflow:hidden;background:white;color:#111;font:16px Arial,Helvetica,sans-serif;';
  const style=doc.createElement('style');style.textContent=css+'\n'+screenCSS;
  wrap.append(style,root);
  // Remove editor-only interactive elements from the detached composition.
  if(wrap.querySelector('script,iframe,object,embed'))throw Error('Unexpected non-print element');
  const serialized=new XMLSerializer().serializeToString(wrap);
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+g.W+'" height="'+g.H+'" viewBox="0 0 '+g.cw+' '+g.ch+'" preserveAspectRatio="none"><foreignObject width="'+g.cw+'" height="'+g.ch+'">'+serialized+'</foreignObject></svg>';
  const svgBlob=new Blob([svg],{type:'image/svg+xml;charset=utf-8'});
  const url=URL.createObjectURL(svgBlob);
  const canvas=document.createElement('canvas');canvas.width=g.W;canvas.height=g.H;
  try {
    async function readPixels(src) {
      const img=await decodeImage(src);
      const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true,colorSpace:'srgb'});
      if(!ctx)throw Error('Canvas unavailable');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,g.W,g.H);ctx.drawImage(img,0,0,g.W,g.H);
      return ctx.getImageData(0,0,g.W,g.H);
    }
    try{return await readPixels(url);}catch(e){
      if(e.name!=='SecurityError')throw e;
      // Some browser versions restrict readback for SVG blob URLs, while
      // supporting the standard self-contained data-URL representation.
      // All assets are already embedded bytes fetched with CORS.
      canvas.width=g.W;canvas.height=g.H;
      return await readPixels(await toData(svgBlob));
    }
  }finally{URL.revokeObjectURL(url);canvas.width=canvas.height=1;}
}
export function mirrorRGB(rgba,g) {
  const {W,H,w,h,b}=g;
  const bx=Math.round(W*b/w),by=Math.round(H*b/h);
  if(2*bx>=W||2*by>=H)throw Error('Invalid bleed');
  const rgb=new Uint8Array(W*H*3);
  const reflect=(i,p,n)=>i<p?2*p-1-i:i>=n-p?2*(n-p)-1-i:i;
  for(let y=0,d=0;y<H;y++){
    const sy=reflect(y,by,H);
    for(let x=0;x<W;x++){
      const s=(sy*W+reflect(x,bx,W))*4;
      rgb[d++]=rgba[s];rgb[d++]=rgba[s+1];rgb[d++]=rgba[s+2];
    }
  }
  return rgb;
}
async function deflate(bytes) {
  if(typeof CompressionStream!=='function')throw Error('Browser compression unavailable; use recent Chrome');
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
}
function safeAscii(s){return String(s).replace(/[^\x20-\x7e]/g,' ').replace(/[()\\]/g,'\\$&');}
export class FlatPDF {
  constructor(g,icc=null,profile='') {
    this.g=g;this.icc=icc;this.profile=profile;this.parts=[enc.encode('%PDF-1.4\n'),new Uint8Array([37,226,227,207,211,10])];
    this.size=this.parts.reduce((n,b)=>n+b.length,0);this.offsets=[0];this.pages=[];
    this.next=3;
  }
  add(x){let a=typeof x==='string'?enc.encode(x):x;this.parts.push(a);this.size+=a.byteLength;}
  obj(id,dict,bytes=null){this.offsets[id]=this.size;this.add(id+' 0 obj\n'+dict);if(bytes){this.add('\nstream\n');this.add(bytes);this.add('\nendstream');}this.add('\nendobj\n');}
  async page(raw){
    const {W,H,w,h,b}=this.g, c=this.icc?4:3;
    if(raw.length!==W*H*c)throw Error('Unexpected pixel count');
    const z=await deflate(raw),img=this.next++,content=this.next++,id=this.next++;
    this.obj(img,'<< /Type /XObject /Subtype /Image /Width '+W+' /Height '+H+' /ColorSpace /Device'+(c===4?'CMYK':'RGB')+' /BitsPerComponent 8 /Filter /FlateDecode /Length '+z.length+' >>',z);
    const f=n=>(n*mm).toFixed(6);
    const command=enc.encode('q\n'+f(w)+' 0 0 '+f(h)+' 0 0 cm\n/Artwork Do\nQ\n');
    this.obj(content,'<< /Length '+command.length+' >>',command);
    const box='[0 0 '+f(w)+' '+f(h)+']',trim='['+f(b)+' '+f(b)+' '+f(w-b)+' '+f(h-b)+']';
    this.obj(id,'<< /Type /Page /Parent 2 0 R /MediaBox '+box+' /CropBox '+box+' /BleedBox '+box+' /TrimBox '+trim+' /Resources << /XObject << /Artwork '+img+' 0 R >> >> /Contents '+content+' 0 R >>');
    this.pages.push(id);
  }
  finish(){
    if(!this.pages.length)throw Error('No pages rendered');
    let oi='';
    if(this.icc){
      const p=this.next++,i=this.next++;
      this.obj(p,'<< /N 4 /Length '+this.icc.length+' >>',this.icc);
      this.obj(i,'<< /Type /OutputIntent /S /GTS_PDFX /OutputConditionIdentifier ('+safeAscii(this.profile)+') /DestOutputProfile '+p+' 0 R >>');
      oi=' /OutputIntents ['+i+' 0 R]';
    }
    this.obj(1,'<< /Type /Catalog /Pages 2 0 R'+oi+' >>');
    this.obj(2,'<< /Type /Pages /Count '+this.pages.length+' /Kids ['+this.pages.map(i=>i+' 0 R').join(' ')+'] >>');
    const xref=this.size;
    this.add('xref\n0 '+this.next+'\n0000000000 65535 f \n');
    for(let i=1;i<this.next;i++)this.add(String(this.offsets[i]).padStart(10,'0')+' 00000 n \n');
    this.add('trailer\n<< /Size '+this.next+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
    return new Blob(this.parts,{type:'application/pdf'});
  }
}
export async function colorTransform(icc) {
  if(!icc)return {name:'RGB',convert:a=>a,dispose(){}};
  const {instantiate,INTENT_RELATIVE_COLORIMETRIC,cmsInfoDescription}=await import('./vendor/lcms.mjs');
  const {default:base64}=await import('./vendor/lcms-data.mjs');
  const wasmBinary=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
  const lcms=await instantiate({wasmBinary});
  const source=lcms.cmsCreate_sRGBProfile(),dest=lcms.cmsOpenProfileFromMem(icc,icc.length);
  if(!source||!dest||lcms.cmsGetColorSpaceASCII(dest).trim()!=='CMYK')throw Error('Select a valid CMYK ICC profile');
  const name=lcms.cmsGetProfileInfoASCII(dest,cmsInfoDescription,'en','US');
  const input=lcms.cmsFormatterForColorspaceOfProfile(source,1,false),output=lcms.cmsFormatterForColorspaceOfProfile(dest,1,false);
  const trans=lcms.cmsCreateTransform(source,input,dest,output,INTENT_RELATIVE_COLORIMETRIC,0);
  lcms.cmsCloseProfile(source);lcms.cmsCloseProfile(dest);
  if(!trans)throw Error('ICC conversion could not be initialized');
  return {name,convert(rgb){const n=rgb.length/3,out=new Uint8Array(n*4),k=65536;for(let i=0;i<n;i+=k){const count=Math.min(k,n-i);const part=lcms.cmsDoTransform(trans,rgb.subarray(i*3,(i+count)*3),count);if(part.length!==count*4)throw Error('Invalid ICC transform');out.set(part,i*4);}return out;},dispose(){lcms.cmsDeleteTransform(trans);}};
}
export async function testBrowser() {
  // Detect unsupported foreignObject, blend, opacity and CSS filter rendering.
  const g={W:100,H:100,cw:100,ch:100};
  const im=await drawSVG('<div class="print-page" style="position:relative;width:100px;height:100px;background:#a0c080"><div style="width:60px;height:60px;background:#80c0e0;mix-blend-mode:multiply"></div><div style="position:absolute;top:60px;width:40px;height:40px;background:#f00;opacity:.5"></div><div style="position:absolute;left:60px;top:60px;width:40px;height:40px;background:#f00;filter:grayscale(1)"></div></div>','',g);
  const pixel=(x,y)=>[...im.data.slice((y*100+x)*4,(y*100+x)*4+3)];
  const near=(a,b)=>a.every((v,i)=>Math.abs(v-b[i])<6);
  if(!near(pixel(20,20),[80,145,112])||!near(pixel(20,80),[208,96,64])||!near(pixel(80,80),[54,54,54]))throw Error('This browser does not reproduce blend/filter/opacity accurately in web PDF. Use the local print engine.');
}
async function checkEmbeddedFonts(css,families) {
  for (const family of families) {
    if(!/^[a-zA-Z0-9 ]+$/.test(family))throw Error('Unsupported font name');
    const g={W:420,H:120,cw:420,ch:120};
    const style='position:absolute;left:0;width:420px;height:60px;font-size:38px;line-height:60px;color:black;white-space:nowrap;';
    const label='ASAP Ho ho ho! 0123';
    const im=await drawSVG('<div class="print-page" style="position:relative;width:420px;height:120px;background:white"><div style="'+style+'top:0;font-family:&quot;'+family+'&quot;,Arial;">'+label+'</div><div style="'+style+'top:60px;font-family:Arial;">'+label+'</div></div>',css,g);
    let differing=0;
    for(let i=0;i<420*60;i++)if(Math.abs(im.data[i*4]-im.data[(i+420*60)*4])>30)differing++;
    if(differing<100)throw Error('Font did not render inside browser PDF: '+family+'. Use the local print engine.');
  }
}
export async function renderWebPrint(payload,iccFile=null,progress=()=>{}) {
  await testBrowser();
  const {manifest:m,assets}=await unpackPrintJob(payload);
  const g=geometry(m.width_mm,m.height_mm,m.bleed_mm,300);
  if(!m.pages.length||m.pages.length>15)throw Error('Invalid page count');
  const icc=iccFile?new Uint8Array(await iccFile.arrayBuffer()):null;
  if(icc&&(icc.length<128||icc.length>16*1024*1024||new TextDecoder().decode(icc.slice(36,40))!=='acsp'))throw Error('Expected an ICC profile (.icc/.icm), not a PDF');
  const transform=await colorTransform(icc);
  const pdf=new FlatPDF(g,icc,transform.name);
  try{
    const googleFamilies=new Set(['Anton','Italianno','Mrs Saint Delafield','Pinyon Script','Rye','Sancreek','Alfa Slab One']);
    const required=new Set(m.pages.flatMap(p=>p.requiredFonts||[]).filter(f=>googleFamilies.has(f)));
    const fontStyle=await fontCSS(m.stylesheets||[],required);
    await checkEmbeddedFonts(fontStyle,required);
    // One page at a time; original data is not copied into a single huge string.
    for(let i=0;i<m.pages.length;i++){
      const p=m.pages[i];progress(i+1,m.pages.length,p.name);
      const cache=new Map();
      const embed=async text=>replaceAsync(text,assetRE,async match=>{
        const id=Number(match[1]);if(!assets[id])throw Error('Missing embedded print asset');
        if(!cache.has(id))cache.set(id,await toData(assets[id]));return cache.get(id);
      });
      const css=await embed(m.css)+'\n'+fontStyle;
      await checkEmbeddedFonts(css,new Set((p.requiredFonts||[]).filter(f=>!googleFamilies.has(f))));
      let markup=await embed(p.html);
      // QR images are the only externally sourced artwork supported by the print engine.
      markup=await replaceAsync(markup,/https:\/\/api\.qrserver\.com\/v1\/create-qr-code\/[^"'<>\s]+/g,async a=>await toData(await fetchBlob(a[0].replace(/&amp;/g,'&'))));
      const im=await drawSVG(markup,css,g);
      const rgb=mirrorRGB(im.data,g);
      await pdf.page(transform.convert(rgb));
      cache.clear();
      await new Promise(resolve=>setTimeout(resolve,0));
    }
    return {blob:pdf.finish(),profile:transform.name,color:icc?'CMYK':'RGB'};
  }finally{transform.dispose();}
}
