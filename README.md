# Arsip Katalog Netflix — Dashboard Visualisasi Data

## 1. Judul dan Tujuan Dashboard

**Arsip Katalog Netflix** adalah dashboard visualisasi data interaktif satu halaman (*single-page web app*) yang dibangun menggunakan **HTML, CSS, JavaScript murni**, dan **Chart.js** tanpa *framework* maupun *build tool* sehingga siap di-deploy langsung ke GitHub dan Vercel.

Tujuan dashboard ini adalah menyajikan eksplorasi objektif atas metadata katalog **Movie** dan **TV Show** Netflix agar pengguna dapat:
- Memantau tren pertumbuhan dan komposisi penambahan judul dari tahun ke tahun.
- Membandingkan negara produsen utama, genre dominan, dan distribusi klasifikasi rating usia.
- Menelusuri katalog secara langsung lewat filter global, klik silang (*cross-filter*) dari grafik ke tabel, pencarian teks, filter rating, pengurutan, dan paginasi.

> **Catatan Kejujuran Data:** Angka pada dashboard ini merepresentasikan **metadata daftar tayangan** yang tersedia dalam snapshot katalog, bukan jumlah penonton, jam tayang, ataupun pendapatan Netflix.

---

## 2. Sumber dan Deskripsi Dataset

- **Sumber dataset:** Kaggle — *Netflix Movies and TV Shows* (dibaca dari berkas lokal `netflix_titles.xlsx`, sheet `netflix_titles`).
- **Ukuran snapshot aktual:** **8.796** baris unik berdasarkan `show_id` (**6.130** Movie dan **2.666** TV Show).
- **Rentang tanggal snapshot aktual:**
  - `date_added` (tanggal masuk katalog): **1 Januari 2008 – 25 September 2021** (`year_added` tidak memiliki nilai kosong). Tahun 2021 **belum penuh satu tahun** (hanya mencakup bulan Januari–September, sebanyak **1.498** judul).
  - `release_year` (tahun rilis asli): **1925 – 2021**.
- **Aturan konsisten kolom multi-nilai (`country` dan `listed_in`):**
  - Setiap sel dipisahkan berdasarkan tanda koma (`,`), di-*trim* spasinya, token kosong dihapus, lalu dideduplikasi per judul dengan mempertahankan urutan kemunculan asli.
  - Setiap kemunculan negara atau genre dihitung **per item** pada grafik Top 10 (sehingga judul ko-produksi ikut dihitung pada masing-masing negara dan total penjumlahan kategori dapat melebihi jumlah judul unik).
  - Pada tabel katalog, kolom **Negara utama** menampilkan item pertama hasil split (disertai indikator `+N` jika judul memiliki lebih dari satu negara produksi).
- **Pemisahan satuan durasi:** Nilai durasi **Movie** (satuan *menit*) dan **TV Show** (satuan *Seasons*) dipisahkan sepenuhnya dan tidak pernah digabung dalam satu statistik.

### Langkah Pembersihan Data (`scripts/clean_data.py` → `data.js`)

Seluruh pembersihan dilakukan secara otomatis dengan Python (`openpyxl`) ke dalam `data.js` (enkoding **UTF-8**, ukuran ~533 KB) agar dashboard berjalan langsung tanpa `fetch()` ataupun kendala CORS:

1. **Integritas UTF-8 dan spasi:** Karakter Unicode/aksen (seperti `Pokémon`, `Naruto Shippûden`, `Emicida: AmarElo - Live in São Paulo`) dipertahankan utuh melalui normalisasi NFC; spasi tak-terputus (`\xa0`) dan spasi berlebih dirapikan pada **8** judul.
2. **Validasi `date_added`:** Seluruh 8.796 sel bertipe `datetime` Excel berhasil dibaca akurat (skrip juga mendukung teks tanggal jika dataset diperbarui).
3. **Perbaikan nilai tertukar (`rating` ↔ `duration`):** Ditemukan **3** baris yang nilai durasinya masuk ke kolom `rating` sementara `duration` kosong, lalu nilainya ditukar balik:
   - `s5542` — *Louis C.K. 2017*: `74 min` dipindahkan ke `duration`, `rating` menjadi kosong.
   - `s5795` — *Louis C.K.: Hilarious*: `84 min` dipindahkan ke `duration`, `rating` menjadi kosong.
   - `s5814` — *Louis C.K.: Live at the Comedy Store*: `66 min` dipindahkan ke `duration`, `rating` menjadi kosong.
