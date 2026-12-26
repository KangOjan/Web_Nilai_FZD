// Halaman Kelola AsDos: tugaskan asisten dosen ke MK. Satu baris tabel = satu penugasan.
const AD = { list: [], kelas: [], ubah: null, perluSQL: false }; // ubah = baris yang sedang diubah lewat form

// [{ id, kode, nama, kelas_id }]; asdos yang MK-nya sudah dihapus tetap muncul dengan kelas_id null.
async function ambilAsdos() {
  const [orang, tugas] = await Promise.all([
    sb.from("profiles").select("id,kode_asdos,nama").eq("role", "asdos").order("kode_asdos"),
    sb.from("asdos_kelas").select("asdos_id,kelas_id"),
  ]);
  const galat = orang.error || tugas.error;
  AD.perluSQL = !!galat && (galat.code === "PGRST205" || galat.code === "42P01" || galat.code === "42703");
  if (AD.perluSQL) return []; // kelola-asdos.sql belum dijalankan; halaman lain tetap harus jalan
  cek(orang); cek(tugas);
  return orang.data.flatMap((o) => {
    const milik = tugas.data.filter((t) => t.asdos_id === o.id);
    return (milik.length ? milik : [{ kelas_id: null }]).map((t) => ({ id: o.id, kode: o.kode_asdos, nama: o.nama, kelas_id: t.kelas_id }));
  });
}

async function muatAsdos() {
  AD.kelas = cek(await sb.from("kelas").select("*").order("semester", { ascending: false }).order("nama_mk").order("nama_kelas"));
  AD.list = await ambilAsdos();
  const sel = $("ad-kelas"), lama = sel.value;
  sel.replaceChildren(el("option", { value: "" }, AD.kelas.length ? "--- Pilih Kelas ---" : "Belum ada kelas"),
    ...AD.kelas.map((k) => el("option", { value: k.id }, namaKelas(k))));
  if (AD.kelas.some((k) => k.id === lama)) sel.value = lama;
  renderAsdos();
}

const namaKelasAsdos = (id) => { const k = AD.kelas.find((k) => k.id === id); return k ? namaKelas(k) : "–"; };
const PESAN_SQL_ASDOS = "Database perlu diperbarui dulu. Jalankan isi kelola-asdos.sql sekali di Supabase → SQL Editor, lalu muat ulang halaman ini.";
const gagalAsdos = (judul, error) => popup(judul, error.code === "PGRST202" ? PESAN_SQL_ASDOS : error.message);

function renderAsdos() {
  const urut = [...AD.list].sort((a, b) => a.kode.localeCompare(b.kode, "id", { numeric: true }) || namaKelasAsdos(a.kelas_id).localeCompare(namaKelasAsdos(b.kelas_id)));
  $("ad-jml").textContent = urut.length;
  $("ad-tabel").replaceChildren(
    el("thead", {}, el("tr", {}, el("th", {}, "Kode Asdos"), el("th", {}, "Nama"), el("th", {}, "Kelas"), el("th", {}, "Aksi"))),
    el("tbody", {}, urut.length ? urut.map((a) => el("tr", { class: AD.ubah && AD.ubah.id === a.id && AD.ubah.kelas_id === a.kelas_id ? "aktif" : "" },
      el("td", {}, a.kode), el("td", {}, a.nama), el("td", {}, namaKelasAsdos(a.kelas_id)),
      el("td", {},
        el("button", { "aria-label": `Ubah ${a.nama}`, onclick: () => modeAsdos(a) }, "Ubah"),
        el("button", { class: "danger", "aria-label": `Hapus ${a.nama}`, onclick: () => hapusAsdos(a) }, "Hapus"))))
      : el("tr", {}, el("td", { colspan: 4, class: "muted" }, AD.perluSQL ? PESAN_SQL_ASDOS : "Belum ada asisten dosen."))));
}

// Isi form dengan baris yang mau diubah; null = kembali ke mode tambah.
function modeAsdos(a) {
  const f = $("ad-form");
  AD.ubah = a;
  f.reset();
  if (a) { f.kode.value = a.kode; f.nama.value = a.nama; f.kelas.value = a.kelas_id || ""; }
  $("ad-legend").textContent = a ? "Ubah Asisten Dosen" : "Tambah Asisten Dosen";
  $("ad-tambah").disabled = !!a; $("ad-ubah").disabled = !a;
  $("ad-tambah").type = a ? "button" : "submit"; // supaya Enter menekan Ubah, bukan Tambah yang sedang nonaktif
  $("ad-tambah").classList.toggle("primary", !a); $("ad-ubah").classList.toggle("primary", !!a);
  $("ad-batal").classList.toggle("hidden", !a); $("ad-reset").classList.toggle("hidden", !a);
  renderAsdos();
  if (a) { f.scrollIntoView({ block: "nearest" }); f.nama.focus(); }
}

async function segarkanAsdos() { try { await muatAsdos(); await muatMK(); } catch {} }

