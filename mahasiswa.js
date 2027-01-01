// Halaman mahasiswa: pilih MK, grafik nilai vs rata-rata kelas, proporsi nilai akhir, simulasi.
// Komponen Penilaian = kategori; Jenis Komponen = asesmen (bobot = sumbangan ke nilai akhir).
// Semua tampilan di sini level jenis; komponen tanpa jenis tampil dengan asesmen bawaannya yang bernama sama.
const $ = (id) => document.getElementById(id);
const SVG = "http://www.w3.org/2000/svg";
const sv = (tag, attrs = {}, ...kids) => {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  for (const c of kids.flat()) if (c != null) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return e;
};
// 8 warna dasar; jenis ke-9 dan seterusnya memakai versi lebih gelapnya.
const warnaKe = (i) => i < 8 ? `var(--c${i + 1})` : `color-mix(in srgb, var(--c${i % 8 + 1}) 60%, #0f2a3d)`;
const bulat = (n) => Math.round(n * 100) / 100;
const namaKelas = (k) => `${judulMK(k, M.kelas)}${k.nama_kelas ? " – " + k.nama_kelas : ""}${k.semester ? " · " + k.semester : ""}`;

const M = { me: null, kelas: [], rentang: [], jenis: [], adaRata: true };

(async () => {
  M.me = await wajibLogin("mahasiswa");
  $("nama").textContent = M.me.nama || "–";
  $("nim").textContent = M.me.nim || "–";
  const [kelas, rentang] = await Promise.all([
    sb.from("kelas").select("*").order("semester", { ascending: false }).order("nama_mk"),
    sb.from("indeks_rentang").select("*"),
  ]).then((rs) => rs.map(cek));
  M.kelas = kelas;
  M.rentang = rentang.sort((a, b) => b.batas_bawah - a.batas_bawah);
  const sel = $("pilih-kelas");
  sel.replaceChildren(el("option", { value: "" }, kelas.length ? "--- Pilih MK dan Kelas ---" : "Kamu belum terdaftar di MK mana pun"),
    ...kelas.map((k) => el("option", { value: k.id }, namaKelas(k))));
  if (kelas.length === 1) sel.value = kelas[0].id;
  $("sim-target").replaceChildren(...M.rentang.filter((r) => r.batas_bawah > 0).map((r) =>
    el("option", { value: r.batas_bawah }, `${r.huruf} (≥ ${fmt(r.batas_bawah)})`)));
  kosongkan();
})();

$("pilih-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const k = M.kelas.find((k) => k.id === $("pilih-kelas").value);
  if (!k) return popup("Pilih MK dulu", "Pilih mata kuliah dan kelas di kotak pilihan, lalu tekan Tampilkan.");
  const btn = e.submitter; btn.disabled = true;
  try { await tampilkan(k); } finally { btn.disabled = false; }
});