4. **Perapian token negara kosong:** **7** baris dengan koma di awal atau akhir pada kolom `country` (mis. `", South Korea"`, `"United Kingdom,"`) dibersihkan dari token kosong.
5. **Penanganan sel kosong secara jujur:** Tidak ada baris yang dihapus. **830** judul tanpa `country` hanya dikecualikan dari grafik Top 10 Negara, dan **7** judul tanpa `rating` (4 kosong asli + 3 setelah perbaikan Louis C.K.) hanya dikecualikan dari grafik Distribusi Rating dan Kelompok Rating Usia. Setelah perbaikan, `duration` tidak lagi memiliki nilai kosong (0).
6. **Catatan anomali duplikat judul:** Terdapat 4 pasangan `show_id` berbeda dengan judul (case-insensitive), tipe, dan tahun rilis identik (`s160`/`s7346` *Love in a Puff*, `s304`/`s6706` *Esperando la carroza*, `s1271`/`s8023` *Sin senos sí hay paraíso*, serta `s3372`/`s6530` *Consequences*). Keempatnya tetap dipertahankan agar konsisten dengan jumlah baris `show_id` unik di file sumber.
7. **Peringkasan kolom `data.js`:** Hanya menyimpan metadata esensial (`title`, `type`, `primary_country`, indeks `country`/`genre` untuk akurasi filter silang, `rating`, `release_year`, `year_added`, dan `duration`) tanpa kolom `cast` atau `description`.

---

## 3. Penjelasan Visualisasi dan Temuan Utama

### a) Line Chart — Tren Movie vs TV Show per Tahun (`#tren`)
- **Fungsi:** Menampilkan perubahan jumlah **Movie** (garis merah `#E50914`) dan **TV Show** (garis abu-abu terang `#C4C4CC`) per tahun. Dilengkapi tombol pindah basis waktu antara `date_added` dan `release_year` (dengan pilihan fokus `2010–2021` atau `Semua` tahun `1925–2021`). Segmen `2020–2021*` pada mode `date_added` digambar putus-putus sebagai penanda visual bahwa tahun 2021 parsial.
- **Temuan utama:**
  - Penambahan katalog melonjak tajam sejak **2016** (429 judul) dan mencapai puncak pada **2019** dengan **2.016 judul** (1.424 Movie dan 592 TV Show).
  - Pada **2020**, penambahan sedikit menurun menjadi **1.879 judul**, namun jumlah TV Show tetap sedikit naik dari 592 menjadi **595** judul.
  - Tahun **2021** tercatat **1.498 judul** (993 Movie, 505 TV Show), namun tidak dapat dibandingkan setara dengan tahun penuh karena snapshot berhenti pada **25 September 2021**.
  - Pada basis `release_year`, puncak rilis berada di **2018** (1.146 judul). Menariknya, untuk karya rilis **2021** di snapshot ini, **TV Show (315 judul) melampaui Movie (277 judul)**.
  - **Durasi terpisah:** Movie rata-rata berdurasi **99,6 menit** (median **98 menit**, rentang 3–312 menit). TV Show didominasi serial **1 musim** (**1.793 judul / 67,3%**; rentang 1–17 musim).

