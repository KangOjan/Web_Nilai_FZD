// Halaman Kelola Mata Kuliah.
// Peta ke database: satu baris tabel kelas = satu MK di satu kelas. Baris dengan kode, nama, dan semester
// yang sama adalah satu MK; komponennya disalin ke tiap baris dan selalu diubah bersamaan di halaman ini.
// MK yang belum di-plot punya satu baris dengan nama_kelas kosong. Komponen Penilaian = kategori (bobot = % nilai akhir),
// Jenis Komponen = asesmen (bobot_jenis = % dari komponen; bobot = sumbangan ke nilai akhir).
// Komponen tanpa jenis memakai satu asesmen "bawaan" bernama sama dengan komponennya,
// supaya tetap bisa diisi nilai di Kelola Semua.
const MK = { list: [], kategori: [], asesmen: [], jml: {}, asdos: [], aktif: null, kompSelesai: false, urut: { kol: "kode_mk", naik: true }, perluSQL: false };
const SQL_JENIS = "alter table public.asesmen add column if not exists bobot_jenis numeric(6,2) check (bobot_jenis is null or (bobot_jenis > 0 and bobot_jenis <= 100));";
const nm = (k) => `${k.nama_mk}${k.kode_mk ? " (" + k.kode_mk + ")" : ""}${k.semester ? " – " + k.semester : ""}`;
const pecahSemester = (s = "") => { const m = s.match(/^(\S+)\s+(Gasal|Genap)$/i); return m ? [m[1], m[2][0].toUpperCase() + m[2].slice(1).toLowerCase()] : [s, ""]; };
const persen = (n) => fmt(n) + "%";
const hampir = (a, b) => Math.abs(a - b) < 0.05; // toleransi pembulatan, mis. 16.67 + 50 + 33.3
const info = (judul, pesan) => popup(judul, pesan);
const samaTeks = (a, b) => (a || "").trim().toLowerCase() === (b || "").trim().toLowerCase();
// Aturan lama database (nama MK harus beda) masih terpasang selama kode-mk-unik.sql belum dijalankan.
const pesanGalatMK = (error, dobel) => /kelas_nama_mk_nama_kelas_semester_key/.test(error.message)
  ? "Database masih memakai aturan lama yang melarang nama MK sama. Jalankan isi kode-mk-unik.sql sekali di Supabase → SQL Editor, lalu coba lagi."
  : error.code === "23505" ? dobel : error.message;
// Nama jenis harus beda di satu MK. Asesmen bawaan komponennya sendiri tidak dihitung, karena digantikan oleh jenisnya.
const jenisDipakai = (mk, kat, nama, id) => MK.asesmen.find((x) => x.kelas_id === mk.id && x.id !== id && x.id !== bawaanDari(kat.id)?.id && samaTeks(x.nama, nama));

const saringMK = saringTanggal("mk", () => renderMK());

// Ambil semua baris; Supabase membatasi 1000 baris per permintaan.
async function semuaBaris(kueri) {
  const data = [];
  for (let dari = 0; ; dari += 1000) {
    const r = await kueri().range(dari, dari + 999);
    if (r.error) return r;
    data.push(...r.data);
    if (r.data.length < 1000) return { data, error: null };
  }
}

// Satu MK = baris tertuanya (id, komponen, dan tanggalnya dipakai mewakili) + semua: baris tiap kelas, ids: id-nya.
function kelompokkanMK(baris) {
  const peta = new Map();
  for (const k of [...baris].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))) {
    const kunciMK = JSON.stringify([k.kode_mk, k.nama_mk, k.semester]);
    if (!peta.has(kunciMK)) peta.set(kunciMK, { ...k, semua: [], ids: [] });
    peta.get(kunciMK).semua.push(k); peta.get(kunciMK).ids.push(k.id);
  }
  peta.forEach((k) => k.semua.sort((a, b) => a.nama_kelas.localeCompare(b.nama_kelas, "id", { numeric: true })));
  return [...peta.values()];
}

async function muatMK() {
  let ase = await semuaBaris(() => sb.from("asesmen").select("id,kelas_id,kategori_id,nama,bobot,bobot_jenis,urutan").order("id"));
  MK.perluSQL = !!ase.error && /bobot_jenis/.test(ase.error.message);
  if (MK.perluSQL) ase = await semuaBaris(() => sb.from("asesmen").select("id,kelas_id,kategori_id,nama,bobot,urutan").order("id"));
  const [kel, kat] = await Promise.all([
    sb.from("kelas").select("*"),
    semuaBaris(() => sb.from("kategori").select("*").order("urutan").order("nama").order("id")),
  ]);
  MK.list = kelompokkanMK(cek(kel)); MK.kategori = cek(kat); MK.asesmen = cek(ase).sort((a, b) => (a.urutan - b.urutan) || a.nama.localeCompare(b.nama, "id", { numeric: true }));
  [MK.jml, MK.asdos] = await Promise.all([jumlahMahasiswa(), ambilAsdos()]);
  if (MK.aktif && !MK.list.some((k) => k.id === MK.aktif)) kosongkanMK();
  renderMK();
}

// { kelas_id: jumlah mahasiswa }
async function jumlahMahasiswa() {
  const jml = {};
  cek(await semuaBaris(() => sb.from("peserta").select("kelas_id").order("kelas_id").order("mahasiswa_id")))
    .forEach((p) => (jml[p.kelas_id] = (jml[p.kelas_id] || 0) + 1));
  return jml;
}

