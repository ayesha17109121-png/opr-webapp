# OPR v2.11.0 — GitHub Desktop

Frontend OPR dengan URL deployment GAS dari pemilik, sudah diisi di config.js.

## Pemasangan

1. Ekstrak ZIP dengan folder opr-webapp, termasuk folder .git.
2. Di GitHub Desktop pilih File > Add local repository. Pilih folder opr-webapp.
3. Pastikan akun aktif ayesha17109121-png dan tidak menggunakan repo proyek lain.
4. Repository ini berisi commit lokal awal. Gunakan Publish repository setelah
   pemilik meninjau dan menyetujui visibilitas. Nama yang disarankan: opr-webapp.
5. Untuk GitHub Pages standar dengan akun Free, repositori biasanya perlu
   publik. Jangan menjadikannya publik tanpa izin pemilik data. Jangan unggah
   backend GAS, Spreadsheet, password, bukti foto atau panduan privat ke GitHub.
6. Buka Settings > Pages > Deploy from a branch > main > /(root) > Save.
7. URL Pages yang diharapkan: https://ayesha17109121-png.github.io/opr-webapp/
   (link baru berfungsi setelah publikasi Pages).
8. Pada GAS lama: ganti Kode.gs, buat HTML Bridge, dan atur Script Property
   OPR_GITHUB_ORIGIN = https://ayesha17109121-png.github.io
   lalu deploy New version pada deployment lama. Jangan jalankan setup ulang.
9. URL /exec lama tetap menjadi jalur fallback.
10. Uji koneksi, dashboard, input dan penguncian pada laporan uji yang
    diperbolehkan sebelum digunakan operasional.

Penting: status URL GAS live dan publikasi GitHub belum diverifikasi. Model
akses personel tanpa akun dari OPR lama tetap berlaku; admin memerlukan login.
