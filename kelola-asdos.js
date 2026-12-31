// Halaman Kelola AsDos: tugaskan asisten dosen ke MK. Satu baris tabel = satu penugasan.
const AD = { list: [], kelas: [], perluSQL: false };

// [{ id, kode, nama, awal (masih password awal), kelas_id, created_at (kapan ditugaskan) }]; asdos yang MK-nya sudah dihapus tetap muncul dengan kelas_id null.
async function ambilAsdos() {
  const [orang, tugas] = await Promise.all([
    sb.from("profiles").select("id,kode_asdos,nama,wajib_ganti_password,created_at").eq("role", "asdos").order("kode_asdos"),
    sb.from("asdos_kelas").select("asdos_id,kelas_id,created_at"),
  ]);
  const galat = orang.error || tugas.error;
  AD.perluSQL = !!galat && (galat.code === "PGRST205" || galat.code === "42P01" || galat.code === "42703");
  if (AD.perluSQL) return []; // kelola-asdos.sql belum dijalankan; halaman lain tetap harus jalan
  cek(orang); cek(tugas);
  return orang.data.flatMap((o) => {
    const milik = tugas.data.filter((t) => t.asdos_id === o.id);
    return (milik.length ? milik : [{ kelas_id: null, created_at: o.created_at }]).map((t) => ({ id: o.id, kode: o.kode_asdos, nama: o.nama, awal: o.wajib_ganti_password, kelas_id: t.kelas_id, created_at: t.created_at }));
  });
}

async function muatAsdos() {
  AD.kelas = cek(await sb.from("kelas").select("*").order("semester", { ascending: false }).order("nama_mk").order("nama_kelas"));
  AD.list = await ambilAsdos();
  const sel = $("ad-kelas"), lama = sel.value;
  sel.replaceChildren(...opsiKelasAsdos());
  if (AD.kelas.some((k) => k.id === lama)) sel.value = lama;
  renderAsdos();
}

// Hanya MK yang sudah punya kelas; `tetap` = kelas yang sedang dipegang, tetap tampil walau belum bernama.
const kelasAsdos = (tetap) => AD.kelas.filter((k) => k.nama_kelas || k.id === tetap);
const opsiKelasAsdos = (tetap) => [el("option", { value: "" }, kelasAsdos(tetap).length ? "--- Pilih Kelas ---" : "Belum ada kelas"),
  ...kelasAsdos(tetap).map((k) => el("option", { value: k.id }, namaKelas(k)))];
const namaKelasAsdos = (id) => { const k = AD.kelas.find((k) => k.id === id); return k ? namaKelas(k) : "–"; };
const PESAN_SQL_ASDOS = "Database perlu diperbarui dulu. Jalankan isi kelola-asdos.sql sekali di Supabase → SQL Editor, lalu muat ulang halaman ini.";
const gagalAsdos = (judul, error) => popup(judul, error.code === "PGRST202" ? PESAN_SQL_ASDOS : error.message);

const saringAsdos = saringTanggal("ad", () => renderAsdos());

function renderAsdos() {
  const urut = AD.list.filter((a) => saringAsdos.cocok(a.created_at)).sort((a, b) => a.kode.localeCompare(b.kode, "id", { numeric: true }) || namaKelasAsdos(a.kelas_id).localeCompare(namaKelasAsdos(b.kelas_id)));
  $("ad-jml").textContent = urut.length;
  $("ad-tabel").replaceChildren(
    el("thead", {}, el("tr", {}, el("th", {}, "Kode Asdos"), el("th", {}, "Nama"), el("th", {}, "Kelas"), el("th", {}, "Aksi"))),
    el("tbody", {}, urut.length ? urut.map((a) => el("tr", {},
      el("td", {}, a.kode), el("td", {}, a.nama), el("td", {}, namaKelasAsdos(a.kelas_id)),
      el("td", {},
        el("button", { "aria-label": `Ubah ${a.nama}`, onclick: () => ubahAsdos(a) }, "Ubah"),
        el("button", { class: "danger", "aria-label": `Hapus ${a.nama}`, onclick: () => hapusAsdos(a) }, "Hapus"),
        el("button", { "aria-label": `Reset password ${a.nama}`, onclick: () => resetAsdos(a) }, "Reset Password"))))
      : el("tr", {}, el("td", { colspan: 4, class: "muted" }, AD.perluSQL ? PESAN_SQL_ASDOS : AD.list.length ? saringAsdos.pesanKosong("asisten dosen") : "Belum ada asisten dosen."))));
}

async function segarkanAsdos() { try { await muatAsdos(); await muatMK(); } catch {} }

// Periksa isian; `a` = baris yang sedang diubah, kosong saat menambah. null = ada yang salah.
function periksaAsdos(kode, nama, kelas, a) {
  kode = kode.trim().toUpperCase(); nama = nama.trim();
  if (AD.perluSQL) { popup("Database perlu diperbarui", PESAN_SQL_ASDOS); return null; }
  if (!kode || !nama) { popup("Isian belum lengkap", "Isi Kode Asdos dan Nama dulu."); return null; }
  if (!/^[A-Z0-9]{2,20}$/.test(kode) || !/[A-Z]/.test(kode)) { popup("Kode Asdos tidak sesuai", "Kode Asdos berisi 2–20 huruf atau angka tanpa spasi, dan minimal ada satu huruf."); return null; }
  if (!kelas) { popup("Pilih kelas dulu", kelasAsdos().length ? "Pilih kelas yang dipegang asdos ini di kotak \"Kelas\"." : "Belum ada kelas. Tambahkan dulu di Kelola Mata Kuliah, bagian Plotting MK - Kelas."); return null; }
  if (AD.list.some((x) => x.kode === kode && x.kelas_id === kelas && x !== a)) { popup("Sudah terdaftar", `${kode} sudah menjadi asdos di ${namaKelasAsdos(kelas)}. Kalau tidak terlihat di tabel, tekan "Semua tanggal".`); return null; }
  return { kode, nama, kelas };
}

