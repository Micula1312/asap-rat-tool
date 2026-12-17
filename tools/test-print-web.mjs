import fs from 'node:fs/promises';
import {FlatPDF,geometry,mirrorRGB,colorTransform} from '../calendar/editor/print-web.mjs';
import assert from 'node:assert/strict';
const g=geometry(216,303,3);
assert.equal(g.W,2551);assert.equal(g.H,3579);
const fixture={W:6,H:6,w:6,h:6,b:1};
const a=new Uint8ClampedArray(6*6*4);
for(let y=0;y<6;y++)for(let x=0;x<6;x++)a.set([x,y,123,255],(y*6+x)*4);
const mirror=mirrorRGB(a,fixture);
assert.deepEqual([...mirror.slice(0,6)],[1,1,123,1,1,123]);
assert.deepEqual([...mirror.slice(-3)],[4,4,123]);
const profile=new Uint8Array(await fs.readFile(process.argv[2]));
const trans=await colorTransform(profile);
console.log(trans.name);
const testRGB=new Uint8Array(g.W*g.H*3);
for(let i=0;i<testRGB.length;i+=3){testRGB.set([i%255,128,255],i)}
const cmyk=trans.convert(testRGB);assert.equal(cmyk.length,g.W*g.H*4);console.log('CMYK',cmyk.slice(0,12));
const pdf=new FlatPDF(g,profile,trans.name);await pdf.page(cmyk);await fs.writeFile(process.argv[3],new Uint8Array(await pdf.finish().arrayBuffer()));
trans.dispose();console.log('PASS');
