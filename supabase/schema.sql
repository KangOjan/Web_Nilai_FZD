-- =====================================================================
-- Website Nilai Mahasiswa — skema database Supabase
-- Jalankan seluruh file ini sekali di Supabase > SQL Editor > New query.
-- Aman dijalankan ulang (idempotent) untuk tabel, fungsi, dan policy.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- Domain email "palsu" untuk akun mahasiswa. Mahasiswa login cukup dengan
-- NIM; halaman login menambahkan domain ini di belakang NIM secara otomatis.
create or replace function public.email_mahasiswa(p_nim text)
returns text language sql immutable as $$
  select p_nim || '@mahasiswa.example.com'
$$;

-- ---------------------------------------------------------------------
-- Tabel
-- ---------------------------------------------------------------------

-- Satu baris per akun (admin atau mahasiswa).
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  nim text unique,
  nama text not null default '',
  role text not null default 'mahasiswa' check (role in ('admin', 'mahasiswa')),
  wajib_ganti_password boolean not null default false,
  created_at timestamptz not null default now()
);

-- Kelas + mata kuliah (pembeda pembobotan dan jenis asesmen).
create table if not exists public.kelas (
  id uuid primary key default gen_random_uuid(),
  kode_mk text not null default '',
  nama_mk text not null,
  nama_kelas text not null,
  semester text not null default '',
  created_at timestamptz not null default now()
);

-- Mahasiswa yang terdaftar di sebuah kelas.
create table if not exists public.peserta (
  kelas_id uuid not null references public.kelas (id) on delete cascade,
  mahasiswa_id uuid not null references public.profiles (id) on delete cascade,
  primary key (kelas_id, mahasiswa_id)
);

-- Kategori asesmen per kelas, misalnya Kuis, Tugas, UTS, UAS.
-- bobot = bobot (dalam persen) untuk SETIAP asesmen di kategori ini.
-- Contoh: Kuis bobot 5 -> tiap kuis bernilai 5% dari nilai akhir.
create table if not exists public.kategori (
  id uuid primary key default gen_random_uuid(),
  kelas_id uuid not null references public.kelas (id) on delete cascade,
  nama text not null,
  bobot numeric(6,2) not null default 0 check (bobot >= 0 and bobot <= 100),
  urutan int not null default 0,
  unique (kelas_id, nama)
);

-- Asesmen konkret, misalnya "Kuis 1", "Kuis 2", "UTS".
-- bobot boleh dikosongkan -> memakai bobot kategorinya.
create table if not exists public.asesmen (
  id uuid primary key default gen_random_uuid(),
  kelas_id uuid not null references public.kelas (id) on delete cascade,
  kategori_id uuid not null references public.kategori (id) on delete cascade,
  nama text not null,
  bobot numeric(6,2) check (bobot is null or (bobot >= 0 and bobot <= 100)),
  urutan int not null default 0,
  unique (kelas_id, nama)
);

-- Bobot jenis (persen dari bobot komponennya). Diisi oleh halaman Kelola Mata Kuliah;
-- kolom bobot tetap menyimpan sumbangan asesmen ke nilai akhir.
alter table public.asesmen add column if not exists bobot_jenis numeric(6,2)
  check (bobot_jenis is null or (bobot_jenis > 0 and bobot_jenis <= 100));

-- Nilai satu mahasiswa untuk satu asesmen (0–100).
create table if not exists public.nilai (
  asesmen_id uuid not null references public.asesmen (id) on delete cascade,
  mahasiswa_id uuid not null references public.profiles (id) on delete cascade,
  skor numeric(6,2) check (skor is null or (skor >= 0 and skor <= 100)),
  updated_at timestamptz not null default now(),
  primary key (asesmen_id, mahasiswa_id)
);

-- Rentang indeks, berlaku untuk semua MK.
create table if not exists public.indeks_rentang (
  huruf text primary key,
  batas_bawah numeric(6,2) not null unique
);

