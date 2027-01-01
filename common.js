// Fungsi bersama untuk semua halaman.
const CFG = window.NILAI_CONFIG;

// ---------- keluar otomatis bila 10 menit tanpa aktivitas ----------
// Waktu aktivitas disimpan di localStorage supaya semua tab berbagi, dan tetap dihitung saat tab ditutup atau laptop tidur.
const BATAS_DIAM = 10 * 60 * 1000;
const KUNCI_SESI = `sb-${new URL(CFG.SUPABASE_URL).hostname.split(".")[0]}-auth-token`; // sama dengan bawaan Supabase
const KUNCI_AKTIF = "aktifTerakhir";
let sedangKeluar = false;

// Sesi dihapus langsung di browser ini saja: tetap jalan tanpa internet, dan perangkat lain tidak ikut keluar.
function keluarOtomatis() {
  sedangKeluar = true;
  localStorage.removeItem(KUNCI_SESI);
  location.replace("index.html?habis");
}
function periksaDiam() {
  if (!sedangKeluar && localStorage.getItem(KUNCI_SESI) && Date.now() - Number(localStorage.getItem(KUNCI_AKTIF)) >= BATAS_DIAM) keluarOtomatis();
}
const catatAktif = () => localStorage.setItem(KUNCI_AKTIF, Date.now());

periksaDiam(); // sebelum createClient, supaya sesi lama tidak sempat diperpanjang
let catatanAkhir = 0;
for (const jenis of ["pointerdown", "pointermove", "keydown", "wheel", "touchmove"]) {
  window.addEventListener(jenis, () => {
    if (Date.now() - catatanAkhir < 1000) return;
    periksaDiam(); // dulu, supaya gerakan pertama setelah laptop bangun tidak memperpanjang sesi yang sudah habis
    if (sedangKeluar) return;
    catatanAkhir = Date.now();
    catatAktif();
  }, { capture: true, passive: true });
}
setInterval(periksaDiam, 5000);
// Tab lain sudah keluar: tab ini ikut keluar.
window.addEventListener("storage", (e) => { if (e.key === KUNCI_SESI && !e.newValue && !sedangKeluar) { sedangKeluar = true; location.replace("index.html"); } });
// Peringatan "perubahan belum disimpan" tidak boleh menahan keluar otomatis.
window.addEventListener("beforeunload", (e) => { if (sedangKeluar) e.stopImmediatePropagation(); });

const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { auth: { storageKey: KUNCI_SESI } });

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "class") e.className = v;
    else if (v === true) e.setAttribute(k, "");
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return e;
}

function toast(msg, isErr = false) {
  let t = document.getElementById("toast");
  if (!t) { t = el("div", { id: "toast" }); document.body.append(t); }
  t.textContent = msg; t.className = isErr ? "err" : ""; t.style.display = "block";
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.style.display = "none"), isErr ? 6000 : 3000);
}

// Lempar error Supabase sebagai pesan yang terbaca.
function cek({ data, error }) {
  if (error) { toast(error.message, true); throw error; }
  return data;
}

function fmt(n) {
  if (n == null || n === "") return "–";
  return Number(n).toLocaleString("id-ID", { maximumFractionDigits: 2 });
}

// Nama MK boleh sama; kodenya ikut ditulis hanya bila di daftar ada MK lain bernama sama di semester itu.
const judulMK = (k, daftar) => daftar.some((x) => x.nama_mk === k.nama_mk && x.semester === k.semester && x.kode_mk !== k.kode_mk) ? `${k.nama_mk} (${k.kode_mk || "tanpa kode"})` : k.nama_mk;

// Tanggal WIB berbentuk YYYY-MM-DD, sama dengan isi input type="date", jadi bisa dibandingkan langsung.
const tanggalWIB = (waktu) => new Date(waktu).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });

// Filter rentang tanggal: input #<awalan>-dari / -sampai, tombol #<awalan>-hari-ini / -semua. Bawaan: hari ini.
function saringTanggal(awalan, render) {
  const [dari, sampai, hariIni, semua] = ["dari", "sampai", "hari-ini", "semua"].map((n) => document.getElementById(`${awalan}-${n}`));
  const atur = (a, b) => { dari.value = a; sampai.value = b; };
  const pilihHariIni = () => atur(tanggalWIB(Date.now()), tanggalWIB(Date.now()));
  hariIni.addEventListener("click", () => { pilihHariIni(); render(); });
  semua.addEventListener("click", () => { atur("", ""); render(); });
  dari.addEventListener("change", render); sampai.addEventListener("change", render);
  pilihHariIni();
  return {
    cocok: (waktu) => { const t = tanggalWIB(waktu); return (!dari.value || t >= dari.value) && (!sampai.value || t <= sampai.value); },
    pesanKosong: (apa) => dari.value && sampai.value && dari.value > sampai.value ? "Tanggal awal melewati tanggal akhir."
      : `Tidak ada ${apa} yang ditambahkan pada rentang tanggal ini.`,
  };
}

function loginKeEmail(u) {
  u = u.trim();
  if (/^\d+$/.test(u)) return `${u}@${CFG.EMAIL_DOMAIN}`; // NIM
  return u.includes("@") ? u : `${u.toLowerCase()}@asdos.example.com`; // Kode Asdos, sama dengan email_asdos() di database
}

async function profilSaya() {
  if (sedangKeluar) return new Promise(() => {}); // halaman sedang berpindah ke login
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return null;
  const { data } = await sb.from("profiles").select("*").eq("id", session.user.id).single();
  return data;
}

// Pastikan sudah login dengan peran tertentu; kalau tidak, kembali ke halaman login.
async function wajibLogin(role) {
  const p = await profilSaya();
  if (!p || p.wajib_ganti_password || (role && p.role !== role)) { location.href = "index.html"; throw new Error("redirect"); }
  return p;
}

async function keluar() { await sb.auth.signOut(); location.href = "index.html"; }

// Hitung nilai akhir dan indeks di sisi browser (sama dengan view rekap_nilai).
function bobotAsesmen(a, kategoriById) {
  return a.bobot != null ? Number(a.bobot) : Number(kategoriById[a.kategori_id]?.bobot || 0);
}
function indeksDari(nilai, rentang) {
  const r = [...rentang].sort((a, b) => b.batas_bawah - a.batas_bawah).find((r) => nilai >= r.batas_bawah);
  return r ? r.huruf : "–";
}

// Pop-up sendiri (bukan alert/confirm bawaan browser).
// tombol: [{ label, nilai, kelas }] -> Promise berisi `nilai` tombol yang ditekan.
function popup(judul, pesan, tombol = [{ label: "OK", nilai: true, kelas: "primary" }]) {
  return new Promise((selesai) => {
    const tutup = (v) => { latar.remove(); document.removeEventListener("keydown", esc); selesai(v); };
    const esc = (e) => { if (e.key === "Escape") tutup(null); };
    const latar = el("div", { class: "modal-latar", onclick: (e) => { if (e.target === latar) tutup(null); } },
      el("div", { class: "modal", role: "dialog", "aria-modal": "true" },
        el("h3", {}, judul), el("p", {}, pesan),
        el("div", { class: "tombol" }, tombol.map((t) =>
          el("button", { class: t.kelas || "", onclick: () => tutup(t.nilai) }, t.label)))));
    document.addEventListener("keydown", esc);
    document.body.append(latar);
    latar.querySelector(".tombol button:last-child").focus();
  });
}

// Pop-up berisi form. simpan(tutup) dipanggil saat form dikirim; pop-up tetap terbuka sampai tutup() dipanggil.
function popupForm(judul, tombol, isi, simpan) {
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

// Form password baru + verifikasi. simpan(password) mengembalikan true bila berhasil.
function popupResetPassword(nama, username, simpan) {
  const isian = (id) => el("input", { id, type: "password", minlength: 6, maxlength: 72, required: true, autocomplete: "new-password" });
  const p1 = isian("reset-1"), p2 = isian("reset-2");
  popupForm("Reset Password", "Simpan", [
    el("p", { class: "muted" }, `Password baru untuk ${nama} (${username}). Boleh sama dengan password sebelumnya.`),
    el("label", { for: "reset-1" }, "Password baru (min. 6 karakter)"), p1,
    el("label", { for: "reset-2" }, "Verifikasi password baru"), p2,
  ], async (tutup) => {
    if (p1.value !== p2.value) return popup("Password tidak sama", "Isi Password baru dan Verifikasi password baru harus sama.");
    if (!(await simpan(p1.value))) return;
    tutup();
    popup("Berhasil", `Password ${nama} sudah diganti. Login: username ${username} dengan password baru itu.`);
  });
}
