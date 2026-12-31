// Halaman Kelola Mahasiswa: impor dari Excel, tambah satu mahasiswa, ubah, hapus (satu atau beberapa), reset password.
const MHS = { list: [], kelas: [], buku: null, impor: [], pilih: new Set() }; // pilih = id yang diceklis

// Hanya MK yang sudah punya kelas; `ikut` = kelas yang sedang diikuti, tetap tampil walau belum bernama.
const opsiKelas = (ikut = []) => MHS.kelas.filter((k) => k.nama_kelas || ikut.includes(k.id)).map((k) => el("option", { value: k.id }, namaKelas(k)));

async function muatMhs() {
  const kelas = cek(await sb.from("kelas").select("*").order("semester", { ascending: false }).order("nama_mk").order("nama_kelas"));
  const list = [];
  for (let dari = 0; ; dari += 1000) { // Supabase membatasi 1000 baris per permintaan
    const baris = cek(await sb.from("profiles").select("id,nim,nama,wajib_ganti_password,created_at").eq("role", "mahasiswa").not("nim", "is", null)
      .order("nim").range(dari, dari + 999));
    list.push(...baris);
    if (baris.length < 1000) break;
  }
  MHS.list = list; MHS.kelas = kelas;
  MHS.pilih = new Set(list.map((m) => m.id).filter((id) => MHS.pilih.has(id)));
  for (const id of ["mhs-kelas", "mhs-kelas-satu"]) {
    const sel = $(id), lama = sel.value;
    sel.replaceChildren(el("option", { value: "" }, opsiKelas().length ? "--- Pilih Kelas ---" : "Belum ada kelas"),
      ...opsiKelas());
    if (kelas.some((k) => k.id === lama)) sel.value = lama;
  }
  renderMhs();
}

// Muat ulang setelah data berubah. Kelola Semua dilewati bila di sana ada nilai yang belum disimpan.
async function segarkanMhs() {
  try { await muatMhs(); } catch {}
  if (!S.ubah.size) segarkanKelolaSemua();
}

function gagalMhs(judul, error, berkas = "kelola-mahasiswa.sql") {
  const perluSQL = error.code === "PGRST202";
  return popup(judul, perluSQL
    ? `Database perlu diperbarui dulu. Jalankan isi ${berkas} sekali di Supabase → SQL Editor, lalu coba lagi.`
    : error.message);
}

// ---------- tabel ----------
const saringMhs = saringTanggal("mhs", () => renderMhs());

// Pencarian mencakup semua tanggal; rentang semula dikembalikan saat kotak cari dikosongkan.
let tanggalSemula = null;
$("mhs-cari").addEventListener("input", (e) => {
  const dari = $("mhs-dari"), sampai = $("mhs-sampai");
  if (e.target.value.trim()) {
    if (!tanggalSemula) { tanggalSemula = [dari.value, sampai.value]; dari.value = sampai.value = ""; }
  } else if (tanggalSemula) {
    if (!dari.value && !sampai.value) [dari.value, sampai.value] = tanggalSemula;
    tanggalSemula = null;
  }
  renderMhs();
});

function tampilMhs() {
  const kata = $("mhs-cari").value.toLowerCase().split(/\s+/).filter(Boolean);
  return MHS.list.filter((m) => saringMhs.cocok(m.created_at) && kata.every((k) => `${m.nim} ${m.nama}`.toLowerCase().includes(k)));
}

// Ceklis tetap tersimpan walau barisnya tersembunyi oleh pencarian; jumlah yang tersembunyi disebutkan.
function renderPilih() {
  const tampil = tampilMhs(), n = MHS.pilih.size, terlihat = tampil.filter((m) => MHS.pilih.has(m.id)).length;
  const semua = $("mhs-pilih-semua");
  semua.checked = terlihat > 0 && terlihat === tampil.length;
  semua.indeterminate = terlihat > 0 && terlihat < tampil.length;
  semua.disabled = !tampil.length;
  $("mhs-pilih-info").textContent = n ? `${n} mahasiswa dipilih` + (n > terlihat ? ` (${n - terlihat} tidak tampil di tabel)` : "") : "Ceklis mahasiswa untuk menghapus beberapa sekaligus.";
  $("mhs-batal-pilih").classList.toggle("hidden", !n);
  $("mhs-hapus-pilih").classList.toggle("hidden", !n);
}
$("mhs-batal-pilih").addEventListener("click", () => { MHS.pilih.clear(); renderMhs(); });

