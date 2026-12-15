-- ============================================================================
--  우리 사진 보드 — Supabase 설정 SQL (2026-12 판 · 여러 번 실행해도 안전)
--  기존 가족 앱(family-calendar / family-bookshelf)과 같은 프로젝트를 씁니다.
--    프로젝트: https://tuejokazctxejnpjmwwt.supabase.co  (서울 리전)
--
--  사용법
--   1) Supabase 대시보드 > SQL Editor 에 이 파일 전체를 붙여넣고 RUN.
--      (family-calendar 의 supabase-setup.sql 이 먼저 적용되어 있어야 합니다.
--       관리자 비밀번호 해시가 private.family_secrets 에 들어 있기 때문입니다.)
--   2) 끝입니다. 따로 비밀번호를 넣을 곳은 없습니다.
--      관리자 비밀번호는 이미 저장돼 있는 가족 비밀번호의 bcrypt 해시를 그대로 씁니다.
--      그래서 이 파일에도, index.html / app.js 에도 비밀번호 평문이 없습니다.
--
--  이번 판에서 더해지는 것 (이미 있는 표·데이터는 지우지 않습니다)
--   · public.photo_board_boards  — 보드(탭) 목록. 'default' 기본 보드가 들어갑니다.
--   · public.photo_board_posts   — board_id, youtube_url, edit_token 컬럼 추가
--   · 본인 글 수정/삭제 RPC (edit_token 이 맞을 때만)
--   · 보드 만들기/이름 바꾸기/지우기 RPC (관리자 비밀번호 확인)
--   · photo_board_features() — 앱이 새 기능이 켜졌는지 확인하는 함수
--
--  보안 구조
--   · 사진 목록·보드 목록 읽기와 사진 올리기만 anon 키로 가능 (RLS + 컬럼 단위 최소 권한).
--   · 표에 직접 update/delete 권한은 주지 않습니다. 수정·삭제는 아래 RPC 로만.
--   · edit_token 은 서버에서 sha256 해시로 바꿔 저장하고, anon 은 그 컬럼을 읽을 수 없습니다.
--   · 관리자 비밀번호를 몰라도 사진·보드를 지울 수 없습니다.
-- ============================================================================

-- 0) 선행 조건 확인 ----------------------------------------------------------
do $$
begin
  if to_regclass('private.family_secrets') is null then
    raise exception '먼저 family-calendar 의 supabase-setup.sql 을 실행해 주세요. (관리자 비밀번호 해시를 함께 씁니다)';
  end if;
  if not exists (select 1 from private.family_secrets where family_id = 'family') then
    raise exception 'private.family_secrets 에 family_id = ''family'' 비밀번호가 없습니다.';
  end if;
end $$;

-- 1) 보드(탭) 표 -------------------------------------------------------------
create table if not exists public.photo_board_boards (
  id          text primary key check (id ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  title       text not null check (char_length(btrim(title)) between 1 and 30),
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now()
);

comment on table public.photo_board_boards is '우리 사진 보드 — 탭으로 나눈 보드 목록';

insert into public.photo_board_boards (id, title, sort_order)
values ('default', '우리 사진 보드', 0)
on conflict (id) do nothing;

-- 2) 사진 표 -----------------------------------------------------------------
create table if not exists public.photo_board_posts (
  id          uuid primary key default gen_random_uuid(),
  author      text not null check (char_length(btrim(author)) between 1 and 20),
  memo        text not null default '' check (char_length(memo) <= 80),
  image_data  text not null check (
                image_data like 'data:image/%'
                and char_length(image_data) <= 2400000      -- 대략 1.7MB 이하 사진
              ),
  created_at  timestamptz not null default now()
);

-- 이미 있는 표에 새 컬럼을 더한다(있으면 넘어감).
alter table public.photo_board_posts add column if not exists youtube_url text;
alter table public.photo_board_posts add column if not exists edit_token  text;
alter table public.photo_board_posts add column if not exists board_id    text not null default 'default';