// asesmen bawaan = komponen yang belum punya jenis
const jenisDari = (katId) => {
  const kat = MK.kategori.find((k) => k.id === katId);
  return MK.asesmen.filter((a) => a.kategori_id === katId && !(a.bobot_jenis == null && a.nama === kat?.nama));
};
const bawaanDari = (katId) => {
  const kat = MK.kategori.find((k) => k.id === katId);
  return MK.asesmen.find((a) => a.kategori_id === katId && a.bobot_jenis == null && a.nama === kat?.nama);
};
const komponenDari = (kelasId) => MK.kategori.filter((k) => k.kelas_id === kelasId);
// Komponen ini di tiap kelas yang mengambil MK-nya.
const diSemuaKelas = (mk, kat) => MK.kategori.filter((k) => mk.ids.includes(k.kelas_id) && k.nama === kat.nama);
const totalKomponen = (kelasId) => komponenDari(kelasId).reduce((s, k) => s + Number(k.bobot), 0);
const totalJenis = (katId) => jenisDari(katId).reduce((s, a) => s + Number(a.bobot_jenis ?? 0), 0);

// Asdos dipasang per kelas; nama kelasnya ikut ditulis bila MK punya lebih dari satu kelas.
const asdosDari = (k) => k.semua.flatMap((x) => MK.asdos.filter((a) => a.kelas_id === x.id).map((a) => a.nama + (k.semua.length > 1 ? ` (${x.nama_kelas || "tanpa kelas"})` : "")));
const jmlDari = (k, jml = MK.jml) => k.ids.reduce((s, id) => s + (jml[id] || 0), 0);
const kelasDari = (k) => k.semua.filter((x) => x.nama_kelas).map((x) => `${x.nama_kelas} (${MK.jml[x.id] || 0} mahasiswa)`);

// Komponen satu kelas bisa berbeda sendiri bila diubah lewat Kelola Semua; mengubahnya bersamaan jadi tidak aman.
const susunan = (id) => JSON.stringify(komponenDari(id).map((k) => JSON.stringify([k.nama, Number(k.bobot),
  MK.asesmen.filter((a) => a.kategori_id === k.id).map((a) => `${a.nama}|${Number(a.bobot ?? k.bobot)}`).sort()])).sort());
function komponenBeda(k) {
  const beda = k.semua.filter((x) => susunan(x.id) !== susunan(k.id));
  if (beda.length) info("Komponen antar kelas berbeda", `Komponen penilaian ${beda.map((x) => x.nama_kelas).join(", ")} tidak sama dengan kelas ${k.nama_kelas} (kelas pertama MK ini), mungkin karena diubah lewat Kelola Semua. Samakan dulu di Kelola Semua, tab Asesmen & bobot.`);
  return beda.length > 0;
}