insert into public.indeks_rentang (huruf, batas_bawah) values
  ('A', 80), ('AB', 70), ('B', 65), ('BC', 60), ('C', 50), ('D', 40), ('E', 0)
on conflict (huruf) do nothing;

create index if not exists nilai_mahasiswa_idx on public.nilai (mahasiswa_id);
create index if not exists peserta_mahasiswa_idx on public.peserta (mahasiswa_id);
create index if not exists asesmen_kelas_idx on public.asesmen (kelas_id);

-- ---------------------------------------------------------------------
-- Fungsi bantu
-- ---------------------------------------------------------------------

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
$$;

create or replace function public.indeks_dari(p_nilai numeric)
returns text language sql stable set search_path = public as $$
  select huruf from public.indeks_rentang
  where p_nilai >= batas_bawah
  order by batas_bawah desc limit 1
$$;

-- Profil otomatis untuk akun yang dibuat lewat dashboard Supabase (mis. admin).
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, nama) values (new.id, coalesce(new.email, ''))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- Rekap: nilai akhir = jumlah (skor x bobot / 100) semua asesmen.
-- Skor yang belum diisi dihitung 0.
-- security_invoker -> hasilnya ikut aturan RLS si pembaca.
-- ---------------------------------------------------------------------

create or replace view public.rekap_nilai with (security_invoker = true) as
select
  p.kelas_id,
  p.mahasiswa_id,
  round(coalesce(sum(coalesce(n.skor, 0) * coalesce(a.bobot, k.bobot) / 100), 0), 2) as nilai_akhir,
  public.indeks_dari(round(coalesce(sum(coalesce(n.skor, 0) * coalesce(a.bobot, k.bobot) / 100), 0), 2)) as indeks
from public.peserta p
left join public.asesmen a on a.kelas_id = p.kelas_id
left join public.kategori k on k.id = a.kategori_id
left join public.nilai n on n.asesmen_id = a.id and n.mahasiswa_id = p.mahasiswa_id
group by p.kelas_id, p.mahasiswa_id;

-- Total bobot per kelas, untuk mengecek apakah sudah 100%.
create or replace view public.total_bobot_kelas with (security_invoker = true) as
select a.kelas_id, sum(coalesce(a.bobot, k.bobot)) as total_bobot
from public.asesmen a join public.kategori k on k.id = a.kategori_id
group by a.kelas_id;

-- ---------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.kelas enable row level security;
alter table public.peserta enable row level security;
alter table public.kategori enable row level security;
alter table public.asesmen enable row level security;
alter table public.nilai enable row level security;
alter table public.indeks_rentang enable row level security;

-- profiles: mahasiswa hanya lihat dirinya; admin semua.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
drop policy if exists profiles_admin_write on public.profiles;
create policy profiles_admin_write on public.profiles for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- kelas / kategori / asesmen: mahasiswa lihat kelas yang diikutinya.
drop policy if exists kelas_select on public.kelas;
create policy kelas_select on public.kelas for select to authenticated
  using (public.is_admin() or exists (
    select 1 from public.peserta s where s.kelas_id = kelas.id and s.mahasiswa_id = auth.uid()));
drop policy if exists kelas_admin on public.kelas;
create policy kelas_admin on public.kelas for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists kategori_select on public.kategori;
create policy kategori_select on public.kategori for select to authenticated
  using (public.is_admin() or exists (
    select 1 from public.peserta s where s.kelas_id = kategori.kelas_id and s.mahasiswa_id = auth.uid()));
drop policy if exists kategori_admin on public.kategori;
create policy kategori_admin on public.kategori for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists asesmen_select on public.asesmen;
create policy asesmen_select on public.asesmen for select to authenticated
  using (public.is_admin() or exists (
    select 1 from public.peserta s where s.kelas_id = asesmen.kelas_id and s.mahasiswa_id = auth.uid()));
