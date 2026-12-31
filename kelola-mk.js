// Halaman Kelola Mata Kuliah.
// Peta ke database: Mata Kuliah = kelas, Komponen Penilaian = kategori (bobot = % nilai akhir),
// Jenis Komponen = asesmen (bobot_jenis = % dari komponen; bobot = sumbangan ke nilai akhir).
// Komponen tanpa jenis memakai satu asesmen "bawaan" bernama sama dengan komponennya,
// supaya tetap bisa diisi nilai di Kelola Semua.
const MK = { list: [], kategori: [], asesmen: [], jml: {}, asdos: [], aktif: null, kompSelesai: false, urut: { kol: "kode_mk", naik: true }, perluSQL: false };
const SQL_JENIS = "alter table public.asesmen add column if not exists bobot_jenis numeric(6,2) check (bobot_jenis is null or (bobot_jenis > 0 and bobot_jenis <= 100));";
const nm = (k) => `${k.nama_mk}${k.nama_kelas ? " – " + k.nama_kelas : ""}${k.kode_mk ? " (" + k.kode_mk + ")" : ""}${k.semester ? " – " + k.semester : ""}`;
const pecahSemester = (s = "") => { const m = s.match(/^(\S+)\s+(Gasal|Genap)$/i); return m ? [m[1], m[2][0].toUpperCase() + m[2].slice(1).toLowerCase()] : [s, ""]; };
const persen = (n) => fmt(n) + "%";
const hampir = (a, b) => Math.abs(a - b) < 0.05; // toleransi pembulatan, mis. 16.67 + 50 + 33.3
const info = (judul, pesan) => popup(judul, pesan);

const saringMK = saringTanggal("mk", () => renderMK());

async function muatMK() {
  let ase = await sb.from("asesmen").select("id,kelas_id,kategori_id,nama,bobot,bobot_jenis,urutan");
  MK.perluSQL = !!ase.error && /bobot_jenis/.test(ase.error.message);
  if (MK.perluSQL) ase = await sb.from("asesmen").select("id,kelas_id,kategori_id,nama,bobot,urutan");
  const [kel, kat] = await Promise.all([
    sb.from("kelas").select("*"),
    sb.from("kategori").select("*").order("urutan").order("nama"),
  ]);
  MK.list = cek(kel); MK.kategori = cek(kat); MK.asesmen = cek(ase).sort((a, b) => (a.urutan - b.urutan) || a.nama.localeCompare(b.nama, "id", { numeric: true }));
  [MK.jml, MK.asdos] = await Promise.all([jumlahMahasiswa(), ambilAsdos()]);
  if (MK.aktif && !MK.list.some((k) => k.id === MK.aktif)) kosongkanMK();
  renderMK();
}