function renderMK() {
  // combobox
  const sel = $("mk-pilih"), lama = sel.value;
  const urutNama = [...MK.list].sort((a, b) => (b.semester || "").localeCompare(a.semester || "") || a.nama_mk.localeCompare(b.nama_mk));
  sel.replaceChildren(el("option", { value: "" }, MK.list.length ? "Pilih Mata Kuliah" : "Belum ada mata kuliah"),
    ...urutNama.map((k) => el("option", { value: k.id }, nm(k))));
  sel.value = MK.list.some((k) => k.id === lama) ? lama : "";
  const pl = $("plot-mk"), plLama = pl.value;
  pl.replaceChildren(el("option", { value: "" }, MK.list.length ? "--- Pilih Mata Kuliah ---" : "Belum ada mata kuliah"),
    ...urutNama.map((k) => el("option", { value: k.id }, nm(k))));
  pl.value = MK.list.some((k) => k.id === plLama) ? plLama : "";
  infoPlot();

  // status bagian form
  const aktif = MK.list.find((k) => k.id === MK.aktif);
  $("mk-mode").textContent = aktif ? "Mengubah: " + aktif.nama_mk : "Mata kuliah baru";
  $("komp-isi").disabled = !aktif;
  $("jenis-isi").disabled = !aktif || !MK.kompSelesai;
  const tk = aktif ? totalKomponen(aktif.id) : 0;
  $("komp-info").textContent = !aktif ? "Simpan Data Mata Kuliah dulu." : `Total bobot komponen: ${persen(tk)} dari 100%`;
  isiBar($("komp-bar"), tk);
  renderKomponen(aktif);
  const js = $("jenis-komp"), jsLama = js.value;
  js.replaceChildren(el("option", { value: "" }, "Pilih komponen"),
    ...(aktif ? komponenDari(aktif.id) : []).map((k) =>
      el("option", { value: k.id }, `${k.nama} (${persen(k.bobot)})`)));
  js.value = [...js.options].some((o) => o.value === jsLama) ? jsLama : "";
  infoJenis();

  // tabel
  const kolom = [["kode_mk", "Kode MK"], ["nama_mk", "Nama MK"], ["tahun", "Tahun Ajaran"], ["periode", "Semester"], ["jml", "Jumlah Mahasiswa"], ["asdos", "Asisten Dosen"]];
  const nilaiKol = (k, kol) => kol === "tahun" ? pecahSemester(k.semester)[0] : kol === "periode" ? pecahSemester(k.semester)[1] : kol === "jml" ? jmlDari(k) : kol === "asdos" ? asdosDari(k).join(", ") : (k[kol] || "");
  const { kol, naik } = MK.urut;
  // MK yang sedang diubah tetap tampil walau di luar rentang tanggal.
  const data = MK.list.filter((k) => k.id === MK.aktif || saringMK.cocok(k.created_at)).sort((a, b) => (naik ? 1 : -1) * String(nilaiKol(a, kol)).localeCompare(String(nilaiKol(b, kol)), "id", { numeric: true }));
  const thead = el("thead", {}, el("tr", {},
    kolom.map(([k, l]) => el("th", { class: "urut k-" + k, "aria-sort": kol === k ? (naik ? "ascending" : "descending") : "none",
      onclick: () => { MK.urut = { kol: k, naik: kol === k ? !naik : true }; renderMK(); } }, l)),
    el("th", { class: "k-isi" }, "Komponen Penilaian"), el("th", { class: "num" }, "Bobot Penilaian"),
    el("th", { class: "k-isi" }, "Jenis Komponen"), el("th", { class: "num" }, "Bobot Jenis")));
  const badan = data.map((k) => {
    const baris = []; // [kat, jumlahBarisKat (0 = lanjutan), asesmen]
    for (const kat of komponenDari(k.id)) {
      const jenis = jenisDari(kat.id);
      (jenis.length ? jenis : [null]).forEach((a, i) => baris.push([kat, i === 0 ? Math.max(jenis.length, 1) : 0, a]));
    }
    if (!baris.length) baris.push([null, 1, null]);
    const n = baris.length;
    return el("tbody", { class: k.id === MK.aktif ? "aktif" : "" }, baris.map(([kat, rs, a], i) => el("tr", {},
      i === 0 ? [el("td", { rowspan: n, class: "mk tebal" }, k.kode_mk), el("td", { rowspan: n, class: "mk tebal" }, k.nama_mk,
                   kelasDari(k).length ? k.semua.filter((x) => x.nama_kelas).map((x) => el("div", { class: "muted kecil" }, `${x.nama_kelas} (${MK.jml[x.id] || 0})`)) : el("div", { class: "muted kecil" }, "Belum ada kelas")),
                 el("td", { rowspan: n, class: "mk" }, nilaiKol(k, "tahun")), el("td", { rowspan: n, class: "mk" }, nilaiKol(k, "periode")),
                 el("td", { rowspan: n, class: "mk num" }, nilaiKol(k, "jml")),
                 el("td", { rowspan: n, class: "mk" }, asdosDari(k).length ? asdosDari(k).map((a) => el("div", {}, a)) : el("span", { class: "muted" }, "–"))] : [],
      rs ? [el("td", { rowspan: rs }, kat ? kat.nama : el("span", { class: "muted" }, "–")),
            el("td", { rowspan: rs, class: "num" }, kat ? persen(kat.bobot) : "")] : [],
      el("td", {}, a ? a.nama : el("span", { class: "muted" }, kat ? "–" : "")),
      el("td", { class: "num" }, a ? [a.bobot_jenis != null ? persen(a.bobot_jenis) : el("span", { class: "muted" }, "–"), " ", el("span", { class: "muted" }, `(${persen(a.bobot ?? kat?.bobot ?? 0)})`)] : ""))));
  });
  $("mk-tabel").replaceChildren(thead, ...(badan.length ? badan : [el("tbody", {}, el("tr", {}, el("td", { colspan: 10, class: "muted mk" }, MK.list.length ? saringMK.pesanKosong("mata kuliah") : "Belum ada mata kuliah.")))]));
  $("mk-jml").textContent = data.length;
}

function isiBar(bar, n) {
  bar.style.transform = `scaleX(${Math.min(n, 100) / 100})`;
  bar.className = hampir(n, 100) ? "pas" : n > 100 ? "lebih" : "";
}
function infoJenis() {
  const aktif = MK.list.find((k) => k.id === MK.aktif), kat = MK.kategori.find((k) => k.id === $("jenis-komp").value);
  const t = kat ? totalJenis(kat.id) : 0;
  $("jenis-info").textContent = !aktif ? "Simpan Data Mata Kuliah dulu."
    : !MK.kompSelesai ? "Tekan Selesai di Komponen Penilaian dulu."
    : !kat ? "Pilih komponen untuk melihat total bobot jenisnya."
    : `Total bobot jenis di ${kat.nama}: ${persen(t)} dari 100%`;
  isiBar($("jenis-bar"), t);
  renderJenis(aktif, kat);
}
$("jenis-komp").addEventListener("change", infoJenis);

function kosongkanMK() {
  $("mk-form").reset(); $("komp-form").reset(); $("jenis-form").reset();
  MK.aktif = null; MK.kompSelesai = false; $("mk-pilih").value = "";
}

async function segarkanKelolaSemua() { try { await muatKelas(S.kelasId); } catch {} }

// ---------- pilih / hapus / ubah ----------
function mkTerpilih() {
  const k = MK.list.find((k) => k.id === $("mk-pilih").value);
  if (!k) info("Pilih mata kuliah dulu", "Pilih mata kuliah di kotak \"Pilih Mata Kuliah\" terlebih dahulu.");
  return k;
}

