# Terraloka — Deploy Vercel tanpa database

## Cara menggunakan (3 langkah)
1. Ekstrak ZIP ini. Unggah **isi folder** ini (mulai `index.html`, `app.js`, `data/`, `vercel.json`) ke akar repository GitHub. Jangan unggah ZIP sebagai satu file dan jangan buat folder `frontend/` tambahan.
2. Buka Vercel → Add New Project → pilih repository tersebut. **Framework Preset: Other**, **Root Directory: `./`**. Tidak perlu memasukkan Environment Variables dan tidak perlu Build Command.
3. Klik **Deploy**, buka URL .vercel.app → **Masuk / Buka Peta** → klik **Buka ruang peta**. Tidak ada email/password.

**Penting jika proyek Vercel lama digunakan:** Settings → Build and Deployment → Root Directory harus **`./`** (bukan `frontend` atau `backend`). Hapus environment variables database lama dari proyek demo jika tidak diperlukan, dan lakukan Redeploy setelah mengubah root.

## Mode aplikasi
- Ini adalah **demo GIS publik, statis, tanpa API server, Docker, atau database**. Seluruh data geometri asal disertakan pada folder `data/` dan dapat ditampilkan di peta langsung. Enam layer sumber: 1810 persil, 1967 penggunaan lahan, 1 batas desa, 94 toponim, 81 jalan, 5 zona nilai tanah.
- Sembilan pilihan analisis ditopang **perhitungan spasial praproses** dari geometri asli (transformasi EPSG:32749 untuk jarak; luas geodesik WGS84), bukan query PostGIS hidup. Analisis tidak dihitung ulang setelah mengedit atau mengimpor layer lokal.
- Digitasi, edit NO_HM/NO_NIB dan impor GeoJSON tersimpan **hanya di browser pengguna melalui localStorage**. Orang lain tidak melihat perubahan; membersihkan data browser bisa menghapusnya. Ekspor hasil untuk menyimpan permanen.
- Ekspor GeoJSON, CSV, XLSX, dan Shapefile ZIP dibuat di browser. GeoJSON untuk digitasi juga dapat diekspor sebagai KML. Shapefile campuran dipisah berdasarkan tipe geometri. Shapefile impor ZIP tidak didukung; gunakan QGIS untuk konversi menjadi GeoJSON.
- Navigasi lokal menggunakan graf 81 ruas jalan (bila tersambung). Fitur buka Google Maps tersedia; navigasi bukan Google Maps langsung.
- **Tidak ada autentikasi sungguhan, akun Superadmin online, kolaborasi antar pengguna, pengamanan hak akses server, audit trail, atau database permanen.** Semua fungsi edit di browser adalah **akses demo**, bukan backend produksi. Jangan gunakan versi ini untuk data rahasia atau layanan pertanahan resmi.
- Peta dasar (Esri Satellite/OSM), font web, dan Leaflet membutuhkan koneksi internet. Basemap dapat berbeda cakupan zoom dan ketersediaan tile.
- Data persil, atributnya, dan berkas GIS terpublikasi sebagai aset website. Periksa legalitas dan izin publikasi data spasial sebelum mengunggah repository ke GitHub publik.

## Teknologi
HTML5, CSS3, Vanilla JavaScript, Leaflet.js, Shapefile/GeoJSON hasil konversi Python saat pembuatan paket; Vercel Static Hosting.

## Pengujian lokal
Buka terminal pada folder ini dan jalankan `python -m http.server 8000`, lalu kunjungi http://localhost:8000/. Jangan membuka index.html langsung melalui `file://` karena browser tidak mengizinkan mengambil GeoJSON lokal lewat fetch.

## Apakah bisa menjadi sistem online multi-pengguna?
Bisa, tetapi **tidak dalam versi satu-klik Vercel tanpa database** ini. Untuk akun, pengelolaan data bersama, keamanan, dan analisis baru di server dibutuhkan backend dan basis data asli.
