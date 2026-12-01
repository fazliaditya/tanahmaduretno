
'use strict';

/*
  TERRALOKA WEBGIS - VERSI DEMO VERCEL
  Login lokal, registrasi, upload GIS, analisis,
  pencarian, navigasi, dan ekspor.

  Tidak menggunakan database server.
  Akun dan data unggahan disimpan pada browser.
*/

(() => {
  const nativeFetch = window.fetch.bind(window);
  const ROOT = '/data/';
  const collections = new Map();

  let catalog = null;
  let analysis = null;
  let roadGraph = null;
  let temporary = [];
  let changes = {};
  let nextId = 100000;

  const DEMO_EMAIL = 'demo@terraloka.local';
  const DEMO_PASSWORD = 'TerralokaDemo123!';
  const SESSION = 'terraloka_auth_session_v2';
  const ACCOUNTS = 'terraloka_local_accounts_v2';

  const editor = {
    id: 'demo-user',
    name: 'Pengguna Demo',
    email: DEMO_EMAIL,
    role: 'user'
  };

  try {
    changes = JSON.parse(
      localStorage.getItem('terraloka_changes_v1') || '{}'
    );
  } catch (_) {}

  try {
    temporary = JSON.parse(
      localStorage.getItem('terraloka_layers_v1') || '[]'
    );
  } catch (_) {}

  const fc = features => ({
    type: 'FeatureCollection',
    features
  });

  const reply = (data, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: {
        'Content-Type': 'application/json;charset=utf-8'
      }
    });

  const fail = (message, status = 400) =>
    reply({ detail: message }, status);

  // ============================================
  // 1. LOGIN DAN REGISTRASI LOKAL
  // ============================================

  const read = (key, fallback) => {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch (_) {
      return fallback;
    }
  };

  const hex = (length = 20) =>
    Array.from(
      crypto.getRandomValues(new Uint8Array(length)),
      x => x.toString(16).padStart(2, '0')
    ).join('');

  const publicUser = a => ({
    id: a.id,
    name: a.name,
    email: a.email,
    role: a.role
  });

  const accounts = () => read(ACCOUNTS, []);

  async function passwordDigest(password, salt) {
    if (!crypto.subtle) {
      throw Error('Akses HTTPS diperlukan untuk pendaftaran.');
    }

    const encoder = new TextEncoder();

    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(password),
      'PBKDF2',
      false,
      ['deriveBits']
    );

    const bits = await crypto.subtle.deriveBits({
      name: 'PBKDF2',
      salt: encoder.encode(salt),
      iterations: 120000,
      hash: 'SHA-256'
    }, key, 256);

    return Array.from(
      new Uint8Array(bits),
      x => x.toString(16).padStart(2, '0')
    ).join('');
  }

  function sessionFor(user) {
    const access_token = hex(32);

    localStorage.setItem(SESSION, JSON.stringify({
      access_token,
      user,
      expires: Date.now() + 7 * 86400000
    }));

    return {
      access_token,
      token_type: 'bearer',
      user
    };
  }

  async function register(body) {
    const name = String(body.name || '').trim().slice(0, 120);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const role = String(body.role || 'user');

    if (name.length < 2) {
      return fail('Nama minimal dua karakter.', 422);
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return fail('Alamat email tidak valid.', 422);
    }

    if (password.length < 8) {
      return fail('Password minimal delapan karakter.', 422);
    }

    if (!['guest', 'user'].includes(role)) {
      return fail(
        'Pendaftaran hanya untuk Pengguna atau Tamu.',
        403
      );
    }

    if (
      email === DEMO_EMAIL ||
      accounts().some(a => a.email === email)
    ) {
      return fail('Email sudah terdaftar di browser ini.', 409);
    }

    const salt = hex(16);

    const record = {
      id: hex(12),
      name,
      email,
      role,
      salt,
      digest: await passwordDigest(password, salt)
    };

    localStorage.setItem(
      ACCOUNTS,
      JSON.stringify([...accounts(), record])
    );

    return reply(sessionFor(publicUser(record)));
  }

  async function signIn(body) {
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    if (
      email === DEMO_EMAIL &&
      password === DEMO_PASSWORD
    ) {
      return reply(sessionFor(editor));
    }

    const account = accounts().find(a => a.email === email);

    if (
      !account ||
      (await passwordDigest(password, account.salt)) !==
        account.digest
    ) {
      return fail('Email atau password salah.', 401);
    }

    return reply(sessionFor(publicUser(account)));
  }

  function whoAmI() {
    const session = read(SESSION, null);
    const clientToken = localStorage.getItem('terraloka_token');

    if (
      !session ||
      !clientToken ||
      session.access_token !== clientToken ||
      session.expires < Date.now()
    ) {
      return fail('Sesi habis. Silakan login kembali.', 401);
    }

    return reply(session.user);
  }

  // ============================================
  // 2. PENYIMPANAN DATA UNGGAHAN
  // ============================================

  const DB_NAME = 'terraloka_upload_data_v2';
  let dbPromise = null;
  let loadPromise = null;

  function getDB() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        if (!window.indexedDB) {
          return reject(Error('IndexedDB tidak tersedia.'));
        }

        const req = indexedDB.open(DB_NAME, 1);

        req.onupgradeneeded = () =>
          req.result.createObjectStore('layers', {
            keyPath: 'id'
          });

        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }

    return dbPromise;
  }

  async function savedUploads() {
    if (!loadPromise) {
      loadPromise = (async () => {
        try {
          const db = await getDB();

          const rows = await new Promise((resolve, reject) => {
            const req = db
              .transaction('layers', 'readonly')
              .objectStore('layers')
              .getAll();

            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });

          const existing = new Set(
            temporary.map(t => Number(t.layer.id))
          );

          rows.forEach(row => {
            if (!existing.has(row.id)) {
              temporary.push({
                ...row.value,
                _idb: true
              });
            }
          });
        } catch (e) {
          console.warn('Data browser tidak dapat dibaca:', e.message);
        }
      })();
    }

    return loadPromise;
  }

  async function writeUpload(item) {
    try {
      const db = await getDB();

      await new Promise((resolve, reject) => {
        const tx = db.transaction('layers', 'readwrite');

        tx.objectStore('layers').put({
          id: Number(item.layer.id),
          value: {
            layer: item.layer,
            data: item.data
          }
        });

        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });

      item._idb = true;
    } catch (e) {
      const old = temporary.filter(t => !t._idb);

      localStorage.setItem(
        'terraloka_layers_v1',
        JSON.stringify(old)
      );
    }
  }

  async function deleteUpload(id) {
    try {
      const db = await getDB();

      await new Promise((resolve, reject) => {
        const tx = db.transaction('layers', 'readwrite');

        tx.objectStore('layers').delete(Number(id));

        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {}
  }

  function saved() {
    try {
      localStorage.setItem(
        'terraloka_changes_v1',
        JSON.stringify(changes)
      );

      localStorage.setItem(
        'terraloka_layers_v1',
        JSON.stringify(temporary.filter(x => !x._idb))
      );
    } catch (_) {}
  }

  // ============================================
  // 3. KONVERSI FORMAT DATA GEOSPASIAL
  // ============================================

  function normalized(raw) {
    const all = Array.isArray(raw)
      ? raw
      : raw?.type === 'FeatureCollection'
        ? raw.features
        : raw?.type === 'Feature'
          ? [raw]
          : raw?.type && raw.coordinates
            ? [{
                type: 'Feature',
                geometry: raw,
                properties: {}
              }]
            : [];

    if (!Array.isArray(all) || !all.length) {
      throw Error('Tidak ditemukan geometri dalam berkas.');
    }

    if (all.length > 15000) {
      throw Error('Maksimal 15.000 fitur per berkas.');
    }

    const features = all
      .filter(f => f?.geometry?.coordinates)
      .map(f => {
        const geometry = f.geometry;

        const walk = coord => {
          if (!Array.isArray(coord)) {
            throw Error('Geometri tidak valid.');
          }

          if (typeof coord[0] === 'number') {
            if (
              !Number.isFinite(coord[0]) ||
              !Number.isFinite(coord[1]) ||
              Math.abs(coord[0]) > 180 ||
              Math.abs(coord[1]) > 90
            ) {
              throw Error(
                'Koordinat harus WGS84 (longitude, latitude).'
              );
            }
          } else {
            coord.forEach(walk);
          }
        };

        walk(geometry.coordinates);

        return {
          type: 'Feature',
          geometry,
          properties:
            f.properties && typeof f.properties === 'object'
              ? f.properties
              : {}
        };
      });

    if (!features.length) {
      throw Error('Berkas tidak memiliki fitur yang dapat dibaca.');
    }

    return fc(features);
  }

  function parseCSV(text) {
    const first = text
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/, 1)[0];

    const delimiter = [';', ',', '\t'].sort(
      (a, b) => first.split(b).length - first.split(a).length
    )[0];

    const lines = [];
    let line = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const c = text[i];

      if (c === '"') {
        if (inQuotes && text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (c === delimiter && !inQuotes) {
        line.push(field);
        field = '';
      } else if ((c === '\n' || c === '\r') && !inQuotes) {
        if (c === '\r' && text[i + 1] === '\n') i++;

        line.push(field);

        if (line.some(x => x.trim())) lines.push(line);

        line = [];
        field = '';
      } else {
        field += c;
      }
    }

    line.push(field);

    if (line.some(x => x.trim())) lines.push(line);

    if (lines.length < 2) {
      throw Error('CSV tidak memiliki baris data.');
    }

    const header = lines
      .shift()
      .map(x => x.trim().toLowerCase().replace(/[ _-]/g, ''));

    const col = names =>
      header.findIndex(x => names.includes(x));

    const lon = col([
      'lon', 'longitude', 'lng', 'long', 'bujur', 'x'
    ]);

    const lat = col([
      'lat', 'latitude', 'lintang', 'y'
    ]);

    if (lon < 0 || lat < 0) {
      throw Error(
        'CSV harus punya kolom longitude/lon dan latitude/lat.'
      );
    }

    return normalized({
      type: 'FeatureCollection',
      features: lines
        .map(values => ({
          type: 'Feature',
          properties: Object.fromEntries(
            header.map((h, i) => [h, values[i] || ''])
          ),
          geometry: {
            type: 'Point',
            coordinates: [
              Number(values[lon]),
              Number(values[lat])
            ]
          }
        }))
        .filter(f =>
          f.geometry.coordinates.every(Number.isFinite)
        )
    });
  }

  function parseKML(text) {
    const xml = new DOMParser().parseFromString(
      text,
      'application/xml'
    );

    if (xml.getElementsByTagName('parsererror').length) {
      throw Error('KML tidak valid.');
    }

    const descend = (node, tag) =>
      [...node.getElementsByTagName('*')]
        .find(x => x.localName === tag);

    const coords = node =>
      String(descend(node, 'coordinates')?.textContent || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map(s => s.split(',').slice(0, 2).map(Number));

    const findGeom = node =>
      [...node.getElementsByTagName('*')]
        .find(x =>
          ['Point', 'LineString', 'Polygon']
            .includes(x.localName)
        );

    const features = [...xml.getElementsByTagName('*')]
      .filter(x => x.localName === 'Placemark')
      .map(pm => {
        const element = findGeom(pm);

        if (!element) return null;

        const arr = coords(element);

        if (!arr.length) return null;

        let geometry;

        if (element.localName === 'Point') {
          geometry = {
            type: 'Point',
            coordinates: arr[0]
          };
        } else if (element.localName === 'LineString') {
          geometry = {
            type: 'LineString',
            coordinates: arr
          };
        } else {
          const ring = arr;

          if (ring.length < 3) return null;

          if (
            ring[0][0] !== ring.at(-1)[0] ||
            ring[0][1] !== ring.at(-1)[1]
          ) {
            ring.push([...ring[0]]);
          }

          geometry = {
            type: 'Polygon',
            coordinates: [ring]
          };
        }

        return {
          type: 'Feature',
          geometry,
          properties: {
            nama:
              descend(pm, 'name')?.textContent ||
              'Objek KML'
          }
        };
      })
      .filter(Boolean);

    return normalized(fc(features));
  }

  // Pembaca Shapefile ZIP
  let shpLoading = null;

  async function loadShp() {
    if (typeof window.shp === 'function') return;

    if (!shpLoading) {
      shpLoading = new Promise((resolve, reject) => {
        const tag = document.createElement('script');

        tag.src =
          'https://cdn.jsdelivr.net/npm/shpjs@6.2.0/dist/shp.min.js';

        tag.onload = () =>
          typeof window.shp === 'function'
            ? resolve()
            : reject(Error('Pembaca Shapefile tidak siap.'));

        tag.onerror = () =>
          reject(Error(
            'Pembaca Shapefile gagal dimuat. Periksa internet.'
          ));

        document.head.appendChild(tag);
      });
    }

    await shpLoading;
  }

  async function readGIS(file) {
    if (file.size > 20 * 1024 * 1024) {
      throw Error('Ukuran maksimum berkas adalah 20 MB.');
    }

    const ext = file.name.split('.').pop().toLowerCase();

    if (['geojson', 'json'].includes(ext)) {
      return normalized(JSON.parse(await file.text()));
    }

    if (ext === 'csv') {
      return parseCSV(await file.text());
    }

    if (ext === 'kml') {
      return parseKML(await file.text());
    }

    if (ext === 'zip') {
      await loadShp();

      return normalized(
        await window.shp(await file.arrayBuffer())
      );
    }

    throw Error(
      'Format tidak didukung. Gunakan GeoJSON, ' +
      'Shapefile ZIP, KML, atau CSV.'
    );
  }

  // ============================================
  // 4. MEMUAT DATA SPASIAL
  // ============================================

  async function loadCatalog() {
    await savedUploads();

    if (!catalog) {
      catalog = await nativeFetch(
        ROOT + 'layers.json'
      ).then(r => r.json());
    }

    return [
      ...catalog,
      ...temporary.map(t => t.layer)
    ];
  }

  async function layerFeatures(id) {
    await savedUploads();

    if (collections.has(id)) {
      return collections.get(id);
    }

    const fromUpload = temporary.find(
      t => t.layer.id === id
    );

    const result = fromUpload
      ? fromUpload.data
      : await nativeFetch(
          ROOT + `layer-${id}.geojson`
        ).then(r => {
          if (!r.ok) {
            throw Error('Data layer tidak ditemukan');
          }

          return r.json();
        });

    for (const feat of result.features) {
      const edit = changes[feat.id];

      if (edit) {
        Object.assign(feat.properties, edit);
      }
    }

    collections.set(id, result);

    return result;
  }

  async function getAnalysis() {
    if (!analysis) {
      analysis = await nativeFetch(
        ROOT + 'analysis.json'
      ).then(r => r.json());
    }

    return analysis;
  }

  // ============================================
  // 5. SEMBILAN ANALISIS SPASIAL
  // ============================================

  const distBand = d =>
    d <= 50 ? '0-50'
      : d <= 100 ? '50-100'
        : d <= 200 ? '100-200'
          : '200plus';

  const areaBand = d =>
    d < 60 ? '0-60'
      : d < 120 ? '60-120'
        : d < 250 ? '120-250'
          : '250plus';

  const classRight = r =>
    r?.toLowerCase().trim() === 'hak milik'
      ? 'Hak Milik'
      : r?.toLowerCase().trim() === 'hak pakai'
        ? 'Hak Pakai'
        : (!r || r.toLowerCase().trim() === 'kosong')
          ? 'Tidak tercatat'
          : r;

  const passOwner = (d, o) =>
    o === 'all' ||
    !o ||
    (o === 'milik' &&
      classRight(d.rights) === 'Hak Milik') ||
    (o === 'pakai' &&
      classRight(d.rights) === 'Hak Pakai') ||
    (o === 'unrecorded' &&
      classRight(d.rights) === 'Tidak tercatat');

  const passBand = (kind, band, value) =>
    band === 'all' ||
    !band ||
    band === value ||
    (
      band === 'under120' &&
      ['0-60', '60-120'].includes(value)
    ) ||
    (
      band === 'within100' &&
      ['0-50', '50-100'].includes(value)
    );

  function lookup(d, analysisType, params, schools) {
    let classification;
    let extras = {};

    const owner = params.get('ownership') || 'all';

    if (!passOwner(d, owner)) return null;

    switch (analysisType) {
      case 'area':
        classification = areaBand(d.area);
        break;

      case 'rights':
        classification = classRight(d.rights);
        break;

      case 'area_check':
        classification =
          d.difference == null
            ? 'Tidak ada data luas'
            : d.difference <= 5
              ? '0-5pct'
              : d.difference <= 15
                ? '5-15pct'
                : '15pluspct';

        extras = {
          luas_hak_tercatat_m2: d.recorded,
          selisih_luas_persen: d.difference
        };
        break;

      case 'landuse':
        classification = d.landuse;

        if (
          params.get('landuse') &&
          params.get('landuse') !== 'all' &&
          params.get('landuse') !== classification
        ) {
          return null;
        }

        extras = {
          penggunaan_lahan: classification
        };
        break;

      case 'zones':
        classification = d.zone;

        if (
          params.get('zone') &&
          params.get('zone') !== 'all' &&
          params.get('zone') !== classification
        ) {
          return null;
        }

        extras = {
          zona_nilai_tanah: classification
        };
        break;

      case 'roads':
        if (d.road_m == null) return null;

        classification = distBand(d.road_m);

        extras = {
          jarak_meter: d.road_m,
          nama_jalan_terdekat: d.road_name
        };
        break;

      case 'facilities': {
        const category =
          params.get('facility_category') || 'all';

        const entries = Object
          .entries(d.facility_dist || {})
          .filter(([k]) =>
            category === 'all' || category === k
          )
          .map(([k, v]) => [k, v]);

        if (!entries.length) return null;

        const [cat, nearest] = entries
          .sort((a, b) => a[1][0] - b[1][0])[0];

        classification = distBand(nearest[0]);

        extras = {
          jarak_meter: nearest[0],
          toponimi_terdekat: nearest[2],
          kategori_toponimi: cat
        };
        break;
      }

      case 'school': {
        const schoolId = params.get('school_id');

        const entries = Object
          .entries(d.schools_dist || {})
          .filter(([id]) =>
            !schoolId || String(id) === String(schoolId)
          );

        if (!entries.length) return null;

        const [id, distance] = entries
          .sort((a, b) => a[1] - b[1])[0];

        const school = schools.find(
          x => String(x.id) === String(id)
        );

        classification = distBand(distance);

        extras = {
          jarak_sekolah_m: distance,
          sekolah: school?.name || 'Sekolah',
          id_sekolah: Number(id)
        };
        break;
      }

      case 'perjas':
        if (
          !d.perjas ||
          classRight(d.rights) !== 'Hak Milik'
        ) {
          return null;
        }

        classification = areaBand(d.area);
        break;

      default:
        return null;
    }

    return {
      classification,
      extras
    };
  }

  async function explore(type, params) {
    const A = await getAnalysis();
    const src = (await layerFeatures(1)).features;

    const index = new Map(
      src.map(f => [f.id, f])
    );

    const counts = {};

    if (['school', 'roads', 'facilities'].includes(type)) {
      for (const k of [
        '0-50', '50-100', '100-200', '200plus'
      ]) {
        counts[k] = 0;
      }
    }

    if (type === 'perjas') {
      for (const k of [
        '0-60', '60-120', '120-250', '250plus'
      ]) {
        counts[k] = 0;
      }
    }

    const hits = [];
    let eligible = 0;

    for (const d of A.rows) {
      const result = lookup(
        d, type, params, A.schools
      );

      if (!result) continue;

      const {
        classification,
        extras
      } = result;

      eligible++;

      counts[classification] =
        (counts[classification] || 0) + 1;

      if (!passBand(
        type,
        params.get('band') || 'all',
        classification
      )) {
        continue;
      }

      const source = index.get(d.id);
      if (!source) continue;

      const p = source.properties || {};

      hits.push({
        type: 'Feature',
        id: d.id,
        properties: {
          id: d.id,
          NO_NIB: p.NO_NIB,
          NO_HM: p.NO_HM,
          TIPE_HAK: p.TIPE_HAK,
          luas_geometri_m2: d.area,
          klasifikasi: classification,
          ...extras
        },
        geometry: source.geometry
      });
    }

    return {
      type: 'FeatureCollection',
      analysis: type,
      band: params.get('band') || 'all',
      total_matching: eligible,
      returned: hits.length,
      counts,
      features: hits,
      method:
        'Analisis demonstrasi dari data GIS yang sudah ' +
        'diproses sebelumnya. Perubahan layer di browser ' +
        'tidak otomatis memperbarui hasil analisis.'
    };
  }

  // ============================================
  // 6. PENCARIAN SPASIAL
  // ============================================

  function center(geometry) {
    const coords = [];

    const walk = v => {
      if (!Array.isArray(v)) return;

      if (typeof v[0] === 'number') {
        coords.push(v);
        return;
      }

      for (const u of v) walk(u);
    };

    walk(geometry.coordinates);

    if (!coords.length) return [0, 0];

    const xs = coords.map(p => p[0]);
    const ys = coords.map(p => p[1]);

    return [
      (Math.min(...xs) + Math.max(...xs)) / 2,
      (Math.min(...ys) + Math.max(...ys)) / 2
    ];
  }

  function search(records, q) {
    return records
      .flatMap(({ layer, features }) =>
        features
          .filter(f =>
            Object.values(f.properties || {}).some(x =>
              x != null &&
              String(x).toLowerCase().includes(q)
            )
          )
          .slice(0, 20)
          .map(f => ({
            id: f.id,
            layer_id: layer.id,
            layer_name: layer.name,
            properties: f.properties,
            geometry: {
              type: 'Point',
              coordinates: center(f.geometry)
            }
          }))
      )
      .slice(0, 40);
  }

  // ============================================
  // 7. NAVIGASI JARINGAN JALAN
  // ============================================

  const radialDist = (a, b) =>
    Math.hypot(
      (a[0] - b[0]) * 110200,
      (a[1] - b[1]) * 110600
    );

  async function routing(params) {
    if (!roadGraph) {
      roadGraph = await nativeFetch(
        ROOT + 'road_graph.json'
      ).then(r => r.json());
    }

    const target = (await getAnalysis()).places.find(
      x =>
        String(x.id) ===
        String(params.get('destination_id'))
    );

    if (!target) {
      return fail('Toponimi tujuan tidak ditemukan.', 404);
    }

    const nodes = roadGraph.nodes;
    const edges = roadGraph.edges;

    const start = [
      Number(params.get('start_lon')),
      Number(params.get('start_lat'))
    ];

    const end = [
      target.longitude,
      target.latitude
    ];

    if (
      !Number.isFinite(start[0]) ||
      !Number.isFinite(start[1])
    ) {
      return fail('Koordinat awal tidak valid.');
    }

    const nearest = point =>
      nodes.reduce((best, node, i) => {
        const d = radialDist(
          point,
          [node[2], node[3]]
        );

        return d < best[1]
          ? [i, d]
          : best;
      }, [-1, Infinity]);

    const [src, accessStart] = nearest(start);
    const [dest, accessEnd] = nearest(end);

    const graph = Array.from(
      { length: nodes.length },
      () => []
    );

    for (const [a, b, w] of edges) {
      graph[a].push([b, w]);
      graph[b].push([a, w]);
    }

    const lengths = Array(nodes.length).fill(Infinity);
    const prev = Array(nodes.length).fill(-1);
    const seen = new Set();

    lengths[src] = 0;

    for (let step = 0; step < nodes.length; step++) {
      let at = -1;
      let best = Infinity;

      for (let i = 0; i < nodes.length; i++) {
        if (!seen.has(i) && lengths[i] < best) {
          at = i;
          best = lengths[i];
        }
      }

      if (at === -1 || at === dest) break;

      seen.add(at);

      for (const [j, w] of graph[at]) {
        if (lengths[at] + w < lengths[j]) {
          lengths[j] = lengths[at] + w;
          prev[j] = at;
        }
      }
    }

    if (!Number.isFinite(lengths[dest])) {
      return fail(
        'Jalan ke tujuan tidak saling tersambung. Coba Google Maps.',
        422
      );
    }

    let ids = [];
    let at = dest;

    while (
      at >= 0 &&
      ids.length < nodes.length + 1
    ) {
      ids.push(at);

      if (at === src) break;

      at = prev[at];
    }

    if (ids.at(-1) !== src) {
      return fail('Rute tidak ditemukan.', 422);
    }

    ids.reverse();

    const lnglat = i => [
      nodes[i][2],
      nodes[i][3]
    ];

    const line = coords => ({
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: coords
      }
    });

    return {
      destination: target.name,
      distance_m: Math.round(
        lengths[dest] + accessStart + accessEnd
      ),
      network_distance_m: lengths[dest],
      start_access_m: Math.round(accessStart),
      end_access_m: Math.round(accessEnd),
      route: line(ids.map(lnglat)),
      start_access: line([
        start,
        lnglat(src)
      ]),
      end_access: line([
        lnglat(dest),
        end
      ])
    };
  }

  // ============================================
  // 8. UPLOAD DAN PENAMAAN LAYER
  // ============================================

  function optionsBody(options) {
    try {
      return JSON.parse(options?.body || '{}');
    } catch (_) {
      return {};
    }
  }

  function normalize(name) {
    return String(name || 'terraloka')
      .trim()
      .replace(/[^a-z0-9_-]+/gi, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 85) || 'terraloka';
  }

  async function upload(body) {
    const file = body?.get('file');

    if (!file) {
      return fail('Pilih berkas terlebih dahulu.');
    }

    const name = String(
      body.get('layer_name') ||
      file.name.replace(/\.[^.]+$/, '') ||
      'Layer pengguna'
    ).slice(0, 120);

    try {
      const result = await readGIS(file);

      const id =
        Date.now() +
        Math.floor(Math.random() * 1000);

      const features = result.features.map(
        (f, i) => ({
          ...f,
          id: id * 100 + i
        })
      );

      const item = {
        layer: {
          id,
          name,
          source_name: 'impor_pengguna',
          geometry_type: features[0].geometry.type,
          feature_count: features.length,
          visible: true
        },
        data: fc(features)
      };

      temporary.push(item);
      collections.set(id, item.data);

      await writeUpload(item);

      saved();

      return {
        id,
        feature_count: features.length,
        message: 'Layer berhasil ditambahkan di browser ini'
      };
    } catch (e) {
      return fail(
        'Gagal mengimpor data: ' + e.message,
        422
      );
    }
  }

  // ============================================
  // 9. ROUTING API LOKAL
  // ============================================

  async function serve(url, opts) {
    const pathname = url.pathname.replace(/^\/api/, '');
    const method = (opts?.method || 'GET').toUpperCase();
    const params = url.searchParams;

    if (pathname === '/health') {
      return reply({
        status: 'ok',
        database: 'Tidak diperlukan',
        mode: 'Demo statis'
      });
    }

    if (pathname === '/auth/me') {
      return whoAmI();
    }

    if (
      pathname === '/auth/login' &&
      method === 'POST'
    ) {
      return await signIn(optionsBody(opts));
    }

    if (
      pathname === '/auth/demo' &&
      method === 'POST'
    ) {
      return reply(sessionFor(editor));
    }

    if (
      pathname === '/auth/register' &&
      method === 'POST'
    ) {
      return await register(optionsBody(opts));
    }

    if (
      pathname === '/public/stats' ||
      pathname === '/stats'
    ) {
      const all = await loadCatalog();

      return reply({
        layer_count: all.length,
        feature_count: all.reduce(
          (a, b) => a + b.feature_count,
          0
        ),
        layers: all
      });
    }

    if (
      pathname === '/layers' &&
      method === 'GET'
    ) {
      return reply(await loadCatalog());
    }

    let match = pathname.match(
      /^\/layers\/(\d+)\/features$/
    );

    if (match) {
      return reply(
        await layerFeatures(Number(match[1]))
      );
    }

    match = pathname.match(
      /^\/layers\/(\d+)$/
    );

    if (
      match &&
      method === 'DELETE'
    ) {
      const id = Number(match[1]);

      if (id <= 6) {
        return fail(
          'Layer referensi tidak dapat dihapus.',
          403
        );
      }

      temporary = temporary.filter(
        l => l.layer.id !== id
      );

      collections.delete(id);

      await deleteUpload(id);

      saved();

      return reply({
        message: 'Layer lokal dihapus.'
      });
    }

    if (
      pathname === '/layers/upload' &&
      method === 'POST'
    ) {
      const result = await upload(opts.body);

      return result instanceof Response
        ? result
        : reply(result);
    }

    if (pathname === '/search') {
      const all = await loadCatalog();

      const q = String(
        params.get('q') || ''
      ).trim().toLowerCase();

      const loaded = await Promise.all(
        all.map(async layer => ({
          layer,
          features:
            (await layerFeatures(layer.id)).features
        }))
      );

      return reply({
        results:
          q.length >= 2
            ? search(loaded, q)
            : []
      });
    }

    if (pathname === '/spatial/places') {
      return reply({
        places: (await getAnalysis()).places
      });
    }

    if (pathname === '/spatial/schools') {
      return reply({
        schools: (await getAnalysis()).schools
      });
    }

    if (pathname === '/spatial/analysis-options') {
      return reply(
        (await getAnalysis()).options
      );
    }

    if (pathname === '/spatial/explore') {
      return reply(
        await explore(
          params.get('analysis') || 'area',
          params
        )
      );
    }

    if (pathname === '/spatial/landuse-rights') {
      return reply(
        await explore('perjas', params)
      );
    }

    if (pathname === '/spatial/school-proximity') {
      return reply(
        await explore('school', params)
      );
    }

    match = pathname.match(
      /^\/spatial\/parcels\/(\d+)$/
    );

    if (
      match &&
      method === 'PATCH'
    ) {
      const id = Number(match[1]);
      const p = optionsBody(opts);

      if (
        !String(p.no_hm || '').trim() ||
        !String(p.no_nib || '').trim()
      ) {
        return fail(
          'Nomor hak dan nomor bidang wajib diisi.'
        );
      }

      const changeset = {
        NO_HM: String(p.no_hm).slice(0, 40),
        NO_NIB: String(p.no_nib).slice(0, 40)
      };

      changes[id] = {
        ...(changes[id] || {}),
        ...changeset
      };

      const collection = await layerFeatures(1);

      const feature = collection.features.find(
        f => f.id === id
      );

      if (!feature) {
        return fail('Persil tidak ditemukan.', 404);
      }

      Object.assign(
        feature.properties,
        changeset
      );

      saved();

      return reply({
        id,
        properties: feature.properties
      });
    }

    if (pathname === '/spatial/route') {
      const result = await routing(params);

      return result instanceof Response
        ? result
        : reply(result);
    }

    if (
      pathname === '/users' ||
      pathname.startsWith('/users/')
    ) {
      return fail(
        'Manajemen akun memerlukan backend.',
        501
      );
    }

    if (
      pathname === '/spatial/export' ||
      pathname === '/digitasi/export' ||
      /^\/layers\/\d+\/export$/.test(pathname)
    ) {
      let features;

      if (/^\/layers\//.test(pathname)) {
        features = (
          await layerFeatures(
            Number(pathname.match(/\d+/)[0])
          )
        ).features;
      } else {
        features = optionsBody(opts).features || [];
      }

      const format =
        params.get('format') || 'geojson';

      const name = normalize(
        params.get('download_name') ||
        (
          pathname === '/digitasi/export'
            ? 'digitasi'
            : 'terraloka_data'
        )
      );

      try {
        return await window.TerralokaExport.render(
          features,
          format,
          name
        );
      } catch (err) {
        return fail(
          'Tidak dapat mengekspor: ' + err.message,
          422
        );
      }
    }

    return fail(
      'Fungsi tidak tersedia: ' + pathname,
      404
    );
  }

  // ============================================
  // 10. INTERSEPSI API UNTUK VERCEL STATIS
  // ============================================

  window.fetch = function(request, opts = {}) {
    const url = new URL(
      typeof request === 'string'
        ? request
        : request.url,
      window.location.href
    );

    if (!url.pathname.startsWith('/api/')) {
      return nativeFetch(request, opts);
    }

    return Promise.resolve()
      .then(() => serve(url, opts))
      .catch(err =>
        fail(
          'Kesalahan data lokal: ' + err.message,
          500
        )
      );
  };

  // ============================================
  // 11. LOGIN OTOMATIS DAN DISCLAIMER
  // ============================================

  function patchUI() {
    const $ = id => document.getElementById(id);

    // Menghindari error karena elemen authSubtitle hilang
    if (!$('authSubtitle') && $('authTitle')) {
      const p = document.createElement('p');

      p.id = 'authSubtitle';
      p.hidden = true;

      $('authTitle').insertAdjacentElement(
        'afterend',
        p
      );
    }

    // Akun demo terisi otomatis
    if (
      $('loginEmail') &&
      !$('loginEmail').value
    ) {
      $('loginEmail').value = DEMO_EMAIL;
    }

    if (
      $('loginPassword') &&
      !$('loginPassword').value
    ) {
      $('loginPassword').value = DEMO_PASSWORD;
    }

    if ($('loginEmail')) {
      $('loginEmail').required = true;
    }

    if ($('loginPassword')) {
      $('loginPassword').required = true;
    }

    if ($('showRegisterTab')) {
      $('showRegisterTab').style.display = '';
    }

    // Memperluas format upload
    if ($('spatialFile')) {
      $('spatialFile').accept =
        '.geojson,.json,.kml,.csv,.zip';
    }

    if ($('uploadModal')) {
      const h = $('uploadModal').querySelector('h2');

      if (h) {
        h.textContent = 'Tambah data spasial';
      }

      const p = $('uploadModal').querySelector(
        '.modal-card > p'
      );

      if (p) {
        p.textContent =
          'Format: GeoJSON, Shapefile ZIP, KML, atau ' +
          'CSV koordinat WGS84. Data hanya disimpan ' +
          'pada browser ini.';
      }
    }

    // Disclaimer otomatis
    if ($('loginForm')) {
      let note = $('loginForm').querySelector(
        '.auth-local-note'
      );

      if (!note) {
        note = document.createElement('p');
        note.className = 'auth-local-note';

        $('loginForm').append(note);
      }

      note.textContent =
        'Akun otomatis terisi untuk demonstrasi. ' +
        'Akun dan unggahan bersifat lokal pada browser ' +
        'ini, bukan autentikasi resmi.';
    }

    // Memperbaiki tampilan login
    const css = document.createElement('style');

    css.textContent = `
      #authSubtitle,
      .login-kicker,
      .auth-story-kicker,
      #loginForm .auth-form-note {
        display: none !important;
      }

      #loginForm > label,
      #loginForm > input {
        display: block !important;
      }

      #loginForm > .password-wrap {
        display: flex !important;
      }

      #showRegisterTab {
        display: inline-flex !important;
      }

      .auth-local-note {
        display: block !important;
        margin-top: 16px;
        font-size: 12px;
        line-height: 1.6;
        text-align: center;
        color: #9db5c9;
      }

      #uploadButton {
        display: block;
      }
    `;

    document.head.append(css);

    // Pengguna dapat upload data lokal.
    // Tamu tetap dengan hak akses baca.
    if (
      typeof ROLE_ACCESS !== 'undefined' &&
      ROLE_ACCESS.user
    ) {
      ROLE_ACCESS.user.manageLayers = true;

      ROLE_ACCESS.user.summary =
        'Dapat melihat, mencari, mengunggah, ' +
        'mengedit data lokal, digitasi, analisis, ' +
        'dan mengekspor data.';

      if (
        typeof applyRolePermissions === 'function' &&
        typeof currentUser !== 'undefined' &&
        currentUser
      ) {
        applyRolePermissions();
      }
    }

    $('logoutButton')?.addEventListener(
      'click',
      () => localStorage.removeItem(SESSION)
    );
  }

  if (document.readyState === 'loading') {
    document.addEventListener(
      'DOMContentLoaded',
      patchUI
    );
  } else {
    patchUI();
  }

  window.TerralokaStatic = {
    getAnalysis,
    layerFeatures,
    loadCatalog,
    editor
  };
})();
/* Sembunyikan tombol akses tanpa akun dan disclaimer */
#enterDemo,
.auth-demo-entry,
.auth-local-note {
    display: none !important;
}