drop policy if exists asesmen_admin on public.asesmen;
create policy asesmen_admin on public.asesmen for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- peserta & nilai: mahasiswa hanya baris miliknya.
drop policy if exists peserta_select on public.peserta;
create policy peserta_select on public.peserta for select to authenticated
  using (mahasiswa_id = auth.uid() or public.is_admin());
drop policy if exists peserta_admin on public.peserta;
create policy peserta_admin on public.peserta for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists nilai_select on public.nilai;
create policy nilai_select on public.nilai for select to authenticated
  using (mahasiswa_id = auth.uid() or public.is_admin());
drop policy if exists nilai_admin on public.nilai;
create policy nilai_admin on public.nilai for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists indeks_select on public.indeks_rentang;
create policy indeks_select on public.indeks_rentang for select to authenticated using (true);
drop policy if exists indeks_admin on public.indeks_rentang;
create policy indeks_admin on public.indeks_rentang for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------
-- Fungsi untuk admin (dipanggil dari halaman admin)
-- ---------------------------------------------------------------------

-- Buat akun mahasiswa (username NIM, password 6 digit terakhir NIM) bila
-- belum ada, perbarui namanya, lalu kembalikan id-nya.
create or replace function public.admin_buat_mahasiswa(p_nim text, p_nama text)
returns uuid language plpgsql security definer
set search_path = public, extensions as $$
declare
  v_id uuid;
  v_email text;