$("mk-hapus").addEventListener("click", async () => {
  const k = mkTerpilih(); if (!k) return;
  let jml;
  try { jml = jmlDari(k, await jumlahMahasiswa()); } catch { return; } // hitung ulang, bisa berubah sejak halaman dibuka
  const ya = await popup("Hapus mata kuliah ini?",
    `${nm(k)} akan dihapus beserta:\n${kelasDari(k).length ? `• semua kelasnya: ${k.semua.map((x) => x.nama_kelas).filter(Boolean).join(", ")}\n` : ""}• komponen penilaian dan jenisnya\n• data ${jml} mahasiswa yang terdaftar di MK ini\n• semua nilai mereka di MK ini\n\nData itu hilang dan tidak bisa dikembalikan. Akun login mahasiswa dan asdos, serta nilai di MK lain, tetap ada.`,
    [{ label: "Tidak", nilai: false }, { label: "Ya, hapus", nilai: true, kelas: "bahaya" }]);
  if (!ya) return;
  const { error } = await sb.from("kelas").delete().in("id", k.ids);
  if (error) return info("Gagal menghapus", error.message);
  if (MK.aktif === k.id) kosongkanMK();
  await muatMK(); segarkanKelolaSemua();
  info("Berhasil", `MK ${k.nama_mk} berhasil dihapus.`);
});

$("mk-ubah").addEventListener("click", () => {
  const k = mkTerpilih(); if (!k) return;
  const f = $("mk-form"), [tahun, periode] = pecahSemester(k.semester);
  f.kode_mk.value = k.kode_mk || ""; f.nama_mk.value = k.nama_mk; f.tahun.value = tahun; f.periode.value = periode;
  MK.aktif = k.id; MK.kompSelesai = komponenDari(k.id).length > 0 && hampir(totalKomponen(k.id), 100);
  renderMK(); f.kode_mk.focus();
});

$("mk-kosongkan").addEventListener("click", () => { kosongkanMK(); renderMK(); });

// ---------- simpan data MK ----------
$("mk-form").noValidate = true;
$("mk-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, kosong = [];
  [["kode_mk", "Kode MK"], ["nama_mk", "Nama MK"], ["tahun", "Tahun Ajaran"], ["periode", "Semester (Gasal/Genap)"]]
    .forEach(([n, l]) => { if (!f[n].value.trim()) kosong.push(l); });
  if (kosong.length) return info("Isian belum lengkap", "Isi dulu: " + kosong.join(", ") + ".");
  if (!/^\d{4}\/\d{4}$/.test(f.tahun.value.trim())) return info("Tahun Ajaran tidak sesuai", "Tulis Tahun Ajaran seperti ini: 2026/2027.");
  const data = { kode_mk: f.kode_mk.value.trim(), nama_mk: f.nama_mk.value.trim(), semester: `${f.tahun.value.trim()} ${f.periode.value}` };
  const aktif = MK.list.find((k) => k.id === MK.aktif), kodeSama = MK.list.filter((k) => k !== aktif && samaTeks(k.kode_mk, data.kode_mk));
  const sudahAda = `Kode MK ${data.kode_mk} sudah dipakai di ${data.semester}. Setiap MK harus punya kode sendiri.`;
  const bentrok = kodeSama.find((k) => k.semester === data.semester);
  if (bentrok) return info("Kode MK sudah dipakai", `Kode ${data.kode_mk} sudah dipakai ${bentrok.nama_mk} di ${data.semester}. Setiap MK harus punya kode sendiri.\n\nKalau maksudnya menambah kelas untuk MK itu, pakai Plotting MK - Kelas.`);
  // MK yang sama boleh dibuka lagi di semester lain. Memperbaiki namanya saja tidak dihalangi.
  const lain = !samaTeks(aktif?.kode_mk, data.kode_mk) && kodeSama.find((k) => !samaTeks(k.nama_mk, data.nama_mk));
  if (lain) return info("Kode MK sudah dipakai", `Kode ${data.kode_mk} sudah dipakai ${lain.nama_mk} di ${lain.semester}. Kalau ini MK yang sama, tulis namanya sama persis. Kalau beda, pakai kode lain.`);
  const res = MK.aktif
    ? await sb.from("kelas").update(data).in("id", aktif.ids)
    : await sb.from("kelas").insert({ ...data, nama_kelas: "" }).select().single();
  if (res.error) return info("Gagal menyimpan", pesanGalatMK(res.error, sudahAda));
  const baru = !MK.aktif;
  if (baru) MK.aktif = res.data.id;
  await muatMK(); segarkanKelolaSemua();
  info("Tersimpan", baru ? `MK ${data.nama_mk} tersimpan. Sekarang isi Komponen Penilaian.` : `Data MK ${data.nama_mk} diperbarui.`);
});

// ---------- komponen penilaian ----------
$("komp-form").noValidate = true;
$("komp-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!MK.aktif) return info("Belum ada mata kuliah", "Isi Data Mata Kuliah lalu tekan Simpan Data dulu.");
  const f = e.target, nama = f.nama.value.trim(), bobot = Number(f.bobot.value);
  if (!nama) return info("Isian belum lengkap", "Isi Nama Komponen dulu.");
  if (!(bobot > 0 && bobot <= 100)) return info("Bobot tidak sesuai", "Bobot komponen harus lebih dari 0 dan paling besar 100%.");
  const mk = MK.list.find((k) => k.id === MK.aktif);
  if (komponenBeda(mk)) return;
  const urutan = Math.max(-1, ...komponenDari(MK.aktif).map((k) => k.urutan)) + 1;
  const r = await sb.from("kategori").insert(mk.ids.map((kelas_id) => ({ kelas_id, nama, bobot, urutan }))).select();
  if (r.error) return info("Gagal menambah", r.error.code === "23505" ? `Komponen "${nama}" sudah ada di MK ini.` : r.error.message);
  const r2 = await sb.from("asesmen").insert(r.data.map((k) => ({ kelas_id: k.kelas_id, kategori_id: k.id, nama, bobot, urutan: urutan * 100 })));
  if (r2.error) toast(r2.error.message, true);
  MK.kompSelesai = false; f.reset(); f.nama.focus();
  await muatMK(); segarkanKelolaSemua();
});