comment on table  public.photo_board_posts is '우리 사진 보드 — 참여자가 올린 사진(브라우저에서 줄인 data URL)';
comment on column public.photo_board_posts.image_data  is 'data:image/jpeg;base64,... (클라이언트에서 최대 1400px, JPEG 0.82로 축소)';
comment on column public.photo_board_posts.youtube_url is '크게 보기에서 소리만 재생할 유튜브 주소(https://www.youtube.com/watch?v=…)';
comment on column public.photo_board_posts.edit_token  is '본인 글 수정 열쇠의 sha256 해시 — 클라이언트에는 내려주지 않는다';
comment on column public.photo_board_posts.board_id    is '어느 보드(탭)에 올린 사진인지';

-- 3) 제약 조건 (재실행 가능) --------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'photo_board_posts_youtube_chk'
       and conrelid = 'public.photo_board_posts'::regclass
  ) then
    alter table public.photo_board_posts
      add constraint photo_board_posts_youtube_chk
      check (youtube_url is null
             or (char_length(youtube_url) between 8 and 500 and youtube_url like 'https://%'));
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'photo_board_posts_token_chk'
       and conrelid = 'public.photo_board_posts'::regclass
  ) then
    alter table public.photo_board_posts
      add constraint photo_board_posts_token_chk
      check (edit_token is null or edit_token ~ '^[0-9a-f]{64}$');
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'photo_board_posts_board_fk'
       and conrelid = 'public.photo_board_posts'::regclass
  ) then
    alter table public.photo_board_posts
      add constraint photo_board_posts_board_fk
      foreign key (board_id) references public.photo_board_boards (id) on delete cascade;
  end if;
end $$;

create index if not exists photo_board_posts_created_idx
  on public.photo_board_posts (created_at desc);
create index if not exists photo_board_posts_board_idx
  on public.photo_board_posts (board_id, created_at desc);

-- 4) 편집 열쇠 해시 -----------------------------------------------------------
--    브라우저가 보낸 edit_token(UUID)은 저장 직전에 sha256 해시로 바뀝니다.
--    그래서 표를 통째로 읽어도 남의 글을 고칠 열쇠는 나오지 않습니다.
create or replace function private.photo_board_hash_edit_token()
returns trigger
language plpgsql
security definer
set search_path = private, public, extensions, pg_catalog
as $$
begin
  if new.edit_token is not null and char_length(new.edit_token) <> 64 then
    new.edit_token := encode(extensions.digest(new.edit_token, 'sha256'), 'hex');
  end if;
  return new;
end;
$$;

revoke all on function private.photo_board_hash_edit_token() from public, anon, authenticated;

drop trigger if exists photo_board_hash_token on public.photo_board_posts;
create trigger photo_board_hash_token
  before insert on public.photo_board_posts
  for each row execute function private.photo_board_hash_edit_token();

-- 5) RLS --------------------------------------------------------------------
alter table public.photo_board_boards enable row level security;
alter table public.photo_board_posts  enable row level security;

-- 보드 목록: 누구나 읽기. 만들기·이름 바꾸기·지우기는 RPC 로만.
drop policy if exists photo_board_boards_read on public.photo_board_boards;
create policy photo_board_boards_read on public.photo_board_boards
  for select to anon, authenticated
  using (true);

-- 사진 읽기: 누구나
drop policy if exists photo_board_read on public.photo_board_posts;
create policy photo_board_read on public.photo_board_posts
  for select to anon, authenticated
  using (true);

-- 사진 올리기: 누구나. 지우기·고치기 정책은 만들지 않습니다.
drop policy if exists photo_board_insert on public.photo_board_posts;
create policy photo_board_insert on public.photo_board_posts
  for insert to anon, authenticated
  with check (
    char_length(btrim(author)) between 1 and 20
    and char_length(coalesce(memo, '')) <= 80
    and image_data like 'data:image/%'
    and char_length(image_data) <= 2400000
    and (youtube_url is null or (char_length(youtube_url) <= 500 and youtube_url like 'https://%'))
    and exists (select 1 from public.photo_board_boards b where b.id = board_id)
  );

-- 6) 권한 (컬럼 단위 최소 권한) ----------------------------------------------
--    edit_token 은 select 목록에서 빼 두어 클라이언트가 읽을 수 없습니다.
revoke all on table public.photo_board_posts from anon, authenticated;
grant select (id, board_id, author, memo, image_data, youtube_url, created_at)
  on table public.photo_board_posts to anon, authenticated;
grant insert (board_id, author, memo, image_data, youtube_url, edit_token)
  on table public.photo_board_posts to anon, authenticated;

