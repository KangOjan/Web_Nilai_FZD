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