$("komp-selesai").addEventListener("click", () => {
  if (!MK.aktif) return info("Belum ada mata kuliah", "Isi Data Mata Kuliah lalu tekan Simpan Data dulu.");
  const t = totalKomponen(MK.aktif);
  if (!hampir(t, 100)) {
    MK.kompSelesai = false; renderMK();
    return info("Bobot belum pas", `Jumlah bobot Komponen Penilaian sekarang ${persen(t)}, masih ${t < 100 ? "di bawah" : "di atas"} 100%.`);
  }
  MK.kompSelesai = true; renderMK();
  info("Komponen selesai", "Bobot komponen sudah 100%. Sekarang bisa isi Jenis Komponen (kalau perlu).");
});

// Daftar komponen MK yang sedang diubah, dengan tombol Ubah dan Hapus.
function renderKomponen(mk) {
  const list = mk ? komponenDari(mk.id) : [];
  $("komp-daftar").replaceChildren(...(list.length ? [
    el("thead", {}, el("tr", {}, el("th", {}, "Komponen"), el("th", { class: "num" }, "Bobot"), el("th", {}, "Aksi"))),
    el("tbody", {}, list.map((kat) => el("tr", {},
      el("td", {}, kat.nama, jenisDari(kat.id).length ? el("div", { class: "muted kecil" }, "Jenis: " + jenisDari(kat.id).map((a) => a.nama).join(", ")) : null),
      el("td", { class: "num" }, persen(kat.bobot)),
      el("td", {},
        el("button", { type: "button", "aria-label": `Ubah komponen ${kat.nama}`, onclick: () => ubahKomponen(mk, kat) }, "Ubah"),
        el("button", { type: "button", class: "danger", "aria-label": `Hapus komponen ${kat.nama}`, onclick: () => hapusKomponen(mk, kat) }, "Hapus")))))] : []));
}

async function segarkanKomponen() {
  await muatMK();
  MK.kompSelesai = !!MK.aktif && hampir(totalKomponen(MK.aktif), 100);
  renderMK(); segarkanKelolaSemua();
}

function ubahKomponen(mk, kat) {
  if (komponenBeda(mk)) return;
  const nama = el("input", { id: "ubah-komp-nama", value: kat.nama });
  const bobot = el("input", { id: "ubah-komp-bobot", type: "number", min: "0.01", max: "100", step: "0.01", required: true, value: Number(kat.bobot) });
  popupForm("Ubah Komponen Penilaian", "Ubah", [
    el("label", { for: "ubah-komp-nama" }, "Nama Komponen"), nama,
    el("label", { for: "ubah-komp-bobot" }, "Bobot"), el("div", { class: "satuan" }, bobot, el("span", {}, "%")),
  ], async (tutup) => {
    const baru = { nama: nama.value.trim(), bobot: Number(bobot.value) };
    if (!baru.nama) return info("Isian belum lengkap", "Isi Nama Komponen dulu.");
    if (!(baru.bobot > 0 && baru.bobot <= 100)) return info("Bobot tidak sesuai", "Bobot komponen harus lebih dari 0 dan paling besar 100%.");
    const bawaan = bawaanDari(kat.id);
    if (komponenDari(mk.id).some((k) => k.id !== kat.id && k.nama === baru.nama)
      || (bawaan && MK.asesmen.some((a) => a.kelas_id === mk.id && a.id !== bawaan.id && a.nama === baru.nama))) return info("Nama sudah dipakai", `Nama "${baru.nama}" sudah dipakai di MK ini.`);
    const katIds = diSemuaKelas(mk, kat).map((k) => k.id);
    // Asesmen bawaan ikut nama komponennya; bobot jenis dihitung ulang dari persennya. bobot null = ikut bobot komponen.
    const isi = MK.asesmen.filter((a) => katIds.includes(a.kategori_id)).map((a) => {
      const ikut = a.bobot_jenis == null && a.nama === kat.nama;
      return { ...a, nama: ikut ? baru.nama : a.nama,
        bobot: ikut ? baru.bobot : a.bobot == null ? null : Math.round(a.bobot_jenis != null ? baru.bobot * a.bobot_jenis : a.bobot * baru.bobot / kat.bobot * 100) / 100 };
    });
    const r = await sb.from("kategori").update(baru).in("id", katIds);
    if (r.error) return info("Gagal mengubah", r.error.message);
    const r2 = isi.length ? await sb.from("asesmen").upsert(isi) : {};
    if (r2.error) {
      await sb.from("kategori").update({ nama: kat.nama, bobot: kat.bobot }).in("id", katIds);
      return info("Gagal mengubah", r2.error.message);
    }
    tutup();
    await segarkanKomponen();
    const t = totalKomponen(mk.id);
    info("Berhasil", `Komponen ${baru.nama} diperbarui. Nilai mahasiswa tetap, nilai akhirnya dihitung ulang.` + (hampir(t, 100) ? "" : `\n\nTotal bobot sekarang ${persen(t)}, belum 100%.`));
  });
}