async function tampilkan(k) {
  const [kat, ase] = await Promise.all([
    sb.from("kategori").select("*").eq("kelas_id", k.id).order("urutan").order("nama"),
    sb.from("asesmen").select("*").eq("kelas_id", k.id),
  ]).then((rs) => rs.map(cek));
  const ids = ase.map((a) => a.id);
  const [nilai, rata] = await Promise.all([
    ids.length ? sb.from("nilai").select("asesmen_id,skor,updated_at").eq("mahasiswa_id", M.me.id).in("asesmen_id", ids).then(cek) : [],
    sb.rpc("rata_kelas", { p_kelas: k.id }),
  ]);
  M.adaRata = !rata.error;
  const skor = Object.fromEntries(nilai.filter((n) => n.skor != null).map((n) => [n.asesmen_id, Number(n.skor)]));
  const rt = Object.fromEntries((rata.data || []).filter((r) => r.jumlah > 0).map((r) => [r.asesmen_id, Number(r.rata)]));
  const katById = Object.fromEntries(kat.map((x) => [x.id, x]));

  // Urut per komponen, lalu per jenis. Komponen yang belum punya asesmen tetap tampil supaya bobotnya tidak hilang.
  M.jenis = kat.flatMap((c) => {
    const list = ase.filter((a) => a.kategori_id === c.id).sort((a, b) => a.urutan - b.urutan || a.nama.localeCompare(b.nama, "id", { numeric: true }));
    return list.length ? list.map((a) => ({ nama: a.nama, bobot: bobotAsesmen(a, katById), skor: skor[a.id] ?? null, rata: rt[a.id] ?? null }))
      : [{ nama: c.nama, bobot: Number(c.bobot), skor: null, rata: null }];
  }).map((j, i) => ({ ...j, warna: warnaKe(i) }));

  $("kelas-nama").textContent = namaKelas(k);
  const terakhir = nilai.map((n) => n.updated_at).filter(Boolean).sort().pop();
  $("diperbarui").textContent = terakhir ? "Nilai terakhir diperbarui " + new Date(terakhir).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" }) : "";
  gambarBar(); gambarPie(); isiRingkas(); isiSimulasi();
}

const nilaiAkhir = (daftar) => daftar.reduce((s, [skor, W]) => s + (skor ?? 0) * W / 100, 0);

function kosongkan() {
  $("kotak-nilai").replaceChildren(el("p", { class: "muted" }, "Nilai tiap jenis komponen akan tampil di sini."));
  $("sim-isian").replaceChildren();
}

// ---------- kotak nilai (hanya tampil) ----------
function isiRingkas() {
  const box = $("kotak-nilai");
  if (!M.jenis.length) { box.replaceChildren(el("p", { class: "muted" }, "Dosen belum mengatur komponen penilaian untuk MK ini.")); }
  else box.replaceChildren(...M.jenis.map((c) => el("div", { class: "kotak" },
    el("span", { class: "kotak-label", title: `Bobot ${fmt(c.bobot)}% dari nilai akhir` }, c.nama, el("small", {}, ` ${fmt(c.bobot)}%`)),
    el("output", { class: c.skor == null ? "belum" : "" }, c.skor == null ? "–" : fmt(bulat(c.skor))))));
  const akhir = bulat(nilaiAkhir(M.jenis.map((c) => [c.skor, c.bobot])));
  $("akhir").textContent = M.jenis.some((c) => c.skor != null) ? fmt(akhir) : "–";
  $("indeks").textContent = M.jenis.some((c) => c.skor != null) ? indeksDari(akhir, M.rentang) : "–";
}

// ---------- simulasi ----------
function isiSimulasi() {
  $("sim").disabled = !M.jenis.length;
  $("sim-isian").replaceChildren(...M.jenis.map((c, i) => el("label", { class: "kotak" },
    el("span", { class: "kotak-label" }, c.nama, el("small", {}, ` ${fmt(c.bobot)}%`)),
    el("input", { type: "number", min: 0, max: 100, step: "any", inputmode: "decimal", "data-i": i,
      value: c.skor == null ? null : bulat(c.skor), placeholder: "–", oninput: hitungSimulasi }))));
  hitungSimulasi();
}

