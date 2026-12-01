const DEMO_EMAIL = 'demo@terraloka.local';
const DEMO_PASSWORD = 'TerralokaDemo123!';
'use strict';
/* TERRALOKA DEMO STATIS. Semua API di bawah diproses lokal dalam browser.
 * BUKAN autentikasi atau penyimpanan server. Hanya untuk demo GIS publik.
 */
(() => {
  const nativeFetch = window.fetch.bind(window);
  const ROOT = '/data/';
  const collections = new Map();
  let catalog = null, analysis = null, roadGraph = null;
  let temporary = [];
  let changes = {};
  let nextId = 100000;
  const editor = {id:1,name:'Pengguna Demo',email:'demo@terraloka.local',role:'admin'};
  try {changes = JSON.parse(localStorage.getItem('terraloka_changes_v1')||'{}');}catch(_){}
  try {temporary = JSON.parse(localStorage.getItem('terraloka_layers_v1')||'[]');}catch(_){}
  const fc = features => ({type:'FeatureCollection',features});
  const reply = (data,status=200) => new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json;charset=utf-8'}});
  const fail = (message,status=400) => reply({detail:message},status);
  function saved(){try{localStorage.setItem('terraloka_changes_v1',JSON.stringify(changes));localStorage.setItem('terraloka_layers_v1',JSON.stringify(temporary));}catch(_){ /* browser local quota */ }}
  async function loadCatalog(){if(!catalog)catalog=await nativeFetch(ROOT+'layers.json').then(r=>r.json());return [...catalog,...temporary.map(t=>t.layer)];}
  async function layerFeatures(id){
    if(collections.has(id))return collections.get(id);
    const fromUpload=temporary.find(t=>t.layer.id===id);
    const result=fromUpload ? fromUpload.data : await nativeFetch(ROOT+`layer-${id}.geojson`).then(r=>{if(!r.ok)throw Error('Data layer tidak ditemukan');return r.json()});
    for(const feat of result.features){const edit=changes[feat.id];if(edit)Object.assign(feat.properties,edit);}
    collections.set(id,result);return result;
  }
  async function getAnalysis(){if(!analysis)analysis=await nativeFetch(ROOT+'analysis.json').then(r=>r.json());return analysis;}
  const distBand=d=>d<=50?'0-50':d<=100?'50-100':d<=200?'100-200':'200plus';
  const areaBand=d=>d<60?'0-60':d<120?'60-120':d<250?'120-250':'250plus';
  const classRight=r=>r?.toLowerCase().trim()==='hak milik'?'Hak Milik':r?.toLowerCase().trim()==='hak pakai'?'Hak Pakai':(!r||r.toLowerCase().trim()==='kosong')?'Tidak tercatat':r;
  const passOwner=(d,o)=>o==='all'||!o|| (o==='milik'&&classRight(d.rights)==='Hak Milik')||(o==='pakai'&&classRight(d.rights)==='Hak Pakai')||(o==='unrecorded'&&classRight(d.rights)==='Tidak tercatat');
  const passBand=(kind,band,value)=>band==='all'||!band||band===value|| (band==='under120'&&['0-60','60-120'].includes(value))||(band==='within100'&&['0-50','50-100'].includes(value));
  function lookup(d,analysisType,params, schools){
    let classification, extras={};const owner=params.get('ownership')||'all';
    if(!passOwner(d,owner))return null;
    switch(analysisType){
      case 'area': classification=areaBand(d.area);break;
      case 'rights':classification=classRight(d.rights);break;
      case 'area_check': classification=d.difference==null?'Tidak ada data luas':d.difference<=5?'0-5pct':d.difference<=15?'5-15pct':'15pluspct';extras={luas_hak_tercatat_m2:d.recorded,selisih_luas_persen:d.difference};break;
      case 'landuse':classification=d.landuse;if(params.get('landuse')&&params.get('landuse')!=='all'&&params.get('landuse')!==classification)return null;extras={penggunaan_lahan:classification};break;
      case 'zones':classification=d.zone;if(params.get('zone')&&params.get('zone')!=='all'&&params.get('zone')!==classification)return null;extras={zona_nilai_tanah:classification};break;
      case 'roads':if(d.road_m==null)return null;classification=distBand(d.road_m);extras={jarak_meter:d.road_m,nama_jalan_terdekat:d.road_name};break;
      case 'facilities':{
        const category=params.get('facility_category')||'all';
        const entries=Object.entries(d.facility_dist||{}).filter(([k])=>category==='all'||category===k).map(([k,v])=>[k,v]);
        if(!entries.length)return null;
        const [cat,nearest]=entries.sort((a,b)=>a[1][0]-b[1][0])[0];
        classification=distBand(nearest[0]);extras={jarak_meter:nearest[0],toponimi_terdekat:nearest[2],kategori_toponimi:cat};break;
      }
      case 'school':{
        const schoolId=params.get('school_id');
        const entries=Object.entries(d.schools_dist||{}).filter(([id])=>!schoolId||String(id)===String(schoolId));
        if(!entries.length)return null;
        const [id,distance]=entries.sort((a,b)=>a[1]-b[1])[0];
        const s=schools.find(x=>String(x.id)===String(id));
        classification=distBand(distance);extras={jarak_sekolah_m:distance,sekolah:s?.name||'Sekolah',id_sekolah:Number(id)};break;
      }
      case 'perjas': if(!d.perjas||classRight(d.rights)!=='Hak Milik')return null;classification=areaBand(d.area);break;
      default:return null;
    }
    return {classification, extras};
  }
  async function explore(type,params){
    const A=await getAnalysis(), src=(await layerFeatures(1)).features;
    const index=new Map(src.map(f=>[f.id,f]));
    const counts={};if(type==='school'||type==='roads'||type==='facilities')for(const k of ['0-50','50-100','100-200','200plus'])counts[k]=0;
    if(type==='perjas')for(const k of ['0-60','60-120','120-250','250plus'])counts[k]=0;
    const hits=[];let eligible=0;
    for(const d of A.rows){
      const result=lookup(d,type,params,A.schools);if(!result)continue;
      const {classification,extras}=result;
      eligible++;counts[classification]=(counts[classification]||0)+1;
      if(!passBand(type,params.get('band')||'all',classification))continue;
      const source=index.get(d.id);if(!source)continue;
      const p=source.properties||{};
      hits.push({type:'Feature',id:d.id,properties:{id:d.id,NO_NIB:p.NO_NIB,NO_HM:p.NO_HM,TIPE_HAK:p.TIPE_HAK,luas_geometri_m2:d.area,klasifikasi:classification,...extras},geometry:source.geometry});
    }
    return {type:'FeatureCollection',analysis:type,band:params.get('band')||'all',total_matching:eligible,returned:hits.length,counts,features:hits,
      method:'Analisis demo dari data GIS yang diproses sebelumnya dalam EPSG:32749 dan luas geodesik WGS84. Perubahan layer di browser tidak otomatis memperbarui analisis.'};
  }
  function center(geometry){const coords=[];const walk=v=>{if(!Array.isArray(v))return;if(typeof v[0]==='number'){coords.push(v);return;}for(const u of v)walk(u);};walk(geometry.coordinates);if(!coords.length)return [0,0];const xs=coords.map(p=>p[0]),ys=coords.map(p=>p[1]);return [(Math.min(...xs)+Math.max(...xs))/2,(Math.min(...ys)+Math.max(...ys))/2];}
  function search(records,q){return records.flatMap(({layer,features})=>features.filter(f=>Object.values(f.properties||{}).some(x=>x!=null&&String(x).toLowerCase().includes(q))).slice(0,20).map(f=>({id:f.id,layer_id:layer.id,layer_name:layer.name,properties:f.properties,geometry:{type:'Point',coordinates:center(f.geometry)}}))).slice(0,40);}
  const radialDist=(a,b)=>Math.hypot((a[0]-b[0])*110200,(a[1]-b[1])*110600);
  async function routing(params){
    if(!roadGraph)roadGraph=await nativeFetch(ROOT+'road_graph.json').then(r=>r.json());
    const target=(await getAnalysis()).places.find(x=>String(x.id)===String(params.get('destination_id')));
    if(!target)return fail('Toponimi tujuan tidak ditemukan.',404);
    const nodes=roadGraph.nodes, edges=roadGraph.edges;
    const start=[Number(params.get('start_lon')),Number(params.get('start_lat'))],end=[target.longitude,target.latitude];
    if(!Number.isFinite(start[0])||!Number.isFinite(start[1]))return fail('Koordinat awal tidak valid.');
    const nearest=point=>nodes.reduce((best,node,i)=>{const d=radialDist(point,[node[2],node[3]]);return d<best[1]?[i,d]:best;},[-1,Infinity]);
    const [src,accessStart]=nearest(start),[dest,accessEnd]=nearest(end);
    const graph=Array.from({length:nodes.length},()=>[]);
    for(const [a,b,w] of edges){graph[a].push([b,w]);graph[b].push([a,w]);}
    const lengths=Array(nodes.length).fill(Infinity),prev=Array(nodes.length).fill(-1),seen=new Set();lengths[src]=0;
    for(let step=0;step<nodes.length;step++){
      let at=-1,best=Infinity;for(let i=0;i<nodes.length;i++)if(!seen.has(i)&&lengths[i]<best){at=i;best=lengths[i];}
      if(at===-1||at===dest)break;seen.add(at);
      for(const [j,w] of graph[at])if(lengths[at]+w<lengths[j]){lengths[j]=lengths[at]+w;prev[j]=at;}
    }
    if(!Number.isFinite(lengths[dest]))return fail('Jalan ke tujuan tidak saling tersambung. Coba Google Maps.',422);
    let ids=[],at=dest;while(at>=0&&ids.length<nodes.length+1){ids.push(at);if(at===src)break;at=prev[at];}
    if(ids.at(-1)!==src)return fail('Rute tidak ditemukan.',422);
    ids.reverse();const lnglat=i=>[nodes[i][2],nodes[i][3]];
    const line=coords=>({type:'Feature',properties:{},geometry:{type:'LineString',coordinates:coords}});
    return {destination:target.name,distance_m:Math.round(lengths[dest]+accessStart+accessEnd),network_distance_m:lengths[dest],start_access_m:Math.round(accessStart),end_access_m:Math.round(accessEnd),
      route:line(ids.map(lnglat)),start_access:line([start,lnglat(src)]),end_access:line([lnglat(dest),end])};
  }
  function optionsBody(options){try{return JSON.parse(options?.body||'{}');}catch(_){return {};}}
  function normalize(name){return String(name||'terraloka').trim().replace(/[^a-z0-9_-]+/gi,'_').replace(/^_+|_+$/g,'').slice(0,85)||'terraloka';}
  async function upload(body){
    const file=body?.get('file'), name=String(body?.get('layer_name')||file?.name?.replace(/\.[^.]+$/,'')||'Layer impor');
    if(!file)return fail('Berkas belum dipilih.');
    if(!/\.(geojson|json)$/i.test(file.name))return fail('Versi Vercel tanpa backend mendukung impor GeoJSON. Konversi ZIP Shapefile ke GeoJSON di QGIS terlebih dahulu.');
    let json;try{json=JSON.parse(await file.text());}catch(_){return fail('Format GeoJSON tidak valid.');}
    const items=(json.type==='FeatureCollection'?json.features:json.type==='Feature'?[json]:[{type:'Feature',geometry:json,properties:{}}]).filter(x=>x?.geometry?.coordinates);
    if(!items.length)return fail('GeoJSON tidak berisi geometri.');
    const clean=items.slice(0,15000).map(f=>({...f,id:nextId++,type:'Feature',properties:f.properties||{}}));
    const id=Date.now();const layer={id,name,source_name:'impor_pengguna',geometry_type:clean[0].geometry.type,feature_count:clean.length,visible:true};
    temporary.push({layer,data:fc(clean)});collections.set(id,fc(clean));saved();return {id,feature_count:clean.length,message:'Layer ditambahkan secara lokal di browser ini'};
  }
  async function serve(url,opts){
    const pathname=url.pathname.replace(/^\/api/,'');const method=(opts?.method||'GET').toUpperCase(),params=url.searchParams;
    if(pathname==='/health')return reply({status:'ok',database:'Tidak diperlukan',mode:'Demo statis'});
    if(pathname==='/auth/me')return reply(editor);
    if(pathname==='/auth/login')return reply({access_token:'demo-no-auth',token_type:'bearer',user:editor});
    if(pathname==='/auth/register')return fail('Pendaftaran online memerlukan server. Versi ini adalah demo publik tanpa akun.',501);
    if(pathname==='/public/stats'||pathname==='/stats'){
      const all=await loadCatalog();return reply({layer_count:all.length,feature_count:all.reduce((a,b)=>a+b.feature_count,0),layers:all});
    }
    if(pathname==='/layers'&&method==='GET')return reply(await loadCatalog());
    let match=pathname.match(/^\/layers\/(\d+)\/features$/);
    if(match)return reply(await layerFeatures(Number(match[1])));
    match=pathname.match(/^\/layers\/(\d+)$/);
    if(match&&method==='DELETE'){
      const id=Number(match[1]);if(id<=6)return fail('Layer data referensi tidak dapat dihapus pada website demo.',403);
      temporary=temporary.filter(l=>l.layer.id!==id);collections.delete(id);saved();return reply({message:'Layer lokal dihapus.'});
    }
    if(pathname==='/layers/upload'&&method==='POST'){const result=await upload(opts.body);return result instanceof Response?result:reply(result);}
    if(pathname==='/search'){
      const all=await loadCatalog();const q=String(params.get('q')||'').trim().toLowerCase();
      const loaded=await Promise.all(all.map(async layer=>({layer,features:(await layerFeatures(layer.id)).features})));
      return reply({results:q.length>=2?search(loaded,q):[]});
    }
    if(pathname==='/spatial/places')return reply({places:(await getAnalysis()).places});
    if(pathname==='/spatial/schools')return reply({schools:(await getAnalysis()).schools});
    if(pathname==='/spatial/analysis-options')return reply((await getAnalysis()).options);
    if(pathname==='/spatial/explore')return reply(await explore(params.get('analysis')||'area',params));
    if(pathname==='/spatial/landuse-rights')return reply(await explore('perjas',params));
    if(pathname==='/spatial/school-proximity')return reply(await explore('school',params));
    match=pathname.match(/^\/spatial\/parcels\/(\d+)$/);
    if(match&&method==='PATCH'){
      const id=Number(match[1]),p=optionsBody(opts);if(!String(p.no_hm||'').trim()||!String(p.no_nib||'').trim())return fail('Nomor hak dan nomor bidang wajib diisi.');
      const changeset={NO_HM:String(p.no_hm).slice(0,40),NO_NIB:String(p.no_nib).slice(0,40)};
      changes[id]={...(changes[id]||{}),...changeset};const collection=await layerFeatures(1);
      const feature=collection.features.find(f=>f.id===id);if(!feature)return fail('Persil tidak ditemukan.',404);
      Object.assign(feature.properties,changeset);saved();return reply({id,properties:feature.properties});
    }
    if(pathname==='/spatial/route'){const route=await routing(params);return route instanceof Response?route:reply(route);}
    if(pathname==='/users'||pathname.startsWith('/users/'))return fail('Manajemen akun memerlukan backend autentikasi dan tidak tersedia dalam demo publik.',501);
    if(pathname==='/spatial/export'||pathname==='/digitasi/export'||/^\/layers\/\d+\/export$/.test(pathname)){
      let features;
      if(/^\/layers\//.test(pathname))features=(await layerFeatures(Number(pathname.match(/\d+/)[0]))).features;
      else features=optionsBody(opts).features||[];
      const format=params.get('format')||'geojson';
      const name=normalize(params.get('download_name')|| (pathname==='/digitasi/export'?'digitasi':'terraloka_data'));
      try{return await window.TerralokaExport.render(features,format,name);}catch(err){return fail('Tidak dapat mengekspor: '+err.message,422);}
    }
    return fail('Fungsi tidak tersedia dalam mode demo statis: '+pathname,404);
  }
  window.fetch = function(request,opts={}){
    const url=new URL(typeof request==='string'?request:request.url,window.location.href);
    if(!url.pathname.startsWith('/api/'))return nativeFetch(request,opts);
    return Promise.resolve().then(()=>serve(url,opts)).catch(err=>fail('Kesalahan data lokal: '+err.message,500));
  };
  window.TerralokaStatic={getAnalysis,layerFeatures,loadCatalog,editor};
})();