async function hapusKomponen(mk, kat) {
  if (komponenBeda(mk)) return;
  const katIds = diSemuaKelas(mk, kat).map((k) => k.id), jenis = jenisDari(kat.id);
  const { count, error: galat } = await sb.from("nilai").select("asesmen_id,asesmen!inner(kategori_id)", { count: "exact", head: true }).in("asesmen.kategori_id", katIds).not("skor", "is", null);
  if (galat) return info("Gagal memeriksa nilai", "Komponen belum dihapus. Coba lagi.");
  const ya = await popup("Hapus komponen ini?", `Komponen ${kat.nama} (${persen(kat.bobot)}) akan dihapus`
    + (mk.ids.length > 1 ? ` dari semua kelas: ${mk.semua.map((x) => x.nama_kelas || "tanpa nama").join(", ")}` : "") + "."
    + (jenis.length ? `\nJenisnya ikut terhapus: ${jenis.map((a) => a.nama).join(", ")}.` : "")
    + (count ? `\n\n${count} nilai mahasiswa di komponen ini ikut hilang dan tidak bisa dikembalikan.` : "\n\nBelum ada nilai mahasiswa di komponen ini."),
    [{ label: "Tidak", nilai: false }, { label: "Ya, hapus", nilai: true, kelas: "bahaya" }]);
  if (!ya) return;
  const { error } = await sb.from("kategori").delete().in("id", katIds);
  if (error) return info("Gagal menghapus", error.message);
  await segarkanKomponen();
  info("Berhasil", `Komponen ${kat.nama} dihapus. Total bobot sekarang ${persen(totalKomponen(mk.id))}.`);
}

// ---------- jenis komponen ----------
$("jenis-form").noValidate = true;
$("jenis-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!MK.aktif || !MK.kompSelesai) return info("Belum bisa", "Tekan Selesai di Komponen Penilaian dulu (jumlah bobotnya harus 100%).");
  if (MK.perluSQL) return info("Database perlu diperbarui", "Jalankan perintah ini sekali di Supabase → SQL Editor, lalu muat ulang halaman:\n\n" + SQL_JENIS);
  const f = e.target, kat = MK.kategori.find((k) => k.id === f.kategori_id.value);
  const nama = f.nama.value.trim(), pct = Number(f.bobot.value);
  if (!kat) return info("Isian belum lengkap", "Pilih Komponen Penilaian dulu.");
  if (!nama) return info("Isian belum lengkap", "Isi Nama Jenis dulu.");
  if (!(pct > 0 && pct <= 100)) return info("Bobot tidak sesuai", "Bobot jenis harus lebih dari 0 dan paling besar 100%.");
  const sisa = 100 - totalJenis(kat.id);
  if (pct > sisa + 0.05) return info("Bobot kelebihan", `Bobot jenis di komponen ${kat.nama} sudah ${persen(100 - sisa)}. Sisa yang bisa ditambah: ${persen(sisa)}.`);

  // komponen yang tadinya tanpa jenis: hapus asesmen bawaannya dulu
  const mk = MK.list.find((k) => k.id === MK.aktif);
  if (komponenBeda(mk)) return;
  if (jenisDipakai(mk, kat, nama)) return info("Nama sudah dipakai", `Nama "${nama}" sudah dipakai di MK ini. Pakai nama lain, mis. "${nama} 1".`);
  const katSemua = diSemuaKelas(mk, kat);
  const bawaan = katSemua.map((k) => bawaanDari(k.id)).filter(Boolean);
  if (bawaan.length) {
    const { count } = await sb.from("nilai").select("asesmen_id", { count: "exact", head: true }).in("asesmen_id", bawaan.map((a) => a.id)).not("skor", "is", null);
    if (count && !(await popup("Ada nilai tersimpan", `Komponen ${kat.nama} sudah punya ${count} nilai mahasiswa. Kalau ditambah jenis, nilai itu akan hilang. Lanjutkan?`,
      [{ label: "Tidak", nilai: false }, { label: "Lanjutkan", nilai: true, kelas: "bahaya" }]))) return;
    const d = await sb.from("asesmen").delete().in("id", bawaan.map((a) => a.id));
    if (d.error) return info("Gagal", d.error.message);
  }
  const urutan = Math.max(kat.urutan * 100, ...jenisDari(kat.id).map((a) => a.urutan)) + 1;
  const r = await sb.from("asesmen").insert(katSemua.map((k) => ({ kelas_id: k.kelas_id, kategori_id: k.id, nama, bobot_jenis: pct,
    bobot: Math.round(Number(kat.bobot) * pct) / 100, urutan })));
  if (r.error) {
    if (bawaan.length) await sb.from("asesmen").insert(bawaan.map(({ kelas_id, kategori_id, nama, bobot, urutan }) => ({ kelas_id, kategori_id, nama, bobot, urutan })));
    await muatMK();
    return info("Gagal menambah", r.error.code === "23505" ? `Nama "${nama}" sudah dipakai di MK ini. Pakai nama lain, mis. "${nama} 1".` : r.error.message);
  }
  f.nama.value = ""; f.bobot.value = ""; f.nama.focus();
  await muatMK(); segarkanKelolaSemua();
});