function hitungSimulasi() {
  const isian = [...$("sim-isian").querySelectorAll("input")];
  const data = isian.map((inp) => {
    const c = M.jenis[inp.dataset.i], v = inp.value.trim() === "" ? null : Number(inp.value);
    const salah = v != null && !(v >= 0 && v <= 100);
    inp.classList.toggle("salah", salah);
    return { c, v: salah ? null : v, kosong: v == null };
  });
  const akhir = bulat(nilaiAkhir(data.map((d) => [d.v, d.c.bobot])));
  $("sim-akhir").textContent = fmt(akhir);
  $("sim-indeks").textContent = indeksDari(akhir, M.rentang);

  const target = Number($("sim-target").value), saran = $("sim-saran");
  const kosong = data.filter((d) => d.kosong), sisa = kosong.reduce((s, d) => s + d.c.bobot, 0);
  if (!data.length || !target) saran.textContent = "";
  else if (akhir >= target) saran.textContent = "Target sudah tercapai dengan angka di atas.";
  else if (!sisa) saran.textContent = `Kurang ${fmt(bulat(target - akhir))} poin. Kosongkan isian yang ingin dihitung untuk melihat nilai minimalnya.`;
  else {
    const perlu = Math.ceil((target - akhir) / sisa * 100 * 100) / 100;
    const nama = kosong.map((d) => d.c.nama).join(", ");
    saran.textContent = perlu > 100 ? `Belum bisa tercapai: ${nama} perlu rata-rata ${fmt(perlu)} (maksimal 100).`
      : `Perlu nilai minimal ${fmt(perlu)} di ${nama}.`;
  }
}
$("sim-target").addEventListener("change", hitungSimulasi);
$("sim-reset").addEventListener("click", isiSimulasi);

// ---------- tooltip sendiri ----------
const tip = el("div", { class: "tip", role: "tooltip" });
document.body.append(tip);
function pasangTip(node, isi) {
  node.addEventListener("mousemove", (e) => {
    tip.replaceChildren(...isi()); tip.style.display = "block";
    const x = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8);
    tip.style.left = x + "px"; tip.style.top = (e.clientY + 14) + "px";
  });
  node.addEventListener("mouseleave", () => (tip.style.display = "none"));
}

// ---------- bar chart: nilai saya vs rata-rata kelas ----------
function gambarBar() {
  const box = $("bar");
  if (!M.jenis.length) return box.replaceChildren(el("p", { class: "kosong" }, "Belum ada komponen penilaian."));
  const n = M.jenis.length, miring = n > 5; // banyak jenis: label dimiringkan supaya tidak bertumpuk
  const W = 640, H = miring ? 310 : 260, kiri = 34, bawah = miring ? 90 : 40, atas = 18;
  const lebarGrup = (W - kiri) / n, lb = Math.min(36, lebarGrup * 0.3), y = (v) => atas + (H - atas - bawah) * (1 - v / 100);
  const g = sv("svg", { viewBox: `0 0 ${W} ${H}`, class: "svg-bar", role: "img", "aria-label": "Nilai per jenis komponen dibanding rata-rata kelas" });
  for (const t of [0, 25, 50, 75, 100]) g.append(
    sv("line", { x1: kiri, x2: W, y1: y(t), y2: y(t), class: t ? "grid" : "sumbu" }),
    sv("text", { x: kiri - 6, y: y(t) + 4, class: "tik", "text-anchor": "end" }, t));
  // batang dengan ujung atas membulat 4px, menempel di garis dasar
  const batang = (x, v, kelas) => {
    const h = Math.max(0, y(0) - y(v)), r = Math.min(4, h, lb / 2);
    return sv("path", { class: kelas, d: h ? `M${x},${y(0)}V${y(v) + r}Q${x},${y(v)} ${x + r},${y(v)}H${x + lb - r}Q${x + lb},${y(v)} ${x + lb},${y(v) + r}V${y(0)}Z` : "" });
  };
  M.jenis.forEach((c, i) => {
    const cx = kiri + lebarGrup * (i + 0.5), x1 = cx - lb - 1, x2 = cx + 1;
    const grup = sv("g", { class: "grup" },
      sv("rect", { x: kiri + lebarGrup * i, y: atas, width: lebarGrup, height: H - atas - bawah, class: "hit" }),
      c.skor != null ? batang(x1, c.skor, "b-saya") : null,
      c.rata != null ? batang(x2, c.rata, "b-rata") : null,
      c.skor != null ? sv("text", { x: x1 + lb / 2, y: y(c.skor) - 5, class: "nilai", "text-anchor": "middle" }, fmt(bulat(c.skor))) : null,
      sv("text", { x: cx, y: H - bawah + 18, class: "label", "text-anchor": miring ? "end" : "middle", transform: miring ? `rotate(-40 ${cx} ${H - bawah + 18})` : null }, c.nama.length > 14 ? c.nama.slice(0, 13) + "…" : c.nama));
    pasangTip(grup, () => [el("b", {}, c.nama),
      el("div", {}, el("i", { class: "kt", style: "background:var(--s-saya)" }), "Nilai saya: ", c.skor == null ? "belum ada" : fmt(bulat(c.skor))),
      el("div", {}, el("i", { class: "kt", style: "background:var(--s-rata)" }), "Rata-rata kelas: ", c.rata == null ? "belum ada" : fmt(bulat(c.rata)))]);
    g.append(grup);
  });
  box.replaceChildren(g, ...M.adaRata ? [] : [el("p", { class: "muted kecil" }, "Rata-rata kelas belum tersedia.")]);
}