function renderMhs() {
  const list = tampilMhs();
  const kosong = !MHS.list.length ? "Belum ada mahasiswa." : $("mhs-cari").value.trim() ? "Tidak ada mahasiswa yang cocok dengan pencarian ini." : saringMhs.pesanKosong("mahasiswa");
  const ceklis = (label, attrs) => el("label", {}, el("input", { type: "checkbox", "aria-label": label, ...attrs }));
  const pilih = (m, ya) => MHS.pilih[ya ? "add" : "delete"](m.id);
  $("mhs-jml").textContent = list.length;
  $("mhs-tabel").replaceChildren(
    el("thead", {}, el("tr", {},
      el("th", { class: "k-cek" }, ceklis("Pilih semua yang tampil", { id: "mhs-pilih-semua", onchange: (e) => { list.forEach((m) => pilih(m, e.target.checked)); renderMhs(); $("mhs-pilih-semua").focus(); } })),
      el("th", {}, "NIM"), el("th", {}, "Nama"), el("th", {}, "Aksi"))),
    el("tbody", {}, list.length ? list.map((m) => el("tr", {},
      el("td", { class: "k-cek" }, ceklis(`Pilih ${m.nama}`, { checked: MHS.pilih.has(m.id), onchange: (e) => { pilih(m, e.target.checked); renderPilih(); } })),
      el("td", {}, m.nim), el("td", {}, m.nama),
      el("td", {},
        el("button", { "aria-label": `Ubah ${m.nama}`, onclick: () => ubahMhs(m) }, "Ubah"),
        el("button", { class: "danger", "aria-label": `Hapus ${m.nama}`, onclick: () => hapusMhs(m) }, "Hapus"),
        el("button", { "aria-label": `Reset password ${m.nama}`, onclick: () => resetMhs(m) }, "Reset Password"))))
      : el("tr", {}, el("td", { colspan: 4, class: "muted" }, kosong))));
  renderPilih();
}

// ---------- pop-up ubah ----------
async function ubahMhs(m) {
  const { data, error } = await sb.from("peserta").select("kelas_id").eq("mahasiswa_id", m.id);
  if (error) return gagalMhs("Gagal membuka data", error);
  if (document.querySelector(".modal-latar")) return; // tombol terklik dua kali
  const ikut = MHS.kelas.map((k) => k.id).filter((id) => data.some((p) => p.kelas_id === id));
  const nim = el("input", { id: "ubah-nim", value: m.nim, inputmode: "numeric" });
  const nama = el("input", { id: "ubah-nama", value: m.nama });
  // Satu kotak per kelas yang diikuti, supaya jelas kelas mana yang dipindah.
  const kelas = (ikut.length ? ikut : [""]).map((id, i) => {
    const sel = el("select", { id: "ubah-kelas-" + i }, id ? null : el("option", { value: "" }, "--- Pilih Kelas ---"), opsiKelas(ikut));
    sel.value = id;
    return sel;
  });
  const simpan = el("button", { class: "primary" }, "Ubah"), batal = el("button", { type: "button", onclick: () => tutup() }, "Batal");
  const latar = el("div", { class: "modal-latar" }, el("form", { class: "modal", role: "dialog", "aria-modal": "true", "aria-label": "Ubah Mahasiswa", autocomplete: "off",
    onsubmit: async (e) => {
      e.preventDefault();
      simpan.disabled = batal.disabled = true;
      try { await simpanUbahMhs(m, ikut, nim.value, nama.value, kelas.map((s) => s.value).filter(Boolean), tutup); }
      finally { simpan.disabled = batal.disabled = false; }
    } },
    el("h3", {}, "Ubah Mahasiswa"),
    el("label", { for: "ubah-nim" }, "NIM"), nim,
    el("label", { for: "ubah-nama" }, "Nama"), nama,
    kelas.flatMap((sel, i) => [el("label", { for: sel.id }, kelas.length > 1 ? `Kelas ${i + 1}` : "Kelas"), sel]),
    el("div", { class: "tombol" }, batal, simpan)));
  const esc = (e) => { if (e.key === "Escape" && !simpan.disabled && !latar.nextElementSibling?.matches(".modal-latar")) tutup(); };
  function tutup() { latar.remove(); document.removeEventListener("keydown", esc); }
  document.addEventListener("keydown", esc);
  document.body.append(latar);
  nama.focus();
}