// Daftar jenis di MK yang sedang diubah: komponen yang dipilih saja, atau semuanya bila belum memilih.
function renderJenis(mk, kat) {
  const list = (kat ? [kat] : mk ? komponenDari(mk.id) : []).flatMap((k) => jenisDari(k.id).map((a) => [k, a]));
  $("jenis-daftar").replaceChildren(...(list.length ? [
    el("thead", {}, el("tr", {}, el("th", {}, "Jenis"), el("th", {}, "Komponen"), el("th", { class: "num" }, "Bobot Jenis"), el("th", {}, "Aksi"))),
    el("tbody", {}, list.map(([k, a]) => el("tr", {},
      el("td", {}, a.nama), el("td", {}, k.nama), el("td", { class: "num" }, a.bobot_jenis != null ? persen(a.bobot_jenis) : "–"),
      el("td", {},
        el("button", { type: "button", "aria-label": `Ubah jenis ${a.nama}`, onclick: () => ubahJenis(mk, k, a) }, "Ubah"),
        el("button", { type: "button", class: "danger", "aria-label": `Hapus jenis ${a.nama}`, onclick: () => hapusJenis(mk, k, a) }, "Hapus")))))] : []));
}

// id jenis ini di tiap kelas yang mengambil MK-nya.
function idJenis(mk, kat, a) {
  const katIds = diSemuaKelas(mk, kat).map((k) => k.id);
  return MK.asesmen.filter((x) => katIds.includes(x.kategori_id) && x.nama === a.nama).map((x) => x.id);
}

function ubahJenis(mk, kat, a) {
  if (komponenBeda(mk)) return;
  const nama = el("input", { id: "ubah-jenis-nama", value: a.nama });
  const bobot = el("input", { id: "ubah-jenis-bobot", type: "number", min: "0.01", max: "100", step: "0.01", required: true, value: a.bobot_jenis != null ? Number(a.bobot_jenis) : null });
  popupForm(`Ubah Jenis Komponen ${kat.nama}`, "Ubah", [
    el("label", { for: "ubah-jenis-nama" }, "Nama Jenis"), nama,
    el("label", { for: "ubah-jenis-bobot" }, `Bobot (persen dari ${kat.nama})`), el("div", { class: "satuan" }, bobot, el("span", {}, "%")),
  ], async (tutup) => {
    const namaBaru = nama.value.trim(), pct = Number(bobot.value);
    if (!namaBaru) return info("Isian belum lengkap", "Isi Nama Jenis dulu.");
    if (!(pct > 0 && pct <= 100)) return info("Bobot tidak sesuai", "Bobot jenis harus lebih dari 0 dan paling besar 100%.");
    const sisa = 100 - totalJenis(kat.id) + Number(a.bobot_jenis ?? 0);
    if (pct > sisa + 0.05) return info("Bobot kelebihan", `Bobot jenis ini paling besar ${persen(sisa)}, karena sisanya sudah dipakai jenis lain di ${kat.nama}.`);
    if (jenisDipakai(mk, kat, namaBaru, a.id)) return info("Nama sudah dipakai", `Nama "${namaBaru}" sudah dipakai di MK ini.`);
    const { error } = await sb.from("asesmen").update({ nama: namaBaru, bobot_jenis: pct, bobot: Math.round(Number(kat.bobot) * pct) / 100 }).in("id", idJenis(mk, kat, a));
    if (error) return info("Gagal mengubah", error.message);
    tutup();
    await muatMK(); segarkanKelolaSemua();
    const t = totalJenis(kat.id);
    info("Berhasil", `Jenis ${namaBaru} diperbarui. Nilai mahasiswa tetap, nilai akhirnya dihitung ulang.` + (hampir(t, 100) ? "" : `\n\nTotal bobot jenis di ${kat.nama} sekarang ${persen(t)}, belum 100%.`));
  });
}

async function hapusJenis(mk, kat, a) {
  if (komponenBeda(mk)) return;
  const ids = idJenis(mk, kat, a), terakhir = jenisDari(kat.id).length === 1;
  const { count, error: galat } = await sb.from("nilai").select("asesmen_id", { count: "exact", head: true }).in("asesmen_id", ids).not("skor", "is", null);
  if (galat) return info("Gagal memeriksa nilai", "Jenis belum dihapus. Coba lagi.");
  const ya = await popup("Hapus jenis ini?", `Jenis ${a.nama} di komponen ${kat.nama} akan dihapus`
    + (mk.ids.length > 1 ? ` dari semua kelas: ${mk.semua.map((x) => x.nama_kelas || "tanpa nama").join(", ")}` : "") + "."
    + (terakhir ? `\nIni jenis terakhir, jadi ${kat.nama} kembali dinilai langsung tanpa jenis.` : "")
    + (count ? `\n\n${count} nilai mahasiswa di jenis ini ikut hilang dan tidak bisa dikembalikan.` : "\n\nBelum ada nilai mahasiswa di jenis ini."),
    [{ label: "Tidak", nilai: false }, { label: "Ya, hapus", nilai: true, kelas: "bahaya" }]);
  if (!ya) return;
  // Jenis terakhir diubah jadi asesmen bawaan lalu nilainya dikosongkan, supaya komponen tidak pernah tanpa asesmen.
  let { error } = terakhir
    ? await sb.from("asesmen").update({ nama: kat.nama, bobot: kat.bobot, bobot_jenis: null, urutan: kat.urutan * 100 }).in("id", ids)
    : await sb.from("asesmen").delete().in("id", ids);
  if (error) return info("Gagal menghapus", error.code === "23505" ? `Nama "${kat.nama}" dipakai jenis di komponen lain. Ubah dulu nama jenis itu.` : error.message);
  if (terakhir) ({ error } = await sb.from("nilai").delete().in("asesmen_id", ids));
  await muatMK(); segarkanKelolaSemua();
  if (error) return info("Nilai belum terhapus", `Jenis ${a.nama} sudah dihapus, tetapi nilainya masih tercatat sebagai nilai ${kat.nama}: ${error.message}`);
  const t = totalJenis(kat.id);
  info("Berhasil", `Jenis ${a.nama} dihapus.` + (terakhir || hampir(t, 100) ? "" : ` Total bobot jenis di ${kat.nama} sekarang ${persen(t)}, belum 100%.`));
}