// { kelas_id: jumlah mahasiswa }
async function jumlahMahasiswa() {
  const jml = {};
  for (let dari = 0; ; dari += 1000) { // Supabase membatasi 1000 baris per permintaan
    const baris = cek(await sb.from("peserta").select("kelas_id").order("kelas_id").order("mahasiswa_id").range(dari, dari + 999));
    baris.forEach((p) => (jml[p.kelas_id] = (jml[p.kelas_id] || 0) + 1));
    if (baris.length < 1000) return jml;
  }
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
const totalKomponen = (kelasId) => komponenDari(kelasId).reduce((s, k) => s + Number(k.bobot), 0);
const totalJenis = (katId) => jenisDari(katId).reduce((s, a) => s + Number(a.bobot_jenis ?? 0), 0);

const asdosDari = (kelasId) => MK.asdos.filter((a) => a.kelas_id === kelasId).map((a) => a.nama);

function renderMK() {
  // combobox
  const sel = $("mk-pilih"), lama = sel.value;
  const urutNama = [...MK.list].sort((a, b) => (b.semester || "").localeCompare(a.semester || "") || a.nama_mk.localeCompare(b.nama_mk));
  sel.replaceChildren(el("option", { value: "" }, MK.list.length ? "Pilih Mata Kuliah" : "Belum ada mata kuliah"),
    ...urutNama.map((k) => el("option", { value: k.id }, nm(k))));
  sel.value = MK.list.some((k) => k.id === lama) ? lama : "";

  // status bagian form
  const aktif = MK.list.find((k) => k.id === MK.aktif);
  $("mk-mode").textContent = aktif ? "Mengubah: " + aktif.nama_mk : "Mata kuliah baru";
  $("komp-isi").disabled = !aktif;
  $("jenis-isi").disabled = !aktif || !MK.kompSelesai;
  const tk = aktif ? totalKomponen(aktif.id) : 0;
  $("komp-info").textContent = !aktif ? "Simpan Data Mata Kuliah dulu." : `Total bobot komponen: ${persen(tk)} dari 100%`;
  isiBar($("komp-bar"), tk);
  const js = $("jenis-komp"), jsLama = js.value;
  js.replaceChildren(el("option", { value: "" }, "Pilih komponen"),
    ...(aktif ? komponenDari(aktif.id) : []).map((k) =>
      el("option", { value: k.id }, `${k.nama} (${persen(k.bobot)})`)));
  js.value = [...js.options].some((o) => o.value === jsLama) ? jsLama : "";
  infoJenis();

  // tabel
  const kolom = [["kode_mk", "Kode MK"], ["nama_mk", "Nama MK"], ["tahun", "Tahun Ajaran"], ["periode", "Semester"], ["jml", "Jumlah Mahasiswa"], ["asdos", "Asisten Dosen"]];
  const nilaiKol = (k, kol) => kol === "tahun" ? pecahSemester(k.semester)[0] : kol === "periode" ? pecahSemester(k.semester)[1] : kol === "jml" ? MK.jml[k.id] || 0 : kol === "asdos" ? asdosDari(k.id).join(", ") : (k[kol] || "");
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
      i === 0 ? [el("td", { rowspan: n, class: "mk tebal" }, k.kode_mk), el("td", { rowspan: n, class: "mk tebal" }, k.nama_mk, el("div", { class: "muted kecil" }, k.nama_kelas || "Kelas belum diisi")),
                 el("td", { rowspan: n, class: "mk" }, nilaiKol(k, "tahun")), el("td", { rowspan: n, class: "mk" }, nilaiKol(k, "periode")),
                 el("td", { rowspan: n, class: "mk num" }, nilaiKol(k, "jml")),
                 el("td", { rowspan: n, class: "mk" }, asdosDari(k.id).length ? asdosDari(k.id).map((a) => el("div", {}, a)) : el("span", { class: "muted" }, "–"))] : [],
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
  try { jml = (await jumlahMahasiswa())[k.id] || 0; } catch { return; } // hitung ulang, bisa berubah sejak halaman dibuka
  const ya = await popup("Hapus mata kuliah ini?",
    `${nm(k)} akan dihapus beserta:\n• komponen penilaian dan jenisnya\n• data ${jml} mahasiswa yang terdaftar di MK ini\n• semua nilai mereka di MK ini\n\nData itu hilang dan tidak bisa dikembalikan. Akun login mahasiswa dan asdos, serta nilai di MK lain, tetap ada.`,
    [{ label: "Tidak", nilai: false }, { label: "Ya, hapus", nilai: true, kelas: "bahaya" }]);
  if (!ya) return;
  const { error } = await sb.from("kelas").delete().eq("id", k.id);
  if (error) return info("Gagal menghapus", error.message);
  if (MK.aktif === k.id) kosongkanMK();
  await muatMK(); segarkanKelolaSemua();
  info("Berhasil", `MK ${k.nama_mk} berhasil dihapus.`);
});

$("mk-ubah").addEventListener("click", () => {
  const k = mkTerpilih(); if (!k) return;
  const f = $("mk-form"), [tahun, periode] = pecahSemester(k.semester);
  f.kode_mk.value = k.kode_mk || ""; f.nama_mk.value = k.nama_mk; f.nama_kelas.value = k.nama_kelas; f.tahun.value = tahun; f.periode.value = periode;
  MK.aktif = k.id; MK.kompSelesai = komponenDari(k.id).length > 0 && hampir(totalKomponen(k.id), 100);
  renderMK(); f.kode_mk.focus();
});

$("mk-kosongkan").addEventListener("click", () => { kosongkanMK(); renderMK(); });