async function simpanUbahMhs(m, ikut, nim, nama, pilih, tutup) {
  const data = periksaMhs(nim, nama); if (!data) return;
  const ada = MHS.list.find((x) => x.nim === data.nim && x.id !== m.id);
  if (ada) return popup("NIM sudah terdaftar", `NIM ${data.nim} sudah dipakai ${ada.nama}.`);
  if (new Set(pilih).size !== pilih.length) return popup("Kelas dobel", "Kelas yang sama dipilih lebih dari sekali.");
  const masuk = pilih.filter((id) => !ikut.includes(id)), keluar = ikut.filter((id) => !pilih.includes(id));
  const sebut = (ids) => ids.map((id) => namaKelas(MHS.kelas.find((k) => k.id === id))).join("; ");
  if (keluar.length && !(await popup("Pindah kelas?",
    `${data.nama} dipindah dari ${sebut(keluar)} ke ${sebut(masuk)}.\n\nNilai di kelas lama tidak ikut pindah dan tidak tampil lagi. Nilai itu tetap tersimpan, dan muncul lagi kalau mahasiswa ini dikembalikan ke kelas lamanya.`,
    [{ label: "Tidak", nilai: false }, { label: "Pindahkan", nilai: true, kelas: "primary" }]))) return;

  const { error } = await sb.rpc("admin_ubah_mahasiswa", { p_mahasiswa: m.id, p_nim: data.nim, p_nama: data.nama });
  if (error) return gagalMhs("Gagal mengubah", error);
  // Masukkan ke kelas baru dulu, baru keluarkan dari yang lama, supaya tidak sempat tanpa kelas bila gagal di tengah.
  let galat = null;
  if (masuk.length) ({ error: galat } = await sb.from("peserta").upsert(masuk.map((kelas_id) => ({ kelas_id, mahasiswa_id: m.id })), { ignoreDuplicates: true }));
  if (!galat && keluar.length) ({ error: galat } = await sb.from("peserta").delete().eq("mahasiswa_id", m.id).in("kelas_id", keluar));
  await segarkanMhs();
  if (galat) return popup("Kelas belum berubah", `NIM dan nama sudah tersimpan, tapi kelasnya gagal diubah: ${galat.message}\nTekan Ubah sekali lagi.`);
  tutup();
  popup("Berhasil", `Data ${data.nama} diperbarui.` + (data.nim === m.nim ? "" :
    `\nUsername login sekarang ${data.nim}. ` + (m.wajib_ganti_password ? `Password awal: ${data.nim.slice(-6)}.` : "Password tetap yang dibuat mahasiswa sendiri.")));
}

function periksaMhs(nim, nama) {
  nim = nim.trim(); nama = nama.trim();
  if (!nim || !nama) { popup("Isian belum lengkap", "Isi NIM dan Nama dulu."); return null; }
  if (!/^\d{6,}$/.test(nim)) { popup("NIM tidak sesuai", "NIM hanya boleh berisi angka, minimal 6 digit."); return null; }
  return { nim, nama };
}

async function hapusMhs(m) {
  const ya = await popup("Apakah Anda yakin?",
    `${m.nama} (${m.nim}) akan dihapus. Akun login, keikutsertaan di semua kelas, dan semua nilainya ikut hilang dan tidak bisa dikembalikan.`,
    [{ label: "Tidak", nilai: false }, { label: "Yakin", nilai: true, kelas: "bahaya" }]);
  if (!ya) return;
  const { error } = await sb.rpc("admin_hapus_mahasiswa", { p_mahasiswa: m.id });
  if (error) return gagalMhs("Gagal menghapus", error);
  await segarkanMhs();
  popup("Berhasil", `${m.nama} berhasil dihapus.`);
}

$("mhs-hapus-pilih").addEventListener("click", async (e) => {
  const btn = e.target, pilih = MHS.list.filter((m) => MHS.pilih.has(m.id));
  if (!pilih.length) return;
  const ya = await popup(`Hapus ${pilih.length} mahasiswa?`,
    `Akun login, keikutsertaan di semua kelas, dan semua nilai mereka ikut hilang dan tidak bisa dikembalikan.\n\n${pilih.map((m) => `• ${m.nama} (${m.nim})`).join("\n")}`,
    [{ label: "Tidak", nilai: false }, { label: `Ya, hapus ${pilih.length}`, nilai: true, kelas: "bahaya" }]);
  if (!ya) return;
  let hapus = 0, galat = null;
  btn.disabled = true;
  for (const m of pilih) {
    btn.textContent = `Menghapus ${hapus + 1}/${pilih.length}…`;
    ({ error: galat } = await sb.rpc("admin_hapus_mahasiswa", { p_mahasiswa: m.id }));
    if (galat) break;
    hapus++;
  }
  btn.textContent = "Hapus yang dipilih"; btn.disabled = false;
  await segarkanMhs();
  if (galat) return hapus ? popup("Penghapusan berhenti", `${hapus} dari ${pilih.length} mahasiswa sudah dihapus. Penyebab: ${galat.message}\nSisanya masih diceklis, tekan "Hapus yang dipilih" untuk melanjutkan.`) : gagalMhs("Gagal menghapus", galat);
  popup("Berhasil", `${hapus} mahasiswa berhasil dihapus.`);
});

const resetMhs = (m) => popupResetPassword(m.nama, m.nim, async (password) => {
  const { error } = await sb.rpc("admin_atur_password_mahasiswa", { p_mahasiswa: m.id, p_password: password });
  if (error) { gagalMhs("Gagal mereset", error, "reset-password-mahasiswa.sql"); return false; }
  await segarkanMhs();
  return true;
});