begin
  if not public.is_admin() then raise exception 'Hanya admin'; end if;
  p_nim := trim(p_nim);
  if p_nim !~ '^[0-9]{6,}$' then raise exception 'NIM tidak valid: %', p_nim; end if;

  select id into v_id from public.profiles where nim = p_nim;
  if v_id is not null then
    update public.profiles set nama = coalesce(nullif(trim(p_nama), ''), nama) where id = v_id;
    return v_id;
  end if;

  v_email := public.email_mahasiswa(p_nim);
  select id into v_id from auth.users where email = v_email;

  if v_id is null then
    v_id := gen_random_uuid();
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change,
      email_change_token_current
    ) values (
      '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
      v_email, crypt(right(p_nim, 6), gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('nim', p_nim, 'nama', p_nama), now(), now(),
      '', '', '', '', ''
    );
    insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (v_id::text, v_id,
            jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
            'email', now(), now(), now());
  end if;

  insert into public.profiles (id, nim, nama, role, wajib_ganti_password)
  values (v_id, p_nim, coalesce(trim(p_nama), ''), 'mahasiswa', true)
  on conflict (id) do update set nim = excluded.nim, nama = excluded.nama,
    wajib_ganti_password = true;
  return v_id;
end $$;

-- Impor daftar mahasiswa ke sebuah kelas.
-- p_rows: [{"nim":"103022500013","nama":"Alexander"}, ...]
create or replace function public.admin_impor_peserta(p_kelas uuid, p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare
  r jsonb;
  v_id uuid;
  v_n int := 0;
begin
  if not public.is_admin() then raise exception 'Hanya admin'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    v_id := public.admin_buat_mahasiswa(r->>'nim', r->>'nama');
    insert into public.peserta (kelas_id, mahasiswa_id) values (p_kelas, v_id)
    on conflict do nothing;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- Kembalikan password mahasiswa ke 6 digit terakhir NIM.
create or replace function public.admin_reset_password(p_mahasiswa uuid)
returns void language plpgsql security definer
set search_path = public, extensions as $$
declare v_nim text;
begin
  if not public.is_admin() then raise exception 'Hanya admin'; end if;
  select nim into v_nim from public.profiles where id = p_mahasiswa;
  if v_nim is null then raise exception 'Mahasiswa tidak ditemukan'; end if;
  update auth.users set encrypted_password = crypt(right(v_nim, 6), gen_salt('bf')),
    updated_at = now() where id = p_mahasiswa;
  update public.profiles set wajib_ganti_password = true where id = p_mahasiswa;
end $$;

-- Dipanggil mahasiswa setelah berhasil mengganti password.
create or replace function public.selesai_ganti_password()
returns void language sql security definer set search_path = public as $$
  update public.profiles set wajib_ganti_password = false where id = auth.uid()
$$;

-- Hak eksekusi: hanya pengguna yang sudah login.
revoke all on function public.admin_buat_mahasiswa(text, text) from public, anon;
revoke all on function public.admin_impor_peserta(uuid, jsonb) from public, anon;
revoke all on function public.admin_reset_password(uuid) from public, anon;
revoke all on function public.selesai_ganti_password() from public, anon;
grant execute on function public.admin_buat_mahasiswa(text, text) to authenticated;
grant execute on function public.admin_impor_peserta(uuid, jsonb) to authenticated;
grant execute on function public.admin_reset_password(uuid) to authenticated;
grant execute on function public.selesai_ganti_password() to authenticated;

grant select on public.rekap_nilai, public.total_bobot_kelas to authenticated;

-- Hak akses tabel untuk pengguna yang login (tetap dibatasi RLS di atas).
-- Diperlukan bila opsi "Grant API access to new tables automatically" mati.
grant usage on schema public to authenticated;
grant select, insert, update, delete on
  public.profiles, public.kelas, public.peserta, public.kategori,
  public.asesmen, public.nilai, public.indeks_rentang
  to authenticated;

-- ---------------------------------------------------------------------
-- Rata-rata kelas per asesmen untuk halaman mahasiswa.
-- Mahasiswa hanya boleh memanggil untuk kelas yang diikutinya; yang
-- dikembalikan hanya rata-rata, bukan nilai mahasiswa lain.
-- ---------------------------------------------------------------------
create or replace function public.rata_kelas(p_kelas uuid)
returns table (asesmen_id uuid, rata numeric, jumlah int)
language sql stable security definer set search_path = public as $$
  select a.id, round(avg(n.skor), 2), count(n.skor)::int
  from public.asesmen a
  left join public.nilai n on n.asesmen_id = a.id
    and n.mahasiswa_id in (select s.mahasiswa_id from public.peserta s where s.kelas_id = p_kelas)
  where a.kelas_id = p_kelas
    and (public.is_admin() or exists (
      select 1 from public.peserta s where s.kelas_id = p_kelas and s.mahasiswa_id = auth.uid()))
  group by a.id
$$;
revoke all on function public.rata_kelas(uuid) from public, anon;
grant execute on function public.rata_kelas(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Halaman Kelola Mahasiswa: ubah dan hapus mahasiswa beserta akun loginnya.
-- ---------------------------------------------------------------------

-- Ganti NIM juga mengganti username login. Password ikut 6 digit terakhir NIM baru
-- hanya bila mahasiswa belum pernah membuat password sendiri.
create or replace function public.admin_ubah_mahasiswa(p_mahasiswa uuid, p_nim text, p_nama text)
returns void language plpgsql security definer
set search_path = public, extensions as $$
declare
  v public.profiles;
  v_email text;
begin
  if not public.is_admin() then raise exception 'Hanya admin'; end if;
  p_nim := trim(p_nim); p_nama := trim(p_nama);
  if p_nim is null or p_nim !~ '^[0-9]{6,}$' then raise exception 'NIM tidak valid: %', p_nim; end if;
  if coalesce(p_nama, '') = '' then raise exception 'Nama tidak boleh kosong'; end if;
  select * into v from public.profiles where id = p_mahasiswa and role = 'mahasiswa';
  if not found then raise exception 'Mahasiswa tidak ditemukan'; end if;

  update public.profiles set nim = p_nim, nama = p_nama where id = p_mahasiswa;
  if v.nim is distinct from p_nim then
    v_email := public.email_mahasiswa(p_nim);
    update auth.users set email = v_email, updated_at = now(),
      raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('nim', p_nim, 'nama', p_nama),
      encrypted_password = case when v.wajib_ganti_password
        then crypt(right(p_nim, 6), gen_salt('bf')) else encrypted_password end
      where id = p_mahasiswa;
    update auth.identities set identity_data = identity_data || jsonb_build_object('email', v_email), updated_at = now()
      where user_id = p_mahasiswa and provider = 'email';
  end if;
exception when unique_violation then
  raise exception 'NIM % sudah dipakai mahasiswa lain', p_nim;
end $$;

-- Hapus akun login; profil, keikutsertaan kelas, dan nilainya ikut terhapus (cascade).
create or replace function public.admin_hapus_mahasiswa(p_mahasiswa uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Hanya admin'; end if;
  if not exists (select 1 from public.profiles where id = p_mahasiswa and role = 'mahasiswa') then
    raise exception 'Mahasiswa tidak ditemukan';
  end if;
  delete from auth.users where id = p_mahasiswa;
end $$;

revoke all on function public.admin_ubah_mahasiswa(uuid, text, text) from public, anon;
revoke all on function public.admin_hapus_mahasiswa(uuid) from public, anon;
grant execute on function public.admin_ubah_mahasiswa(uuid, text, text) to authenticated;
grant execute on function public.admin_hapus_mahasiswa(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Halaman Kelola AsDos: akun asisten dosen, penugasannya ke MK, dan hak aksesnya.
-- Jalankan sekali di Supabase > SQL Editor. Aman dijalankan ulang.
-- ---------------------------------------------------------------------

alter table public.profiles add column if not exists kode_asdos text unique;
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin', 'mahasiswa', 'asdos'));

-- Satu baris per penugasan: asdos boleh memegang beberapa MK, dan satu MK boleh punya beberapa asdos.
create table if not exists public.asdos_kelas (
  asdos_id uuid not null references public.profiles (id) on delete cascade,
  kelas_id uuid not null references public.kelas (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (asdos_id, kelas_id)
);
create index if not exists asdos_kelas_kelas_idx on public.asdos_kelas (kelas_id);
alter table public.asdos_kelas enable row level security;
revoke all on public.asdos_kelas from anon;
grant select, insert, update, delete on public.asdos_kelas to authenticated;

-- Login asdos cukup dengan Kode Asdos; halaman login menambahkan domain ini.
create or replace function public.email_asdos(p_kode text)
returns text language sql immutable as $$
  select lower(p_kode) || '@asdos.example.com'
$$;

-- MK yang dipegang asdos yang sedang login (kosong untuk mahasiswa dan admin).
create or replace function public.kelas_asdos_saya()
returns setof uuid language sql stable security definer set search_path = public as $$
  select ak.kelas_id from public.asdos_kelas ak
  join public.profiles p on p.id = ak.asdos_id and p.role = 'asdos'
  where ak.asdos_id = auth.uid()
$$;

-- Asdos hanya membaca data MK-nya sendiri, dan hanya bisa mengubah nilai di MK itu.
drop policy if exists asdos_kelas_select on public.asdos_kelas;
create policy asdos_kelas_select on public.asdos_kelas for select to authenticated
  using (asdos_id = auth.uid());
drop policy if exists asdos_kelas_admin on public.asdos_kelas;
create policy asdos_kelas_admin on public.asdos_kelas for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists kelas_asdos on public.kelas;
create policy kelas_asdos on public.kelas for select to authenticated
  using (id in (select public.kelas_asdos_saya()));
drop policy if exists kategori_asdos on public.kategori;
create policy kategori_asdos on public.kategori for select to authenticated
  using (kelas_id in (select public.kelas_asdos_saya()));
drop policy if exists asesmen_asdos on public.asesmen;
create policy asesmen_asdos on public.asesmen for select to authenticated
  using (kelas_id in (select public.kelas_asdos_saya()));
drop policy if exists peserta_asdos on public.peserta;
create policy peserta_asdos on public.peserta for select to authenticated
  using (kelas_id in (select public.kelas_asdos_saya()));
drop policy if exists profiles_asdos on public.profiles;
create policy profiles_asdos on public.profiles for select to authenticated
  using (id in (select s.mahasiswa_id from public.peserta s
                where s.kelas_id in (select public.kelas_asdos_saya())));

-- Asesmen dan mahasiswanya harus sama-sama dari MK yang dipegang asdos.
drop policy if exists nilai_asdos on public.nilai;
create policy nilai_asdos on public.nilai for all to authenticated
  using (exists (
    select 1 from public.asesmen a join public.peserta s on s.kelas_id = a.kelas_id
    where a.id = nilai.asesmen_id and s.mahasiswa_id = nilai.mahasiswa_id
      and a.kelas_id in (select public.kelas_asdos_saya())))
  with check (exists (
    select 1 from public.asesmen a join public.peserta s on s.kelas_id = a.kelas_id
    where a.id = nilai.asesmen_id and s.mahasiswa_id = nilai.mahasiswa_id
      and a.kelas_id in (select public.kelas_asdos_saya())));

-- Kode disimpan huruf besar. Harus ada hurufnya, supaya tidak tertukar dengan NIM saat login.
create or replace function public.periksa_kode_asdos(p_kode text)
returns text language plpgsql immutable as $$
begin
  p_kode := upper(trim(p_kode));
  if p_kode is null or p_kode !~ '^[A-Z0-9]{2,20}$' or p_kode !~ '[A-Z]' then
    raise exception 'Kode Asdos tidak valid: %', p_kode;
  end if;
  return p_kode;
end $$;

-- Tugaskan asdos ke MK. Kode baru: akunnya dibuat, password awalnya (= Kode Asdos) dikembalikan.
-- Kode yang sudah ada: hanya menambah MK-nya, dan yang dikembalikan null.
create or replace function public.admin_tambah_asdos(p_kode text, p_nama text, p_kelas uuid)
returns text language plpgsql security definer
set search_path = public, extensions as $$
declare
  v_id uuid;
  v_email text;
  v_pass text; -- tetap null bila akunnya sudah ada
begin
  if not public.is_admin() then raise exception 'Hanya admin'; end if;
  p_kode := public.periksa_kode_asdos(p_kode); p_nama := trim(p_nama);
  if p_kelas is null then raise exception 'Kelas belum dipilih'; end if;

  select id into v_id from public.profiles where kode_asdos = p_kode;
  if v_id is null then
    if coalesce(p_nama, '') = '' then raise exception 'Nama tidak boleh kosong'; end if;
    v_id := gen_random_uuid();
    v_email := public.email_asdos(p_kode);
    v_pass := p_kode;
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change,
      email_change_token_current
    ) values (
      '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
      v_email, crypt(v_pass, gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('kode_asdos', p_kode, 'nama', p_nama), now(), now(),
      '', '', '', '', ''
    );
    insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (v_id::text, v_id,
            jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
            'email', now(), now(), now());
    insert into public.profiles (id, kode_asdos, nama, role, wajib_ganti_password)
    values (v_id, p_kode, p_nama, 'asdos', true)
    on conflict (id) do update set kode_asdos = excluded.kode_asdos, nama = excluded.nama,
      role = 'asdos', wajib_ganti_password = true;
  end if;

  insert into public.asdos_kelas (asdos_id, kelas_id) values (v_id, p_kelas);
  return v_pass;
exception when unique_violation then
  raise exception 'Kode Asdos % sudah ada di MK ini', p_kode;
end $$;

-- Ubah kode (= username login), nama, dan MK dari satu penugasan. Password ikut
-- Kode Asdos baru hanya bila asdos belum pernah membuat password sendiri.
-- p_kelas_lama null = asdos yang sedang tidak punya MK.
create or replace function public.admin_ubah_asdos(p_asdos uuid, p_kelas_lama uuid, p_kode text, p_nama text, p_kelas uuid)
returns void language plpgsql security definer
set search_path = public, extensions as $$
declare
  v_email text;
  v_awal boolean; -- masih memakai password awal
begin
  if not public.is_admin() then raise exception 'Hanya admin'; end if;
  p_kode := public.periksa_kode_asdos(p_kode); p_nama := trim(p_nama);
  if coalesce(p_nama, '') = '' then raise exception 'Nama tidak boleh kosong'; end if;
  if p_kelas is null then raise exception 'Kelas belum dipilih'; end if;
  select wajib_ganti_password into v_awal from public.profiles where id = p_asdos and role = 'asdos';
  if not found then raise exception 'Asdos tidak ditemukan'; end if;
  if p_kelas is distinct from p_kelas_lama
    and exists (select 1 from public.asdos_kelas where asdos_id = p_asdos and kelas_id = p_kelas) then
    raise exception 'Asdos ini sudah memegang MK tersebut';
  end if;

  update public.profiles set kode_asdos = p_kode, nama = p_nama where id = p_asdos;
  v_email := public.email_asdos(p_kode);
  update auth.users set email = v_email, updated_at = now(),
    raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('kode_asdos', p_kode, 'nama', p_nama),
    encrypted_password = case when v_awal then crypt(p_kode, gen_salt('bf')) else encrypted_password end
    where id = p_asdos;
  update auth.identities set identity_data = identity_data || jsonb_build_object('email', v_email), updated_at = now()
    where user_id = p_asdos and provider = 'email';

  if p_kelas is distinct from p_kelas_lama then
    delete from public.asdos_kelas where asdos_id = p_asdos and kelas_id = p_kelas_lama;
    insert into public.asdos_kelas (asdos_id, kelas_id) values (p_asdos, p_kelas);
  end if;
exception when unique_violation then
  raise exception 'Kode Asdos % sudah dipakai asdos lain', p_kode;
end $$;

-- Lepas asdos dari satu MK. Kalau itu MK terakhirnya, akun loginnya ikut dihapus (hasil: true).
create or replace function public.admin_hapus_asdos(p_asdos uuid, p_kelas uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Hanya admin'; end if;
  if not exists (select 1 from public.profiles where id = p_asdos and role = 'asdos') then
    raise exception 'Asdos tidak ditemukan';
  end if;
  delete from public.asdos_kelas where asdos_id = p_asdos and kelas_id = p_kelas;
  if exists (select 1 from public.asdos_kelas where asdos_id = p_asdos) then return false; end if;
  delete from auth.users where id = p_asdos;
  return true;
end $$;

-- Admin menetapkan password baru untuk asdos. Password ini langsung berlaku, tanpa diminta ganti lagi.
drop function if exists public.admin_reset_password_asdos(uuid); -- versi lama
create or replace function public.admin_reset_password_asdos(p_asdos uuid, p_password text)
returns void language plpgsql security definer
set search_path = public, extensions as $$
begin
  if not public.is_admin() then raise exception 'Hanya admin'; end if;
  if p_password is null or length(p_password) < 6 or octet_length(p_password) > 72 then -- 72 = batas bcrypt
    raise exception 'Password harus 6 sampai 72 karakter';
  end if;
  update public.profiles set wajib_ganti_password = false where id = p_asdos and role = 'asdos';
  if not found then raise exception 'Asdos tidak ditemukan'; end if;
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')), updated_at = now() where id = p_asdos;
end $$;

revoke all on function public.kelas_asdos_saya() from public, anon;
revoke all on function public.admin_tambah_asdos(text, text, uuid) from public, anon;
revoke all on function public.admin_ubah_asdos(uuid, uuid, text, text, uuid) from public, anon;
revoke all on function public.admin_hapus_asdos(uuid, uuid) from public, anon;
revoke all on function public.admin_reset_password_asdos(uuid, text) from public, anon;
grant execute on function public.kelas_asdos_saya() to authenticated;
grant execute on function public.admin_tambah_asdos(text, text, uuid) to authenticated;
grant execute on function public.admin_ubah_asdos(uuid, uuid, text, text, uuid) to authenticated;
grant execute on function public.admin_hapus_asdos(uuid, uuid) to authenticated;
grant execute on function public.admin_reset_password_asdos(uuid, text) to authenticated;
notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------
-- Tombol Reset Password di Data Mahasiswa: admin menetapkan password baru.
-- Password ini langsung berlaku, tanpa diminta ganti lagi.
-- Jalankan sekali di Supabase > SQL Editor. Aman dijalankan ulang.
-- ---------------------------------------------------------------------
create or replace function public.admin_atur_password_mahasiswa(p_mahasiswa uuid, p_password text)
returns void language plpgsql security definer
set search_path = public, extensions as $$
begin
  if not public.is_admin() then raise exception 'Hanya admin'; end if;
  if p_password is null or length(p_password) < 6 or octet_length(p_password) > 72 then -- 72 = batas bcrypt
    raise exception 'Password harus 6 sampai 72 karakter';
  end if;
  update public.profiles set wajib_ganti_password = false where id = p_mahasiswa and role = 'mahasiswa' and nim is not null;
  if not found then raise exception 'Mahasiswa tidak ditemukan'; end if;
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')), updated_at = now() where id = p_mahasiswa;
end $$;
revoke all on function public.admin_atur_password_mahasiswa(uuid, text) from public, anon;
grant execute on function public.admin_atur_password_mahasiswa(uuid, text) to authenticated;
notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------
-- Nama MK boleh sama, Kode MK tidak boleh dipakai dua MK di semester yang sama.
-- Beberapa kelas dari MK yang sama tetap boleh, begitu juga kode yang sama di semester lain.
-- Jalankan sekali di Supabase > SQL Editor. Aman dijalankan ulang. Tidak mengubah data.
-- ---------------------------------------------------------------------
do $$
declare
  v_bentrok text;
begin
  select string_agg(t.kode || ' (' || t.semester || '): ' || t.nama, '; ') into v_bentrok from (
    select upper(trim(kode_mk)) as kode, semester, string_agg(distinct nama_mk, ', ') as nama
    from public.kelas where trim(kode_mk) <> ''
    group by 1, 2 having count(distinct nama_mk) > 1) t;
  if v_bentrok is not null then
    raise exception 'Kode MK ini dipakai lebih dari satu MK. Bedakan dulu kodenya di Kelola Mata Kuliah, lalu jalankan lagi: %', v_bentrok;
  end if;
end $$;

-- MK lama tanpa kode tetap dibedakan dari namanya.
create unique index if not exists kelas_kode_unik on public.kelas
  ((coalesce(nullif(upper(trim(kode_mk)), ''), nama_mk)), nama_kelas, semester);
alter table public.kelas drop constraint if exists kelas_nama_mk_nama_kelas_semester_key;

create or replace function public.periksa_kode_mk()
returns trigger language plpgsql set search_path = public as $$
declare
  v_nama text;
begin
  select nama_mk into v_nama from public.kelas
    where trim(new.kode_mk) <> '' and upper(trim(kode_mk)) = upper(trim(new.kode_mk))
      and semester = new.semester and nama_mk <> new.nama_mk limit 1;
  if found then raise exception 'Kode MK % sudah dipakai % di %', new.kode_mk, v_nama, new.semester; end if;
  return null;
end $$;
-- "after", supaya mengubah nama MK yang punya beberapa kelas dinilai setelah semua barisnya berubah.
drop trigger if exists periksa_kode_mk on public.kelas;
create trigger periksa_kode_mk after insert or update of kode_mk, nama_mk, semester on public.kelas
  for each row execute function public.periksa_kode_mk();