// ---------- simpan data MK ----------
$("mk-form").noValidate = true;
$("mk-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, kosong = [];
  [["kode_mk", "Kode MK"], ["nama_mk", "Nama MK"], ["nama_kelas", "Kelas"], ["tahun", "Tahun Ajaran"], ["periode", "Semester (Gasal/Genap)"]]
    .forEach(([n, l]) => { if (!f[n].value.trim()) kosong.push(l); });
  if (kosong.length) return info("Isian belum lengkap", "Isi dulu: " + kosong.join(", ") + ".");
  if (!/^\d{4}\/\d{4}$/.test(f.tahun.value.trim())) return info("Tahun Ajaran tidak sesuai", "Tulis Tahun Ajaran seperti ini: 2026/2027.");
  const data = { kode_mk: f.kode_mk.value.trim(), nama_mk: f.nama_mk.value.trim(), nama_kelas: f.nama_kelas.value.trim(), semester: `${f.tahun.value.trim()} ${f.periode.value}` };
  const res = MK.aktif
    ? await sb.from("kelas").update(data).eq("id", MK.aktif).select().single()
    : await sb.from("kelas").insert(data).select().single();
  if (res.error) return info("Gagal menyimpan", res.error.code === "23505"
    ? `Mata kuliah "${data.nama_mk}" kelas ${data.nama_kelas} untuk ${data.semester} sudah ada.` : res.error.message);
  const baru = !MK.aktif;
  MK.aktif = res.data.id;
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
  const urutan = komponenDari(MK.aktif).length;
  const r = await sb.from("kategori").insert({ kelas_id: MK.aktif, nama, bobot, urutan }).select().single();
  if (r.error) return info("Gagal menambah", r.error.code === "23505" ? `Komponen "${nama}" sudah ada di MK ini.` : r.error.message);
  const r2 = await sb.from("asesmen").insert({ kelas_id: MK.aktif, kategori_id: r.data.id, nama, bobot, urutan: urutan * 100 });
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
  const bawaan = bawaanDari(kat.id);
  if (bawaan) {
    const { count } = await sb.from("nilai").select("asesmen_id", { count: "exact", head: true }).eq("asesmen_id", bawaan.id).not("skor", "is", null);
    if (count && !(await popup("Ada nilai tersimpan", `Komponen ${kat.nama} sudah punya ${count} nilai mahasiswa. Kalau ditambah jenis, nilai itu akan hilang. Lanjutkan?`,
      [{ label: "Tidak", nilai: false }, { label: "Lanjutkan", nilai: true, kelas: "bahaya" }]))) return;
    const d = await sb.from("asesmen").delete().eq("id", bawaan.id);
    if (d.error) return info("Gagal", d.error.message);
  }
  const urutan = kat.urutan * 100 + jenisDari(kat.id).length + 1;
  const r = await sb.from("asesmen").insert({ kelas_id: MK.aktif, kategori_id: kat.id, nama, bobot_jenis: pct,
    bobot: Math.round(Number(kat.bobot) * pct) / 100, urutan });
  if (r.error) {
    if (bawaan) await sb.from("asesmen").insert({ kelas_id: MK.aktif, kategori_id: kat.id, nama: kat.nama, bobot: kat.bobot, urutan: bawaan.urutan });
    await muatMK();
    return info("Gagal menambah", r.error.code === "23505" ? `Nama "${nama}" sudah dipakai di MK ini. Pakai nama lain, mis. "${nama} 1".` : r.error.message);
  }
  f.nama.value = ""; f.bobot.value = ""; f.nama.focus();
  await muatMK(); segarkanKelolaSemua();
});

$("jenis-selesai").addEventListener("click", () => {
  if (!MK.aktif || !MK.kompSelesai) return info("Belum bisa", "Tekan Selesai di Komponen Penilaian dulu.");
  const salah = komponenDari(MK.aktif).filter((k) => jenisDari(k.id).length && !hampir(totalJenis(k.id), 100))
    .map((k) => `• ${k.nama}: ${persen(totalJenis(k.id))}`);
  if (salah.length) return info("Bobot jenis belum pas", "Jumlah bobot jenis tiap komponen harus 100%:\n" + salah.join("\n"));
  info("Selesai", "Semua komponen dan jenisnya sudah pas. Mata kuliah siap dipakai di Kelola Semua.");
});

document.querySelector('#menu-admin [data-halaman="Halaman_Kelola_Mata_Kuliah"]').addEventListener("click", () => muatMK().catch(() => {}));

(async () => { await wajibLogin("admin"); await muatMK(); })();