### b) Horizontal Bar Chart — Negara, Genre, dan Rating (`#distribusi`)
- **Fungsi:** Grafik batang horizontal (`type: 'bar'`, `indexAxis: 'y'`) dengan label angka langsung di ujung batang serta tombol pindah kategori ke **Negara** (Top 10), **Genre** (Top 10 `listed_in`), dan **Rating** (14 klasifikasi). Mengklik batang memfilter tabel katalog sesuai kategori tersebut.
- **Temuan utama:**
  - **Top 10 Negara Produsen** (dari 7.966 judul yang memiliki data negara; aturan split per item): **United States** memimpin jauh dengan **3.683 judul** (41,9% dari total 8.796 judul / 46,2% dari judul yang tercatat negaranya), diikuti **India** (1.046), **United Kingdom** (805), **Canada** (445), **France** (393), **Japan** (317), **Spain** (232), **South Korea** (231), **Germany** (226), dan **Mexico** (169).
  - **Top 10 Genre:** Didominasi label **International Movies** (2.752), **Dramas** (2.427), **Comedies** (1.674), **International TV Shows** (1.350), dan **Documentaries** (868).
  - **Distribusi Rating:** **TV-MA** (3.205) dan **TV-14** (2.157) menempati dua posisi teratas, jauh di atas **TV-PG** (860), **R** (799), dan **PG-13** (490).

### c) Pie Chart — Proporsi Tipe & Kelompok Rating Usia (`#distribusi`)
- **Fungsi:** Diagram lingkaran asli (`type: 'pie'`, bukan *doughnut*) dengan tombol pindah ke **Kelompok rating usia** (`Dewasa`: `TV-MA`, `R`, `NC-17`; `Remaja`: `TV-14`, `PG-13`; `Keluarga/PG`: `TV-PG`, `PG`, `TV-G`, `G`; `Anak-Anak`: `TV-Y`, `TV-Y7`, `TV-Y7-FV`; `Lainnya`: `NR`, `UR`). Apabila filter global memilih **Movie** saja atau **TV Show** saja, tampilan Pie otomatis dialihkan ke **Kelompok rating usia** agar proporsi tetap bermakna.
- **Temuan utama:**
  - Proporsi katalog keseluruhan: **Movie 69,7%** (6.130 judul) berbanding **TV Show 30,3%** (2.666 judul).
  - Kelompok rating usia (dari **8.789** judul ber-rating): **Dewasa 45,6%** (4.007), **Remaja 30,1%** (2.647), **Keluarga/PG 16,0%** (1.408), **Anak-Anak 7,3%** (645), dan **Lainnya 0,9%** (82). Lebih dari tiga perempat katalog (75,7%) ditujukan bagi audiens dewasa dan remaja.

---

## 4. Deployment Vercel & Screenshot

- **Link Deployment Vercel:** `[Tambahkan URL Vercel setelah deploy, mis. https://arsip-katalog-netflix.vercel.app]`
- **Pembuat:** `Ja'far Suraydi — 2311102101`

### Pratinjau Tampilan

| Desktop (Ringkasan & Tren) | Desktop (Interaktif & Filter Aktif) |
| --- | --- |
| ![Desktop Overview](screenshots/desktop-overview.png) | ![Desktop Interactive](screenshots/desktop-interactive.png) |

| Desktop (Halaman Penuh) | Mobile (390×844) | Mobile (Distribusi) |
| --- | --- | --- |
| ![Desktop Full](screenshots/desktop-full.png) | ![Mobile Overview](screenshots/mobile-overview.png) | ![Mobile Distribution](screenshots/mobile-distribution.png) |

---

## Cara Menjalankan Ulang Secara Lokal

1. Untuk memperbarui `data.js` dari `netflix_titles.xlsx`:
   ```bash
   python -X utf8 scripts/clean_data.py
   ```
2. Buka `index.html` langsung di browser modern (tidak memerlukan server lokal karena data dimuat dari `data.js`), atau jalankan server statis sederhana untuk pengujian lokal.
   - Koneksi internet diperlukan saat membuka halaman agar library **Chart.js** (CDN jsDelivr) dan font **IBM Plex Sans / Mono** (Google Fonts) termuat.