// ---------- pie chart: proporsi nilai akhir ----------
function gambarPie() {
  const box = $("pie"), leg = $("pie-legenda");
  const total = M.jenis.reduce((s, c) => s + c.bobot, 0);
  if (!total) { leg.replaceChildren(); return box.replaceChildren(el("p", { class: "kosong" }, "Belum ada komponen penilaian.")); }
  const R = 100, C = 110, titik = (a) => [C + R * Math.sin(a), C - R * Math.cos(a)];
  const juring = (a0, a1) => {
    if (a1 - a0 >= 2 * Math.PI - 1e-6) return `M${C},${C - R}A${R},${R} 0 1 1 ${C - 0.01},${C - R}Z`;
    const [x0, y0] = titik(a0), [x1, y1] = titik(a1);
    return `M${C},${C}L${x0},${y0}A${R},${R} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1},${y1}Z`;
  };
  const g = sv("svg", { viewBox: `0 0 ${2 * C} ${2 * C}`, class: "svg-pie", role: "img", "aria-label": "Proporsi nilai akhir per jenis komponen" });
  const batas = sv("g", { class: "batas" });
  let a = 0;
  for (const c of M.jenis) {
    const lebar = c.bobot / total * 2 * Math.PI, dapat = lebar * Math.min(Math.max(c.skor ?? 0, 0), 100) / 100;
    const grup = sv("g", { class: "juring" },
      dapat > 0 ? sv("path", { d: juring(a, a + dapat), style: `fill:${c.warna}` }) : null,
      lebar - dapat > 1e-6 ? sv("path", { d: juring(a + dapat, a + lebar), class: "sisa" }) : null);
    const kontribusi = (c.skor ?? 0) * c.bobot / 100;
    pasangTip(grup, () => [el("b", {}, c.nama),
      el("div", {}, `Didapat ${fmt(bulat(kontribusi))} dari ${fmt(c.bobot)} poin`),
      el("div", { class: "muted" }, c.skor == null ? "Belum ada nilai" : `Nilai ${fmt(bulat(c.skor))} × bobot ${fmt(c.bobot)}%`)]);
    g.append(grup);
    if (M.jenis.length > 1) { const [x, y] = titik(a); batas.append(sv("line", { x1: C, y1: C, x2: x, y2: y })); }
    a += lebar;
  }
  g.append(batas, sv("circle", { cx: C, cy: C, r: R, class: "tepi" }));
  box.replaceChildren(g);
  const akhir = nilaiAkhir(M.jenis.map((c) => [c.skor, c.bobot]));
  leg.replaceChildren(
    ...M.jenis.map((c) => el("span", {}, el("i", { style: `background:${c.warna}` }), c.nama,
      el("b", {}, `${fmt(bulat((c.skor ?? 0) * c.bobot / 100))} / ${fmt(c.bobot)}`))),
    el("span", {}, el("i", { class: "abu" }), "Belum diperoleh", el("b", {}, `${fmt(bulat(total - akhir))}`)));
}
