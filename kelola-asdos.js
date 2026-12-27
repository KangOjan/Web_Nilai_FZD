// Halaman Kelola AsDos: tugaskan asisten dosen ke MK. Satu baris tabel = satu penugasan.
const AD = { list: [], kelas: [], perluSQL: false };

// [{ id, kode, nama, awal (masih password awal), kelas_id }]; asdos yang MK-nya sudah dihapus tetap muncul dengan kelas_id null.
async function ambilAsdos() {
  const [orang, tugas] = await Promise.all([
    sb.from("profiles").select("id,kode_asdos,nama,wajib_ganti_password").eq("role", "asdos").order("kode_asdos"),
    sb.from("asdos_kelas").select("asdos_id,kelas_id"),
  ]);
  const galat = orang.error || tugas.error;
  AD.perluSQL = !!galat && (galat.code === "PGRST205" || galat.code === "42P01" || galat.code === "42703");
  if (AD.perluSQL) return []; // kelola-asdos.sql belum dijalankan; halaman lain tetap harus jalan
  cek(orang); cek(tugas);
  return orang.data.flatMap((o) => {
    const milik = tugas.data.filter((t) => t.asdos_id === o.id);
    return (milik.length ? milik : [{ kelas_id: null }]).map((t) => ({ id: o.id, kode: o.kode_asdos, nama: o.nama, awal: o.wajib_ganti_password, kelas_id: t.kelas_id }));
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

const opsiKelasAsdos = () => [el("option", { value: "" }, AD.kelas.length ? "--- Pilih Kelas ---" : "Belum ada kelas"),
  ...AD.kelas.map((k) => el("option", { value: k.id }, namaKelas(k)))];
const namaKelasAsdos = (id) => { const k = AD.kelas.find((k) => k.id === id); return k ? namaKelas(k) : "–"; };
const PESAN_SQL_ASDOS = "Database perlu diperbarui dulu. Jalankan isi kelola-asdos.sql sekali di Supabase → SQL Editor, lalu muat ulang halaman ini.";
const gagalAsdos = (judul, error) => popup(judul, error.code === "PGRST202" ? PESAN_SQL_ASDOS : error.message);

function renderAsdos() {
  const urut = [...AD.list].sort((a, b) => a.kode.localeCompare(b.kode, "id", { numeric: true }) || namaKelasAsdos(a.kelas_id).localeCompare(namaKelasAsdos(b.kelas_id)));
  $("ad-jml").textContent = urut.length;
  $("ad-tabel").replaceChildren(
    el("thead", {}, el("tr", {}, el("th", {}, "Kode Asdos"), el("th", {}, "Nama"), el("th", {}, "Kelas"), el("th", {}, "Aksi"))),
    el("tbody", {}, urut.length ? urut.map((a) => el("tr", {},
      el("td", {}, a.kode), el("td", {}, a.nama), el("td", {}, namaKelasAsdos(a.kelas_id)),
      el("td", {},
        el("button", { "aria-label": `Ubah ${a.nama}`, onclick: () => ubahAsdos(a) }, "Ubah"),
        el("button", { class: "danger", "aria-label": `Hapus ${a.nama}`, onclick: () => hapusAsdos(a) }, "Hapus"),
        el("button", { "aria-label": `Reset password ${a.nama}`, onclick: () => resetAsdos(a) }, "Reset Password"))))
      : el("tr", {}, el("td", { colspan: 4, class: "muted" }, AD.perluSQL ? PESAN_SQL_ASDOS : "Belum ada asisten dosen."))));
}

async function segarkanAsdos() { try { await muatAsdos(); await muatMK(); } catch {} }

// Periksa isian; `a` = baris yang sedang diubah, kosong saat menambah. null = ada yang salah.
function periksaAsdos(kode, nama, kelas, a) {
  kode = kode.trim().toUpperCase(); nama = nama.trim();
  if (AD.perluSQL) { popup("Database perlu diperbarui", PESAN_SQL_ASDOS); return null; }
  if (!kode || !nama) { popup("Isian belum lengkap", "Isi Kode Asdos dan Nama dulu."); return null; }
  if (!/^[A-Z0-9]{2,20}$/.test(kode) || !/[A-Z]/.test(kode)) { popup("Kode Asdos tidak sesuai", "Kode Asdos berisi 2–20 huruf atau angka tanpa spasi, dan minimal ada satu huruf."); return null; }
  if (!kelas) { popup("Pilih kelas dulu", AD.kelas.length ? "Pilih kelas yang dipegang asdos ini di kotak \"Kelas\"." : "Belum ada kelas. Buat dulu di menu Kelola Mata Kuliah."); return null; }
  if (AD.list.some((x) => x.kode === kode && x.kelas_id === kelas && x !== a)) { popup("Sudah terdaftar", `${kode} sudah menjadi asdos di ${namaKelasAsdos(kelas)}.`); return null; }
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
// simpan(tutup) dipanggil saat form dikirim; pop-up tetap terbuka sampai tutup() dipanggil.
function formAsdos(judul, tombol, isi, simpan) {
  if (document.querySelector(".modal-latar")) return; // tombol terklik dua kali
  const kirim = el("button", { class: "primary" }, tombol), batal = el("button", { type: "button", onclick: () => tutup() }, "Batal");
  const latar = el("div", { class: "modal-latar" }, el("form", { class: "modal", role: "dialog", "aria-modal": "true", "aria-label": judul, autocomplete: "off",
    onsubmit: async (e) => {
      e.preventDefault();
      kirim.disabled = batal.disabled = true;
      try { await simpan(tutup); } finally { kirim.disabled = batal.disabled = false; }
    } }, el("h3", {}, judul), isi, el("div", { class: "tombol" }, batal, kirim)));
  const esc = (e) => { if (e.key === "Escape" && !kirim.disabled && !latar.nextElementSibling?.matches(".modal-latar")) tutup(); };
  function tutup() { latar.remove(); document.removeEventListener("keydown", esc); }
  document.addEventListener("keydown", esc);
  document.body.append(latar);
  latar.querySelector("input").focus();
}

function ubahAsdos(a) {
  const kode = el("input", { id: "ubah-ad-kode", value: a.kode, maxlength: 20, autocapitalize: "characters" });
  const nama = el("input", { id: "ubah-ad-nama", value: a.nama });
  const kelas = el("select", { id: "ubah-ad-kelas" }, opsiKelasAsdos());
  kelas.value = a.kelas_id || "";
  formAsdos("Ubah Asisten Dosen", "Ubah", [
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

function resetAsdos(a) {
  const isian = (id) => el("input", { id, type: "password", minlength: 6, maxlength: 72, required: true, autocomplete: "new-password" });
  const p1 = isian("reset-ad-1"), p2 = isian("reset-ad-2");
  formAsdos("Reset Password", "Simpan", [
    el("p", { class: "muted" }, `Password baru untuk ${a.nama} (${a.kode}). Boleh sama dengan password sebelumnya.`),
    el("label", { for: "reset-ad-1" }, "Password baru (min. 6 karakter)"), p1,
    el("label", { for: "reset-ad-2" }, "Verifikasi password baru"), p2,
  ], async (tutup) => {
    if (p1.value !== p2.value) return popup("Password tidak sama", "Isi Password baru dan Verifikasi password baru harus sama.");
    const { error } = await sb.rpc("admin_reset_password_asdos", { p_asdos: a.id, p_password: p1.value });
    if (error) return gagalAsdos("Gagal mereset", error);
    tutup();
    await segarkanAsdos();
    popup("Berhasil", `Password ${a.nama} sudah diganti. Login: username ${a.kode} dengan password baru itu.`);
  });
}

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
