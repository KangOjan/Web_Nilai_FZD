// Halaman Kelola Mahasiswa: impor dari Excel, tambah satu mahasiswa, ubah, hapus.
const MHS = { list: [], kelas: [], buku: null, impor: [], edit: null };

async function muatMhs() {
  const kelas = cek(await sb.from("kelas").select("*").order("semester", { ascending: false }).order("nama_mk").order("nama_kelas"));
  const list = [];
  for (let dari = 0; ; dari += 1000) { // Supabase membatasi 1000 baris per permintaan
    const baris = cek(await sb.from("profiles").select("id,nim,nama").eq("role", "mahasiswa").not("nim", "is", null)
      .order("nim").range(dari, dari + 999));
    list.push(...baris);
    if (baris.length < 1000) break;
  }
  MHS.list = list; MHS.kelas = kelas;
  for (const id of ["mhs-kelas", "mhs-kelas-satu"]) {
    const sel = $(id), lama = sel.value;
    sel.replaceChildren(el("option", { value: "" }, kelas.length ? "--- Pilih Kelas ---" : "Belum ada kelas"),
      ...kelas.map((k) => el("option", { value: k.id }, namaKelas(k))));
    if (kelas.some((k) => k.id === lama)) sel.value = lama;
  }
  renderMhs();
}

// Muat ulang setelah data berubah. Kelola Semua dilewati bila di sana ada nilai yang belum disimpan.
async function segarkanMhs() {
  try { await muatMhs(); } catch {}
  if (!S.ubah.size) segarkanKelolaSemua();
}

function gagalMhs(judul, error) {
  const perluSQL = error.code === "PGRST202";
  return popup(judul, perluSQL
    ? "Database perlu diperbarui dulu. Jalankan isi kelola-mahasiswa.sql sekali di Supabase → SQL Editor, lalu coba lagi."
    : error.message);
}

// ---------- tabel ----------
function renderMhs() {
  $("mhs-jml").textContent = MHS.list.length;
  $("mhs-tabel").replaceChildren(
    el("thead", {}, el("tr", {}, el("th", {}, "NIM"), el("th", {}, "Nama"), el("th", {}, "Aksi"))),
    el("tbody", {}, MHS.list.length ? MHS.list.map((m) => m.id === MHS.edit ? barisUbah(m) : el("tr", {},
      el("td", {}, m.nim), el("td", {}, m.nama),
      el("td", {},
        el("button", { "aria-label": `Ubah ${m.nama}`, onclick: () => { MHS.edit = m.id; renderMhs(); $("mhs-ubah-nama").focus(); } }, "Ubah"),
        el("button", { class: "danger", "aria-label": `Hapus ${m.nama}`, onclick: () => hapusMhs(m) }, "Hapus"))))
      : el("tr", {}, el("td", { colspan: 3, class: "muted" }, "Belum ada mahasiswa."))));
}

function barisUbah(m) {
  const nim = el("input", { value: m.nim, inputmode: "numeric", "aria-label": "NIM" });
  const nama = el("input", { id: "mhs-ubah-nama", value: m.nama, "aria-label": "Nama" });
  const batal = () => { MHS.edit = null; renderMhs(); };
  const simpan = el("button", { class: "primary", onclick: async () => {
    const data = periksaMhs(nim.value, nama.value); if (!data) return;
    simpan.disabled = true;
    const { error } = await sb.rpc("admin_ubah_mahasiswa", { p_mahasiswa: m.id, p_nim: data.nim, p_nama: data.nama });
    simpan.disabled = false;
    if (error) return gagalMhs("Gagal mengubah", error);
    MHS.edit = null;
    await segarkanMhs();
    popup("Tersimpan", `Data ${data.nama} diperbarui.` + (data.nim !== m.nim ? ` Username login sekarang ${data.nim}.` : ""));
  } }, "Simpan");
  const tombol = (e) => { if (e.key === "Enter") { e.preventDefault(); simpan.click(); } else if (e.key === "Escape") batal(); };
  nim.addEventListener("keydown", tombol); nama.addEventListener("keydown", tombol);
  return el("tr", {}, el("td", {}, nim), el("td", {}, nama), el("td", {}, simpan, el("button", { onclick: batal }, "Batal")));
}

function periksaMhs(nim, nama) {
  nim = nim.trim(); nama = nama.trim();
  if (!nim || !nama) { popup("Isian belum lengkap", "Isi NIM dan Nama dulu."); return null; }
  if (!/^\d{4,}$/.test(nim)) { popup("NIM tidak sesuai", "NIM hanya boleh berisi angka, minimal 4 digit."); return null; }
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

// ---------- tambah satu ----------
$("mhs-tambah").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, data = periksaMhs(f.nim.value, f.nama.value); if (!data) return;
  const ada = MHS.list.find((m) => m.nim === data.nim);
  if (ada) return popup("NIM sudah terdaftar", `NIM ${data.nim} sudah dipakai ${ada.nama}. Pakai tombol Ubah untuk mengganti namanya.`);
  if (!f.kelas.value) return popup("Pilih kelas dulu", MHS.kelas.length
    ? "Pilih kelas untuk mahasiswa ini di kotak \"Pilih Kelas\"." : "Belum ada kelas. Buat dulu di menu Kelola Mata Kuliah.");
  const label = f.kelas.selectedOptions[0].textContent;
  const btn = e.submitter; btn.disabled = true;
  const { error } = await sb.rpc("admin_impor_peserta", { p_kelas: f.kelas.value, p_rows: [data] });
  btn.disabled = false;
  if (error) return gagalMhs("Gagal menambah", error);
  f.reset();
  await segarkanMhs();
  popup("Berhasil", `${data.nama} ditambahkan ke ${label}. Password awal: ${data.nim.slice(-4)}.`);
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
