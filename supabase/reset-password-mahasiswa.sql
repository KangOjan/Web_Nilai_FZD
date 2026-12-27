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
