// Halaman asdos: input nilai untuk MK yang dipegangnya. Hak akses dijaga RLS di database, bukan di file ini.
const $ = (id) => document.getElementById(id);
const N = { kelasList: [], kelas: null, asesmen: [], peserta: [], nilai: {} }; // nilai["asesmenId|mhsId"] = skor
const kunci = (a, m) => `${a}|${m}`;
const namaKelas = (k) => `${judulMK(k, N.kelasList)}${k.nama_kelas ? " – " + k.nama_kelas : ""}${k.semester ? " (" + k.semester + ")" : ""}`;

// ---------- menu samping ----------
const tombolMenu = document.querySelectorAll("#menu-asdos [data-halaman]");
function bukaHalaman(id) {
  if (![...tombolMenu].some((b) => b.dataset.halaman === id)) id = "Dashboard";
  document.querySelectorAll("main > .halaman").forEach((h) => h.classList.toggle("hidden", h.id !== id));
  tombolMenu.forEach((b) => b.setAttribute("aria-current", b.dataset.halaman === id));
  history.replaceState(null, "", "#" + id);
  window.scrollTo(0, 0);
}
tombolMenu.forEach((b) => b.addEventListener("click", () => bukaHalaman(b.dataset.halaman)));
bukaHalaman(location.hash.slice(1));

// ---------- data ----------
// Tanpa mhsId: nilai seluruh kelas. Diambil per 1000 baris (batas Supabase).
async function ambilNilai(asesmen, mhsId) {
  const hasil = {};
  for (let from = 0; asesmen.length; from += 1000) {
    let q = sb.from("nilai").select("asesmen_id,mahasiswa_id,skor").in("asesmen_id", asesmen.map((a) => a.id));
    if (mhsId) q = q.eq("mahasiswa_id", mhsId);
    const rows = cek(await q.order("asesmen_id").order("mahasiswa_id").range(from, from + 999));
    rows.forEach((n) => { if (n.skor != null) hasil[kunci(n.asesmen_id, n.mahasiswa_id)] = Number(n.skor); });
    if (rows.length < 1000) break;
  }
  return hasil;
}

async function tampilkan(kelas) {
  const [kategori, asesmen, peserta] = (await Promise.all([
    sb.from("kategori").select("id,nama,urutan").eq("kelas_id", kelas.id).order("urutan").order("nama"),
    sb.from("asesmen").select("id,nama,urutan,kategori_id").eq("kelas_id", kelas.id),
    sb.from("peserta").select("profiles(id,nim,nama)").eq("kelas_id", kelas.id),
  ])).map(cek);
  const pos = Object.fromEntries(kategori.map((k, i) => [k.id, i]));
  asesmen.forEach((a) => (a.kategori = kategori[pos[a.kategori_id]].nama));
  asesmen.sort((a, b) => pos[a.kategori_id] - pos[b.kategori_id] || a.urutan - b.urutan || a.nama.localeCompare(b.nama, "id", { numeric: true }));
  const nilai = await ambilNilai(asesmen);
  Object.assign(N, { kelas, asesmen, nilai, peserta: peserta.map((p) => p.profiles).filter(Boolean).sort((a, b) => a.nim.localeCompare(b.nim)) });
  render();
}

function render() {
  $("nl-jml").textContent = N.peserta.length;
  const baris = N.peserta.map((m) => {
    const terisi = N.asesmen.filter((a) => N.nilai[kunci(a.id, m.id)] != null).length;
    return el("tr", {},
      el("td", {}, m.nim), el("td", {}, m.nama), el("td", {}, N.kelas.nama_kelas || "–"), el("td", {}, N.kelas.nama_mk),
      el("td", {},
        el("button", { disabled: terisi > 0 && terisi === N.asesmen.length, "aria-label": `Isi nilai ${m.nama}`, onclick: (e) => bukaNilai(m, e.target) }, "Isi Nilai"),
        el("button", { disabled: !terisi, "aria-label": `Ubah nilai ${m.nama}`, onclick: (e) => bukaNilai(m, e.target) }, "Ubah")));
  });
  $("nl-tabel").replaceChildren(
    el("thead", {}, el("tr", {}, ["NIM", "Nama", "Kelas", "Mata Kuliah", "Aksi"].map((t) => el("th", {}, t)))),
    el("tbody", {}, baris.length ? baris : el("tr", {}, el("td", { colspan: 5, class: "muted" },
      N.kelas ? "Belum ada mahasiswa di kelas ini." : "Pilih kelas, lalu tekan Tampil."))));
}