// ---------- tambah ----------
$("ad-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, d = periksaAsdos(f.kode.value, f.nama.value, f.kelas.value); if (!d) return;
  const label = namaKelasAsdos(d.kelas), pemilik = AD.list.find((x) => x.kode === d.kode);
  if (pemilik) {
    if (!(await popup("Tambahkan MK untuk asdos ini?", `Kode ${d.kode} sudah terdaftar atas nama ${pemilik.nama}. Tugaskan ${pemilik.nama} juga di ${label}?`,
      [{ label: "Tidak", nilai: false }, { label: "Tugaskan", nilai: true, kelas: "primary" }]))) return;
    d.nama = pemilik.nama;
  }
  const btn = $("ad-tambah"); btn.disabled = true;
  const { data, error } = await sb.rpc("admin_tambah_asdos", { p_kode: d.kode, p_nama: d.nama, p_kelas: d.kelas });
  btn.disabled = false;
  if (error) return gagalAsdos("Gagal menambah", error);
  f.reset();
  await segarkanAsdos();
  popup("Berhasil", `${d.nama} ditugaskan di ${label}.` + (data
    ? `\n\nUsername login: ${d.kode}\nPassword awal: ${data} (huruf besar)\n\nAsdos diminta membuat password sendiri saat login pertama.`
    : "\nLogin tetap memakai akun yang sudah ada."));
});

// ---------- pop-up ubah dan reset password ----------
function ubahAsdos(a) {
  const kode = el("input", { id: "ubah-ad-kode", value: a.kode, maxlength: 20, autocapitalize: "characters" });
  const nama = el("input", { id: "ubah-ad-nama", value: a.nama });
  const kelas = el("select", { id: "ubah-ad-kelas" }, opsiKelasAsdos(a.kelas_id));
  kelas.value = a.kelas_id || "";
  popupForm("Ubah Asisten Dosen", "Ubah", [
    el("label", { for: "ubah-ad-kode" }, "Kode Asdos"), kode,
    el("label", { for: "ubah-ad-nama" }, "Nama"), nama,
    el("label", { for: "ubah-ad-kelas" }, "Kelas"), kelas,
  ], async (tutup) => {
    const d = periksaAsdos(kode.value, nama.value, kelas.value, a); if (!d) return;
    const pemilik = AD.list.find((x) => x.kode === d.kode && x.id !== a.id);
    if (pemilik) return popup("Kode sudah dipakai", `Kode Asdos ${d.kode} sudah dipakai ${pemilik.nama}.`);
    const { error } = await sb.rpc("admin_ubah_asdos", { p_asdos: a.id, p_kelas_lama: a.kelas_id, p_kode: d.kode, p_nama: d.nama, p_kelas: d.kelas });
    if (error) return gagalAsdos("Gagal mengubah", error);
    tutup();
    await segarkanAsdos();
    popup("Berhasil", `Data ${d.nama} diperbarui.` + (d.kode === a.kode ? "" :
      `\nUsername login sekarang ${d.kode}. ` + (a.awal ? `Password awal: ${d.kode}.` : "Password tidak berubah.")));
  });
}

const resetAsdos = (a) => popupResetPassword(a.nama, a.kode, async (password) => {
  const { error } = await sb.rpc("admin_reset_password_asdos", { p_asdos: a.id, p_password: password });
  if (error) { gagalAsdos("Gagal mereset", error); return false; }
  await segarkanAsdos();
  return true;
});

// ---------- hapus ----------
async function hapusAsdos(a) {
  const terakhir = AD.list.filter((x) => x.id === a.id).length === 1;
  const ya = await popup("Apakah Anda yakin?", terakhir
    ? `${a.nama} (${a.kode}) akan dihapus dan akun loginnya tidak bisa dipakai lagi. Nilai mahasiswa yang sudah dimasukkan tetap ada.`
    : `${a.nama} (${a.kode}) tidak lagi menjadi asdos di ${namaKelasAsdos(a.kelas_id)}. Akun login dan MK lainnya tetap ada.`,
    [{ label: "Tidak", nilai: false }, { label: "Yakin", nilai: true, kelas: "bahaya" }]);
  if (!ya) return;
  const { data, error } = await sb.rpc("admin_hapus_asdos", { p_asdos: a.id, p_kelas: a.kelas_id });
  if (error) return gagalAsdos("Gagal menghapus", error);
  await segarkanAsdos();
  popup("Berhasil", data ? `${a.nama} berhasil dihapus.` : `${a.nama} dilepas dari MK itu.`);
}

document.querySelector('#menu-admin [data-halaman="Halaman_Kelola_AsDos"]').addEventListener("click", () => muatAsdos().catch(() => {}));

(async () => { await wajibLogin("admin"); await muatAsdos(); })();
