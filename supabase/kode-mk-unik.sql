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