$("kelas-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const k = N.kelasList.find((k) => k.id === $("pilih-kelas").value);
  if (!k) return popup("Pilih kelas dulu", N.kelasList.length ? "Pilih kelas di kotak \"Kelas\", lalu tekan Tampil." : "Kamu belum ditugaskan di kelas mana pun. Hubungi dosen.");
  const btn = e.submitter; btn.disabled = true;
  try { await tampilkan(k); } catch {} finally { btn.disabled = false; } // pesan galat sudah ditampilkan cek()
});

// ---------- pop-up nilai (Isi Nilai dan Ubah memakai pop-up yang sama) ----------
async function bukaNilai(m, btn) {
  const { kelas, asesmen } = N;
  if (!asesmen.length) return popup("Belum ada penilaian", "Dosen belum mengatur komponen penilaian untuk mata kuliah ini.");
  // Ambil nilai terbaru, supaya isian asdos lain di kelas yang sama tidak tertimpa tanpa terlihat.
  let lama;
  btn.disabled = true;
  try { lama = await ambilNilai(asesmen, m.id); } catch { return; } finally { btn.disabled = false; }
  const isian = asesmen.map((a) => ({ a, lama: lama[kunci(a.id, m.id)] ?? null,
    input: el("input", { id: "nl-" + a.id, type: "number", inputmode: "decimal", min: 0, max: 100, step: "0.01", placeholder: "0–100", value: lama[kunci(a.id, m.id)] }) }));

  popupForm([m.nim, m.nama, kelas.nama_kelas, kelas.nama_mk].filter(Boolean).join(" - "), "Simpan",
    el("div", { class: "isi-nilai" }, isian.map(({ a, input }) => el("div", {},
      el("label", { for: input.id }, a.nama, a.kategori !== a.nama ? el("small", {}, ` (${a.kategori})`) : null), input))),
    async (tutup) => {
      const ubah = isian.map((x) => ({ ...x, baru: x.input.value === "" ? null : Number(x.input.value) })).filter((x) => x.baru !== x.lama);
      if (!ubah.length) return popup("Belum ada perubahan", "Isi atau ubah nilainya dulu, lalu tekan Simpan.");
      const hapus = ubah.filter((x) => x.baru == null);
      if (hapus.length && !(await popup("Kosongkan nilai?", `Nilai ${hapus.map((x) => x.a.nama).join(", ")} milik ${m.nama} akan dikosongkan.`,
        [{ label: "Tidak", nilai: false }, { label: "Kosongkan", nilai: true, kelas: "bahaya" }]))) return;
      // skor null = kosong; satu upsert supaya tersimpan semua atau tidak sama sekali.
      const { error } = await sb.from("nilai").upsert(ubah.map((x) => ({ asesmen_id: x.a.id, mahasiswa_id: m.id, skor: x.baru, updated_at: new Date().toISOString() })),
        { onConflict: "asesmen_id,mahasiswa_id" });
      if (error) return popup("Gagal menyimpan", error.code === "42501" ? "Kamu tidak lagi memegang kelas ini, atau mahasiswanya sudah dipindahkan. Muat ulang halaman ini." : error.message);
      tutup();
      isian.forEach((x) => { N.nilai[kunci(x.a.id, m.id)] = x.lama; });
      ubah.forEach((x) => { N.nilai[kunci(x.a.id, m.id)] = x.baru; });
      render();
      toast(`Nilai ${m.nama} tersimpan.`);
    });
}

// ---------- mulai ----------
(async () => {
  const p = await wajibLogin("asdos");
  $("nama-asdos").textContent = p.kode_asdos;
  render();
  N.kelasList = cek(await sb.from("kelas").select("id,kode_mk,nama_mk,nama_kelas,semester").order("semester", { ascending: false }).order("nama_mk").order("nama_kelas"));
  $("pilih-kelas").replaceChildren(
    el("option", { value: "" }, N.kelasList.length ? "--- Pilih Kelas ---" : "Belum ada kelas yang ditugaskan"),
    ...N.kelasList.map((k) => el("option", { value: k.id }, namaKelas(k))));
})();
