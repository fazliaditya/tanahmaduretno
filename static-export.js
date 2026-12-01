'use strict';
/* Ekspor GIS mandiri tanpa server. File Shapefile mendukung Point/MultiPoint, LineString/MultiLineString, Polygon/MultiPolygon. */
window.TerralokaExport = (() => {
  const encoder=new TextEncoder();
  const utf=s=>encoder.encode(String(s??''));
  const xml=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
  const safe=s=>String(s||'data').replace(/[^a-z0-9_-]+/gi,'_').slice(0,85)||'data';
  const collection=features=>({type:'FeatureCollection',features:features.map(f=>({type:'Feature',id:f.id,properties:f.properties||{},geometry:f.geometry}))});
  function table(features){
    const keys=[...new Set(features.flatMap(f=>Object.keys(f.properties||{})))].filter(k=>!k.startsWith('_'));
    return {keys:['feature_id',...keys], rows:features.map(f=>[f.id||'',...keys.map(k=>f.properties?.[k]??'')])};
  }
  const csvCell=v=>'"'+String(v??'').replace(/"/g,'""')+'"';
  const csv=(features)=>{const {keys,rows}=table(features);return '\uFEFF'+[keys,...rows].map(r=>r.map(csvCell).join(',')).join('\r\n')+'\r\n';};
  // ZIP store codec: valid PKZIP without external dependencies.
  const crcTable=(()=>{let t=new Uint32Array(256);for(let i=0;i<256;i++){let v=i;for(let b=0;b<8;b++)v=(v&1)?(0xedb88320^(v>>>1)):(v>>>1);t[i]=v>>>0;}return t;})();
  function crc32(bytes){let crc=0xffffffff;for(const b of bytes)crc=crcTable[(crc^b)&255]^(crc>>>8);return (crc^0xffffffff)>>>0;}
  const sizeBytes=s=>s instanceof Uint8Array?s:utf(s);
  function zip(items){
    const parts=[],central=[];let offset=0;
    for(const [name,content] of Object.entries(items)){
      const b=sizeBytes(content),n=utf(name),crc=crc32(b);
      const local=new Uint8Array(30+n.length),v=new DataView(local.buffer);
      v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);
      v.setUint16(8,0,true);v.setUint32(14,crc,true);v.setUint32(18,b.length,true);v.setUint32(22,b.length,true);
      v.setUint16(26,n.length,true);local.set(n,30);parts.push(local,b);
      const ch=new Uint8Array(46+n.length),cv=new DataView(ch.buffer);
      cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x800,true);
      cv.setUint16(10,0,true);cv.setUint32(16,crc,true);cv.setUint32(20,b.length,true);cv.setUint32(24,b.length,true);cv.setUint16(28,n.length,true);
      cv.setUint32(42,offset,true);ch.set(n,46);central.push(ch);offset+=local.length+b.length;
    }
    const dirSize=central.reduce((n,c)=>n+c.length,0),footer=new Uint8Array(22),f=new DataView(footer.buffer);
    f.setUint32(0,0x06054b50,true);f.setUint16(8,central.length,true);f.setUint16(10,central.length,true);f.setUint32(12,dirSize,true);f.setUint32(16,offset,true);
    return new Blob([...parts,...central,footer],{type:'application/zip'});
  }
  function xlsx(features){
    const {keys,rows}=table(features);
    const col=n=>{let str='';while(n>=0){str=String.fromCharCode(n%26+65)+str;n=Math.floor(n/26)-1;}return str;};
    const lines=[keys,...rows];
    const sheet=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>`+
      lines.map((r,i)=>`<row r="${i+1}">`+r.map((val,j)=>{
        const ref=col(j)+(i+1);
        if(typeof val==='number'&&Number.isFinite(val))return `<c r="${ref}"><v>${val}</v></c>`;
        return `<c r="${ref}" t="inlineStr"><is><t>${xml(val)}</t></is></c>`;
      }).join('')+'</row>').join('')+`</sheetData></worksheet>`;
    const contentTypes=`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`;
    const book=`<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Terraloka" sheetId="1" r:id="rId1"/></sheets></workbook>`;
    const rootRels=`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
    const workbookRels=`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
    return zip({'[Content_Types].xml':contentTypes,'_rels/.rels':rootRels,'xl/workbook.xml':book,'xl/_rels/workbook.xml.rels':workbookRels,'xl/worksheets/sheet1.xml':sheet});
  }
  const isXY=a=>Array.isArray(a)&&a.length>=2&&typeof a[0]==='number'&&typeof a[1]==='number';
  const ring=(points,clockwise)=>{let q=points.map(p=>[Number(p[0]),Number(p[1])]);if(q.length<3)return [];
    if(q[0][0]!==q.at(-1)[0]||q[0][1]!==q.at(-1)[1])q.push([...q[0]]);
    const signed=q.slice(1).reduce((s,p,i)=>s+(q[i][0]*p[1]-p[0]*q[i][1]),0);
    if(clockwise?signed>0:signed<0)q=q.reverse();return q;
  };
  function formatGeometry(geom,type){
    if(!geom)return null;const g=geom.type,c=geom.coordinates;
    if(type===1){if(g!=='Point'||!isXY(c))return null;return {points:[[+c[0],+c[1]]],parts:[]};}
    if(type===8){if(g==='Point')return {points:[c],parts:[]};if(g==='MultiPoint')return {points:c,parts:[]};return null;}
    if(type===3){const lines=g==='LineString'?[c]:g==='MultiLineString'?c:null;if(!lines)return null;
      return {parts:lines.filter(a=>a.length>=2).map(a=>a.map(p=>[+p[0],+p[1]]))};}
    if(type===5){const polygons=g==='Polygon'?[c]:g==='MultiPolygon'?c:null;if(!polygons)return null;
      return {parts:polygons.flatMap(poly=>poly.map((boundary,i)=>ring(boundary,i===0)).filter(a=>a.length>=4))};}
    return null;
  }
  function geometryBox(points){if(!points.length)return [0,0,0,0];return [Math.min(...points.map(p=>p[0])),Math.min(...points.map(p=>p[1])),Math.max(...points.map(p=>p[0])),Math.max(...points.map(p=>p[1]))];}
  function shapeContent(geometry,type){
    const points=geometry.points||(geometry.parts||[]).flat();const box=geometryBox(points);
    if(type===1){const b=new Uint8Array(20),v=new DataView(b.buffer);v.setInt32(0,1,true);v.setFloat64(4,points[0][0],true);v.setFloat64(12,points[0][1],true);return {bytes:b,box};}
    const partCount=geometry.parts?.length||0;
    const size=type===8?40+points.length*16:44+partCount*4+points.length*16;
    const b=new Uint8Array(size),v=new DataView(b.buffer);v.setInt32(0,type,true);
    box.forEach((n,i)=>v.setFloat64(4+i*8,n,true));
    if(type===8){v.setInt32(36,points.length,true);points.forEach((p,i)=>{v.setFloat64(40+i*16,p[0],true);v.setFloat64(48+i*16,p[1],true);});}
    else{v.setInt32(36,partCount,true);v.setInt32(40,points.length,true);let pos=0;for(let i=0;i<partCount;i++){v.setInt32(44+i*4,pos,true);pos+=geometry.parts[i].length;}
      const off=44+partCount*4;points.forEach((p,i)=>{v.setFloat64(off+i*16,p[0],true);v.setFloat64(off+i*16+8,p[1],true);});}
    return {bytes:b,box};
  }
  function header(type,records,box,index){const length=100+records.reduce((n,x)=>n+(index?8:8+x.bytes.length),0),b=new Uint8Array(100),v=new DataView(b.buffer);
    v.setInt32(0,9994,false);v.setInt32(24,length/2,false);v.setInt32(28,1000,true);v.setInt32(32,type,true);
    box.forEach((n,i)=>v.setFloat64(36+i*8,n,true));return b;
  }
  const toUpperASCII=s=>String(s).normalize('NFKD').replace(/[^\w]/g,'_').toUpperCase().slice(0,10)||'FIELD';
  function dbf(features){
    const allKeys=[...new Set(features.flatMap(f=>Object.keys(f.properties||{})))].filter(k=>!k.startsWith('_'));
    const keys=['FEATURE_ID',...allKeys];const used=new Set();const fieldNames=keys.map(k=>{
      let n=toUpperASCII(k),i=1;while(used.has(n)){const suffix=String(i++);n=toUpperASCII(k).slice(0,10-suffix.length)+suffix;}used.add(n);return n;
    });
    const values=features.map(f=>[f.id??'',...allKeys.map(k=>f.properties?.[k]??'')]);
    const width=keys.map((_,i)=>Math.min(254,Math.max(16,...values.map(row=>utf(row[i]).length))));
    const count=features.length,headerLength=32+32*keys.length+1,recordLength=1+width.reduce((a,b)=>a+b,0),bytes=new Uint8Array(headerLength+recordLength*count+1),view=new DataView(bytes.buffer);
    const now=new Date();bytes[0]=3;bytes[1]=now.getUTCFullYear()-1900;bytes[2]=now.getUTCMonth()+1;bytes[3]=now.getUTCDate();view.setUint32(4,count,true);view.setUint16(8,headerLength,true);view.setUint16(10,recordLength,true);bytes[29]=0x57;
    for(let i=0;i<keys.length;i++){const o=32+i*32;bytes.set(utf(fieldNames[i]).slice(0,10),o);bytes[o+11]=0x43;bytes[o+16]=width[i];}
    bytes[headerLength-1]=0x0d;
    for(let i=0;i<count;i++){let pos=headerLength+i*recordLength;bytes[pos++]=32;for(let j=0;j<keys.length;j++){
      bytes.fill(32,pos,pos+width[j]);const val=utf(values[i][j]).slice(0,width[j]);bytes.set(val,pos);pos+=width[j];
    }}bytes[bytes.length-1]=0x1a;return bytes;
  }
  function makeShapeGroup(features,type){
    const rows=[];
    for(const f of features){const geom=formatGeometry(f.geometry,type);if(!geom)continue;const shape=shapeContent(geom,type);rows.push({...shape,feature:f});}
    if(!rows.length)return null;
    const boxes=rows.map(r=>r.box),box=[Math.min(...boxes.map(b=>b[0])),Math.min(...boxes.map(b=>b[1])),Math.max(...boxes.map(b=>b[2])),Math.max(...boxes.map(b=>b[3]))];
    const shpParts=[header(type,rows,box,false)],shxParts=[header(type,rows,box,true)];let offset=50;
    for(let i=0;i<rows.length;i++){
      const r=rows[i],head=new Uint8Array(8),h=new DataView(head.buffer);
      h.setInt32(0,i+1,false);h.setInt32(4,r.bytes.length/2,false);shpParts.push(head,r.bytes);
      const idx=new Uint8Array(8),iv=new DataView(idx.buffer);iv.setInt32(0,offset,false);iv.setInt32(4,r.bytes.length/2,false);shxParts.push(idx);offset+=4+r.bytes.length/2;
    }
    const prj='GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433],AUTHORITY["EPSG","4326"]]';
    return {shp:new Blob(shpParts),shx:new Blob(shxParts),dbf:dbf(rows.map(r=>r.feature)),prj,cpg:'UTF-8'};
  }
  async function shpZip(features,filename){
    const groups={titik:[],garis:[],poligon:[]};
    for(const f of features){const type=f.geometry?.type||'';
      if(type==='Point'||type==='MultiPoint')groups.titik.push(f);
      else if(type==='LineString'||type==='MultiLineString')groups.garis.push(f);
      else if(type==='Polygon'||type==='MultiPolygon')groups.poligon.push(f);
    }
    const contents={};let has=false;
    for(const [label,records] of Object.entries(groups)){
      if(!records.length)continue;
      const type=label==='titik'?(records.some(f=>f.geometry.type==='MultiPoint')?8:1):label==='garis'?3:5;
      const data=makeShapeGroup(records,type);if(!data)continue;has=true;
      for(const [ext,value] of Object.entries(data))contents[`${filename}_${label}.${ext}`]=value instanceof Blob?new Uint8Array(await value.arrayBuffer()):value;
    }
    if(!has)throw Error('Tidak ada geometri yang dapat dijadikan Shapefile.');
    return zip(contents);
  }
  async function render(features,format,filename){
    filename=safe(filename);let blob,extension,media;
    if(format==='geojson'){blob=new Blob([JSON.stringify(collection(features))],{type:'application/geo+json'});extension='geojson';media='application/geo+json';}
    else if(format==='csv'){blob=new Blob([csv(features)],{type:'text/csv;charset=utf-8'});extension='csv';media='text/csv';}
    else if(format==='xlsx'){blob=xlsx(features);extension='xlsx';media='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';}
    else if(format==='shp'){blob=await shpZip(features,filename);extension='zip';media='application/zip';}
    else throw Error('Format tidak didukung');
    return new Response(blob,{status:200,headers:{'Content-Type':media,'Content-Disposition':`attachment; filename="${filename}.${extension}"`}});
  }
  return {render,zip,shpZip,xlsx};
})();