const infoLogin = (kode, sandi) => `Username login: ${kode}\nPassword awal: ${sandi}\n\nCatat dan berikan ke asdosnya sekarang, karena password ini tidak ditampilkan lagi. Asdos akan diminta membuat password sendiri saat login pertama.`;

$("ad-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, kode = f.kode.value.trim().toUpperCase(), kelas = f.kelas.value;
  let nama = f.nama.value.trim();
  if (AD.perluSQL) return popup("Database perlu diperbarui", PESAN_SQL_ASDOS);
  if (!kode || !nama) return popup("Isian belum lengkap", "Isi Kode Asdos dan Nama dulu.");
  if (!/^[A-Z0-9]{2,20}$/.test(kode) || !/[A-Z]/.test(kode)) return popup("Kode Asdos tidak sesuai", "Kode Asdos berisi 2–20 huruf atau angka tanpa spasi, dan minimal ada satu huruf.");
  if (!kelas) return popup("Pilih kelas dulu", AD.kelas.length ? "Pilih kelas yang dipegang asdos ini di kotak \"Kelas\"." : "Belum ada kelas. Buat dulu di menu Kelola Mata Kuliah.");
  const a = AD.ubah, label = namaKelasAsdos(kelas), pemilik = AD.list.find((x) => x.kode === kode && x.id !== a?.id);
  if (AD.list.some((x) => x.kode === kode && x.kelas_id === kelas && x !== a)) return popup("Sudah terdaftar", `${kode} sudah menjadi asdos di ${label}.`);

  if (a && pemilik) return popup("Kode sudah dipakai", `Kode Asdos ${kode} sudah dipakai ${pemilik.nama}.`);
  if (!a && pemilik) {
    if (!(await popup("Tambahkan MK untuk asdos ini?", `Kode ${kode} sudah terdaftar atas nama ${pemilik.nama}. Tugaskan ${pemilik.nama} juga di ${label}?`,
      [{ label: "Tidak", nilai: false }, { label: "Tugaskan", nilai: true, kelas: "primary" }]))) return;
    nama = pemilik.nama;
  }

  const btn = $(a ? "ad-ubah" : "ad-tambah"); btn.disabled = true;
  const { data, error } = a
    ? await sb.rpc("admin_ubah_asdos", { p_asdos: a.id, p_kelas_lama: a.kelas_id, p_kode: kode, p_nama: nama, p_kelas: kelas })
    : await sb.rpc("admin_tambah_asdos", { p_kode: kode, p_nama: nama, p_kelas: kelas });
  btn.disabled = false;
  if (error) return gagalAsdos(a ? "Gagal mengubah" : "Gagal menambah", error);
  modeAsdos(null);
  await segarkanAsdos();
  popup("Berhasil", a
    ? `Data ${nama} diperbarui.` + (kode === a.kode ? "" : `\nUsername login sekarang ${kode}. Password tidak berubah.`)
    : `${nama} ditugaskan di ${label}.` + (data ? "\n\n" + infoLogin(kode, data) : "\nLogin tetap memakai akun yang sudah ada."));
});

$("ad-batal").addEventListener("click", () => modeAsdos(null));

$("ad-reset").addEventListener("click", async () => {
  const a = AD.ubah; if (!a) return;
  if (!(await popup("Reset password?", `Password ${a.nama} (${a.kode}) diganti dengan password awal yang baru. Password lamanya tidak berlaku lagi.`,
    [{ label: "Tidak", nilai: false }, { label: "Reset", nilai: true, kelas: "primary" }]))) return;
  const { data, error } = await sb.rpc("admin_reset_password_asdos", { p_asdos: a.id });
  if (error) return gagalAsdos("Gagal mereset", error);
  popup("Password direset", infoLogin(a.kode, data));
});

async function hapusAsdos(a) {
  const terakhir = AD.list.filter((x) => x.id === a.id).length === 1;
  const ya = await popup("Apakah Anda yakin?", terakhir
    ? `${a.nama} (${a.kode}) akan dihapus dan akun loginnya tidak bisa dipakai lagi. Nilai mahasiswa yang sudah dimasukkan tetap ada.`
    : `${a.nama} (${a.kode}) tidak lagi menjadi asdos di ${namaKelasAsdos(a.kelas_id)}. Akun login dan MK lainnya tetap ada.`,
    [{ label: "Tidak", nilai: false }, { label: "Yakin", nilai: true, kelas: "bahaya" }]);
  if (!ya) return;
  const { data, error } = await sb.rpc("admin_hapus_asdos", { p_asdos: a.id, p_kelas: a.kelas_id });
  if (error) return gagalAsdos("Gagal menghapus", error);
  modeAsdos(null);
  await segarkanAsdos();
  popup("Berhasil", data ? `${a.nama} berhasil dihapus.` : `${a.nama} dilepas dari MK itu.`);
}

document.querySelector('#menu-admin [data-halaman="Halaman_Kelola_AsDos"]').addEventListener("click", () => muatAsdos().catch(() => {}));

(async () => { await wajibLogin("admin"); await muatAsdos(); })();