revoke all on table public.photo_board_boards from anon, authenticated;
grant select (id, title, sort_order, created_at)
  on table public.photo_board_boards to anon, authenticated;

-- 7) 관리자 비밀번호 확인 (내부용) -------------------------------------------
--    private.family_secrets(family_id='family').passcode_hash 와 bcrypt 비교.
create or replace function private.photo_board_check(pass text)
returns boolean
language sql
security definer
set search_path = private, extensions, pg_catalog
as $$
  select exists (
    select 1
      from private.family_secrets s
     where s.family_id = 'family'
       and pass is not null
       and s.passcode_hash = extensions.crypt(pass, s.passcode_hash)
  );
$$;

revoke all on function private.photo_board_check(text) from public, anon, authenticated;

-- 8) 앱이 부르는 함수 (public) ----------------------------------------------
-- 8-1) 관리자 모드 열기
create or replace function public.photo_board_unlock(pass text)
returns boolean
language sql
security definer
set search_path = private, public, extensions, pg_catalog
as $$
  select private.photo_board_check(pass);
$$;

-- 8-2) 한 장 삭제 (관리자)
create or replace function public.photo_board_delete_post(pass text, post_id uuid)
returns boolean
language plpgsql
security definer
set search_path = private, public, extensions, pg_catalog
as $$
begin
  if not private.photo_board_check(pass) then
    return false;
  end if;

  delete from public.photo_board_posts where id = post_id;
  return found;
end;
$$;

-- 8-3) 여러 장 한꺼번에 삭제 (관리자 ‘선택 삭제’)
create or replace function public.photo_board_delete_posts(pass text, post_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = private, public, extensions, pg_catalog
as $$
declare
  v_count integer := 0;
begin
  if not private.photo_board_check(pass) then
    return 0;
  end if;
  if post_ids is null or array_length(post_ids, 1) is null then
    return 0;
  end if;

  with gone as (
    delete from public.photo_board_posts
     where id = any(post_ids)
     returning 1
  )
  select count(*) into v_count from gone;

  return v_count;
end;
$$;

-- 8-4) 내가 올린 글 고치기 (edit_token 이 맞을 때만)
drop function if exists public.photo_board_update_own_post(uuid, text, text, text, text);

create or replace function public.photo_board_update_own_post(
  p_post_id     uuid,
  p_edit_token  text,
  p_author      text,
  p_memo        text,
  p_youtube_url text,
  p_image_data  text default null
)
returns boolean
language plpgsql
security definer
set search_path = private, public, extensions, pg_catalog
as $$
declare
  v_hash text;
begin
  if p_post_id is null or p_edit_token is null or char_length(p_edit_token) < 16 then
    return false;
  end if;
  if p_author is null or char_length(btrim(p_author)) not between 1 and 20 then
    return false;
  end if;
  if char_length(coalesce(p_memo, '')) > 80 then
    return false;
  end if;
  if p_youtube_url is not null and p_youtube_url <> ''
     and (char_length(p_youtube_url) > 500 or p_youtube_url not like 'https://%') then
    return false;
  end if;
  if p_image_data is not null
     and (p_image_data not like 'data:image/%' or char_length(p_image_data) > 2400000) then
    return false;
  end if;

  v_hash := encode(extensions.digest(p_edit_token, 'sha256'), 'hex');

  update public.photo_board_posts
     set author      = btrim(p_author),
         memo        = coalesce(p_memo, ''),
         youtube_url = nullif(btrim(coalesce(p_youtube_url, '')), ''),
         image_data  = coalesce(p_image_data, image_data)
   where id = p_post_id
     and edit_token = v_hash;

  return found;
end;
$$;

-- 8-5) 내가 올린 글 지우기 (edit_token 이 맞을 때만)
create or replace function public.photo_board_delete_own_post(p_post_id uuid, p_edit_token text)
returns boolean
language plpgsql
security definer
set search_path = private, public, extensions, pg_catalog
as $$
declare
  v_hash text;
begin
  if p_post_id is null or p_edit_token is null or char_length(p_edit_token) < 16 then
    return false;
  end if;

  v_hash := encode(extensions.digest(p_edit_token, 'sha256'), 'hex');

  delete from public.photo_board_posts
   where id = p_post_id
     and edit_token = v_hash;

  return found;
end;
$$;