$("jenis-selesai").addEventListener("click", () => {
  if (!MK.aktif || !MK.kompSelesai) return info("Belum bisa", "Tekan Selesai di Komponen Penilaian dulu.");
  const salah = komponenDari(MK.aktif).filter((k) => jenisDari(k.id).length && !hampir(totalJenis(k.id), 100))
    .map((k) => `• ${k.nama}: ${persen(totalJenis(k.id))}`);
  if (salah.length) return info("Bobot jenis belum pas", "Jumlah bobot jenis tiap komponen harus 100%:\n" + salah.join("\n"));
  info("Selesai", "Semua komponen dan jenisnya sudah pas. Mata kuliah ini selesai. Kelasnya bisa ditambahkan kapan saja di Plotting MK - Kelas.");
});

// ---------- plotting MK - kelas ----------
function infoPlot() {
  const k = MK.list.find((k) => k.id === $("plot-mk").value);
  $("plot-info").textContent = !k ? "Pilih mata kuliah untuk melihat kelasnya." : kelasDari(k).length ? "Kelas saat ini: " + kelasDari(k).join(", ") : "Belum ada kelas di MK ini.";
}
$("plot-mk").addEventListener("change", infoPlot);

// Kelas pertama memakai baris MK yang belum bernama, jadi mahasiswa, asdos, dan nilainya ikut. Kelas berikutnya baris baru + salinan komponen.
async function tambahKelas(k, nama_kelas) {
  const tanpaNama = k.semua.find((x) => !x.nama_kelas);
  if (tanpaNama) return sb.from("kelas").update({ nama_kelas }).eq("id", tanpaNama.id);
  const r = await sb.from("kelas").insert({ kode_mk: k.kode_mk, nama_mk: k.nama_mk, semester: k.semester, nama_kelas }).select().single();
  if (r.error) return r;
  const kelas_id = r.data.id, komp = komponenDari(k.id);
  let galat = null;
  if (komp.length) {
    const kat = await sb.from("kategori").insert(komp.map(({ nama, bobot, urutan }) => ({ kelas_id, nama, bobot, urutan }))).select();
    galat = kat.error;
    if (!galat) {
      const idBaru = Object.fromEntries(komp.map((x) => [x.id, kat.data.find((b) => b.nama === x.nama).id]));
      const isi = MK.asesmen.filter((a) => a.kelas_id === k.id).map(({ id, ...a }) => ({ ...a, kelas_id, kategori_id: idBaru[a.kategori_id] }));
      if (isi.length) galat = (await sb.from("asesmen").insert(isi)).error;
    }
  }
  if (galat) await sb.from("kelas").delete().eq("id", kelas_id); // jangan tinggalkan kelas tanpa komponen
  return { error: galat };
}

$("plot-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, btn = e.submitter, k = MK.list.find((k) => k.id === f.mk.value), nama = f.kelas.value.trim();
  if (!k) return info("Pilih mata kuliah dulu", "Pilih mata kuliah di kotak Plotting MK - Kelas.");
  if (!nama) return info("Isian belum lengkap", "Isi nama kelasnya dulu, mis. SE-01.");
  if (k.semua.some((x) => x.nama_kelas.toLowerCase() === nama.toLowerCase())) return info("Kelas sudah ada", `Kelas ${nama} sudah mengambil ${k.nama_mk}.`);
  const lama = k.semua.find((x) => !x.nama_kelas), jml = lama ? MK.jml[lama.id] || 0 : 0;
  if (jml && !(await popup("Masukkan mahasiswa yang sudah ada?",
    `${nm(k)} sudah punya ${jml} mahasiswa tanpa nama kelas. Mereka akan masuk ke kelas ${nama}, beserta nilai dan asdosnya.`,
    [{ label: "Tidak", nilai: false }, { label: "Lanjutkan", nilai: true, kelas: "primary" }]))) return;
  btn.disabled = true;
  try {
    const { error } = await tambahKelas(k, nama);
    if (error) return info("Gagal menambah", pesanGalatMK(error, `Kelas ${nama} sudah mengambil ${k.nama_mk}.`));
    f.kelas.value = "";
    await muatMK(); segarkanKelolaSemua();
    info("Berhasil", `Kelas ${nama} ditambahkan ke ${k.nama_mk}. Kelas ini sekarang bisa dipilih di Kelola Mahasiswa dan Kelola AsDos.`);
  } finally { btn.disabled = false; }
});

document.querySelector('#menu-admin [data-halaman="Halaman_Kelola_Mata_Kuliah"]').addEventListener("click", () => muatMK().catch(() => {}));

(async () => { await wajibLogin("admin"); await muatMK(); })();
