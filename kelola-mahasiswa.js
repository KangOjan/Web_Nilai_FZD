// Halaman Kelola Mahasiswa: impor dari Excel, tambah satu mahasiswa, ubah, hapus.
const MHS = { list: [], kelas: [], buku: null, impor: [] };

const opsiKelas = () => MHS.kelas.map((k) => el("option", { value: k.id }, namaKelas(k)));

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
  for (const id of ["mhs-kelas", "mhs-kelas-satu"]) {
    const sel = $(id), lama = sel.value;
    sel.replaceChildren(el("option", { value: "" }, kelas.length ? "--- Pilih Kelas ---" : "Belum ada kelas"),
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

function gagalMhs(judul, error) {
  const perluSQL = error.code === "PGRST202";
  return popup(judul, perluSQL
    ? "Database perlu diperbarui dulu. Jalankan isi kelola-mahasiswa.sql sekali di Supabase → SQL Editor, lalu coba lagi."
    : error.message);
}

// ---------- tabel ----------
// Tanggal WIB berbentuk YYYY-MM-DD, sama dengan isi input type="date", jadi bisa dibandingkan langsung.
const tanggalWIB = (waktu) => new Date(waktu).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });

function aturTanggal(dari, sampai) { $("mhs-dari").value = dari; $("mhs-sampai").value = sampai; renderMhs(); }
const hariIniSaja = () => aturTanggal(tanggalWIB(Date.now()), tanggalWIB(Date.now()));
$("mhs-hari-ini").addEventListener("click", hariIniSaja);
$("mhs-semua").addEventListener("click", () => aturTanggal("", ""));
$("mhs-dari").addEventListener("change", renderMhs);
$("mhs-sampai").addEventListener("change", renderMhs);

function renderMhs() {
  const dari = $("mhs-dari").value, sampai = $("mhs-sampai").value; // kosong = tanpa batas
  const list = MHS.list.filter((m) => { const t = tanggalWIB(m.created_at); return (!dari || t >= dari) && (!sampai || t <= sampai); });
  const kosong = !MHS.list.length ? "Belum ada mahasiswa."
    : dari && sampai && dari > sampai ? "Tanggal awal melewati tanggal akhir."
    : "Tidak ada mahasiswa yang ditambahkan pada rentang tanggal ini.";
  $("mhs-jml").textContent = list.length;
  $("mhs-tabel").replaceChildren(
    el("thead", {}, el("tr", {}, el("th", {}, "NIM"), el("th", {}, "Nama"), el("th", {}, "Aksi"))),
    el("tbody", {}, list.length ? list.map((m) => el("tr", {},
      el("td", {}, m.nim), el("td", {}, m.nama),
      el("td", {},
        el("button", { "aria-label": `Ubah ${m.nama}`, onclick: () => ubahMhs(m) }, "Ubah"),
        el("button", { class: "danger", "aria-label": `Hapus ${m.nama}`, onclick: () => hapusMhs(m) }, "Hapus"))))
      : el("tr", {}, el("td", { colspan: 3, class: "muted" }, kosong))));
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
    const sel = el("select", { id: "ubah-kelas-" + i }, id ? null : el("option", { value: "" }, "--- Pilih Kelas ---"), opsiKelas());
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

// ---------- tambah satu ----------
$("mhs-tambah").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, data = periksaMhs(f.nim.value, f.nama.value); if (!data) return;
  const ada = MHS.list.find((m) => m.nim === data.nim);
  if (ada) return popup("NIM sudah terdaftar", `NIM ${data.nim} sudah dipakai ${ada.nama}. Untuk mengubah datanya, tekan "Semua tanggal" di Data Mahasiswa, lalu tombol Ubah.`);
  if (!f.kelas.value) return popup("Pilih kelas dulu", MHS.kelas.length
    ? "Pilih kelas untuk mahasiswa ini di kotak \"Pilih Kelas\"." : "Belum ada kelas. Buat dulu di menu Kelola Mata Kuliah.");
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

(async () => { await wajibLogin("admin"); hariIniSaja(); await muatMhs(); })();