// ---------- tambah satu ----------
$("mhs-tambah").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, data = periksaMhs(f.nim.value, f.nama.value); if (!data) return;
  const ada = MHS.list.find((m) => m.nim === data.nim);
  if (ada) return popup("NIM sudah terdaftar", `NIM ${data.nim} sudah dipakai ${ada.nama}. Untuk mengubah datanya, cari NIM-nya di Data Mahasiswa, lalu tekan Ubah.`);
  if (!f.kelas.value) return popup("Pilih kelas dulu", opsiKelas().length
    ? "Pilih kelas untuk mahasiswa ini di kotak \"Pilih Kelas\"." : "Belum ada kelas. Tambahkan dulu di Kelola Mata Kuliah, bagian Plotting MK - Kelas.");
  const label = f.kelas.selectedOptions[0].textContent;
  const btn = e.submitter; btn.disabled = true;
  const { error } = await sb.rpc("admin_impor_peserta", { p_kelas: f.kelas.value, p_rows: [data] });
  btn.disabled = false;
  if (error) return gagalMhs("Gagal menambah", error);
  f.reset();
  await segarkanMhs();
  popup("Berhasil", `${data.nama} ditambahkan ke ${label}. Password awal: ${data.nim.slice(-6)}.`);
});

// ---------- impor ----------
$("mhs-file").addEventListener("change", async (e) => {
  MHS.buku = null; MHS.impor = [];
  $("mhs-sheet-kotak").classList.add("hidden");
  const file = e.target.files[0];
  if (!file) { $("mhs-info").textContent = "Belum ada file yang dipilih."; return; }
  try { MHS.buku = XLSX.read(await file.arrayBuffer()); }
  catch { $("mhs-info").textContent = "File tidak bisa dibaca. Pakai file .xlsx atau .xls."; return; }
  // Hanya sheet yang punya kolom NIM dan Nama; pilihan sheet muncul bila lebih dari satu.
  const cocok = MHS.buku.SheetNames.filter((n) => mahasiswaDariSheet(MHS.buku.Sheets[n])?.length);
  if (!cocok.length) { $("mhs-info").textContent = "Kolom NIM dan Nama tidak ditemukan di file ini."; return; }
  $("mhs-sheet").replaceChildren(...cocok.map((n) => el("option", { value: n }, n)));
  $("mhs-sheet-kotak").classList.toggle("hidden", cocok.length < 2);
  bacaSheetMhs();
});
$("mhs-sheet").addEventListener("change", bacaSheetMhs);

function bacaSheetMhs() {
  MHS.impor = mahasiswaDariSheet(MHS.buku.Sheets[$("mhs-sheet").value]) || [];
  $("mhs-info").textContent = `Ditemukan ${MHS.impor.length} mahasiswa. Contoh: ` +
    MHS.impor.slice(0, 3).map((m) => `${m.nim} ${m.nama}`).join("; ") + (MHS.impor.length > 3 ? "; …" : "");
}

$("mhs-impor").addEventListener("submit", async (e) => {
  e.preventDefault();
  const kelas = $("mhs-kelas"), data = MHS.impor, btn = $("mhs-impor-btn");
  if (!data.length) return popup("Belum ada data", "Pilih file Excel yang punya kolom NIM dan Nama dulu.");
  if (!kelas.value) return popup("Pilih kelas dulu", "Pilih kelas tujuan di kotak \"Pilih Kelas\".");
  const id = kelas.value, label = kelas.selectedOptions[0].textContent;
  if (!(await nimBolehDisimpan(data))) return;
  let masuk = 0, galat = null;
  btn.disabled = true;
  for (let i = 0; i < data.length && !galat; i += 25) {
    btn.textContent = `${Math.min(i + 25, data.length)}/${data.length}…`;
    const potong = data.slice(i, i + 25);
    ({ error: galat } = await sb.rpc("admin_impor_peserta", { p_kelas: id, p_rows: potong }));
    if (!galat) masuk += potong.length;
  }
  btn.textContent = "Impor"; btn.disabled = false;
  await segarkanMhs();
  if (galat) return popup("Impor berhenti", `${masuk} dari ${data.length} mahasiswa sudah masuk. Penyebab: ${galat.message}\nImpor file yang sama lagi aman, tidak akan dobel.`);
  e.target.reset(); MHS.buku = null; MHS.impor = [];
  $("mhs-sheet-kotak").classList.add("hidden"); $("mhs-info").textContent = "";
  popup("Berhasil", `${masuk} mahasiswa diimpor ke ${label}.`);
});

document.querySelector('#menu-admin [data-halaman="Halaman_Kelola_Mahasiswa"]').addEventListener("click", () => muatMhs().catch(() => {}));

(async () => { await wajibLogin("admin"); await muatMhs(); })();