-- 8-6) 보드 만들기 (관리자)
create or replace function public.photo_board_create_board(pass text, p_title text)
returns jsonb
language plpgsql
security definer
set search_path = private, public, extensions, pg_catalog
as $$
declare
  v_title text := btrim(coalesce(p_title, ''));
  v_id    text;
  v_sort  integer;
begin
  if not private.photo_board_check(pass) then
    return null;
  end if;
  if char_length(v_title) < 1 or char_length(v_title) > 30 then
    return null;
  end if;

  select coalesce(max(sort_order) + 1, 0) into v_sort from public.photo_board_boards;
  v_id := 'b-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);

  insert into public.photo_board_boards (id, title, sort_order)
  values (v_id, v_title, v_sort);

  return jsonb_build_object('id', v_id, 'title', v_title, 'sort_order', v_sort);
end;
$$;

-- 8-7) 보드 이름 바꾸기 (관리자 · 기본 보드도 가능)
create or replace function public.photo_board_rename_board(pass text, p_board_id text, p_title text)
returns boolean
language plpgsql
security definer
set search_path = private, public, extensions, pg_catalog
as $$
declare
  v_title text := btrim(coalesce(p_title, ''));
begin
  if not private.photo_board_check(pass) then
    return false;
  end if;
  if p_board_id is null or char_length(v_title) < 1 or char_length(v_title) > 30 then
    return false;
  end if;

  update public.photo_board_boards
     set title = v_title
   where id = p_board_id;

  return found;
end;
$$;

-- 8-8) 보드 지우기 (관리자 · 기본 보드는 못 지움, 안의 사진도 함께)
create or replace function public.photo_board_delete_board(pass text, p_board_id text)
returns boolean
language plpgsql
security definer
set search_path = private, public, extensions, pg_catalog
as $$
begin
  if not private.photo_board_check(pass) then
    return false;
  end if;
  if p_board_id is null or p_board_id = 'default' then
    return false;
  end if;

  delete from public.photo_board_posts where board_id = p_board_id;
  delete from public.photo_board_boards where id = p_board_id;

  return found;
end;
$$;

-- 8-9) 새 기능이 켜졌는지 앱이 확인하는 함수
create or replace function public.photo_board_features()
returns jsonb
language sql
stable
security definer
set search_path = private, public, pg_catalog
as $$
  select jsonb_build_object(
    'schema', 3,
    'boards', true,
    'youtube', true,
    'edit', true
  );
$$;

-- 9) 함수 실행 권한 ---------------------------------------------------------
revoke all on function public.photo_board_unlock(text) from public;
revoke all on function public.photo_board_delete_post(text, uuid) from public;
revoke all on function public.photo_board_delete_posts(text, uuid[]) from public;
revoke all on function public.photo_board_update_own_post(uuid, text, text, text, text, text) from public;
revoke all on function public.photo_board_delete_own_post(uuid, text) from public;
revoke all on function public.photo_board_create_board(text, text) from public;
revoke all on function public.photo_board_rename_board(text, text, text) from public;
revoke all on function public.photo_board_delete_board(text, text) from public;
revoke all on function public.photo_board_features() from public;

grant execute on function public.photo_board_unlock(text) to anon, authenticated;
grant execute on function public.photo_board_delete_post(text, uuid) to anon, authenticated;
grant execute on function public.photo_board_delete_posts(text, uuid[]) to anon, authenticated;
grant execute on function public.photo_board_update_own_post(uuid, text, text, text, text, text) to anon, authenticated;
grant execute on function public.photo_board_delete_own_post(uuid, text) to anon, authenticated;
grant execute on function public.photo_board_create_board(text, text) to anon, authenticated;
grant execute on function public.photo_board_rename_board(text, text, text) to anon, authenticated;
grant execute on function public.photo_board_delete_board(text, text) to anon, authenticated;
grant execute on function public.photo_board_features() to anon, authenticated;

-- ============================================================================
--  확인용 (필요할 때만 실행)
--    select public.photo_board_features();                  -- 새 기능이 켜졌는지
--    select id, title, sort_order from public.photo_board_boards order by sort_order;
--    select board_id, count(*) from public.photo_board_posts group by board_id;
--    select public.photo_board_unlock('가족비밀번호');        -- true 면 정상
--  ※ 위 확인용 문장의 비밀번호도 실제 값을 적어 두지 말고 그때그때 입력하세요.
-- ============================================================================
