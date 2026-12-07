-- 독서기록 어플의 저장 구조
-- 쓰는 법: Supabase 화면 왼쪽의 SQL Editor를 열고, 이 글 전체를 붙여 넣은 뒤 Run을 누른다.
-- 여러 번 실행해도 괜찮게 만들어 두었다 (이미 있으면 건너뛴다).
--
-- 규칙은 하나다: 모든 줄에는 만든 사람(owner_id)이 적히고, 로그인한 본인만 자기 줄을 읽고 쓸 수 있다.
-- 가족이 계정 하나를 같이 쓰므로, 어느 기기에서 로그인해도 같은 기록이 보인다.

-- 줄을 고칠 때마다 '고친 시각'을 서버 시계로 찍어 주는 장치
-- (기기마다 시계가 조금씩 달라도 "지난번 이후 바뀐 것"을 정확히 가져오려고 쓴다)
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end
$$;

-- 1. 우리 집 책: 한 번이라도 찍었거나 직접 등록한 책
create table if not exists public.books (
  owner_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key        text not null,               -- 책을 가리키는 이름표. 바코드가 있으면 ISBN 13자리, 없으면 어플이 만든 번호
  isbn       text not null default '',
  title      text not null default '',
  level      text not null default '',    -- JK3, J2 같은 단계. 비어 있으면 '단계 미정'
  category   text not null default 'ko',  -- ko 한글책, en 영어책
  series     text not null default '',
  author     text not null default '',
  publisher  text not null default '',
  cover      text not null default '',    -- 표지 그림 주소
  source     text not null default '',    -- 어디서 온 정보인지: list 목록, kakao 카카오 조회, openlibrary, manual 직접 입력, unknown 아직 모름
  fetched_at timestamptz,                 -- 조회 서비스에서 정보를 받아 온 때 (주기적으로 다시 받으려고 적어 둔다)
  extra      jsonb not null default '{}'::jsonb,  -- 나중에 생길 정보를 넣을 빈 칸 (표를 다시 고치지 않으려고 미리 둔다)
  deleted    boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (owner_id, key)
);

-- 2. 읽은 기록: 한 번 읽을 때마다 한 줄 (같은 책을 세 번 읽으면 세 줄)
create table if not exists public.reads (
  owner_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id         uuid not null,               -- 어플이 만든 번호 (인터넷이 끊겨 있어도 겹치지 않게 기기에서 만든다)
  day        date not null,               -- 읽은 날
  book_key   text not null,               -- 어느 책인지 (books.key)
  category   text not null,               -- ko 한글책, en 영어책, listen 집중듣기
  read_at    timestamptz not null default now(),
  extra      jsonb not null default '{}'::jsonb,  -- 나중에 생길 정보를 넣을 빈 칸
  deleted    boolean not null default false,  -- 횟수를 내리면 지우지 않고 표시만 한다 (다른 기기도 알 수 있게)
  updated_at timestamptz not null default now(),
  primary key (owner_id, id)
);

-- 3. 하루 시간 기록: 날짜와 분류마다 몇 분 읽었는지
create table if not exists public.day_times (
  owner_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day        date not null,
  category   text not null,
  minutes    integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (owner_id, day, category)
);

-- 4. 설정: 아이 이름, 하루 목표 시간 같은 것
create table if not exists public.settings (
  owner_id   uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 5. 책 목록 파일: 단계별 추천 목록을 통째로 넣어 둔다 (kind: ko 한글책 목록, en 영어책 목록)
--    파일이 커서 한 번에 올리면 막힐 수 있으므로 여러 조각(part 0, 1, 2 ...)으로 나눠 넣는다.
create table if not exists public.catalogs (
  owner_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind       text not null,
  part       integer not null default 0,  -- 몇 번째 조각인지
  parts      integer not null default 1,  -- 모두 몇 조각인지
  body       text not null,               -- 목록 파일 내용 (조각)
  count      integer not null default 0,  -- 몇 권인지
  made       text not null default '',    -- 목록을 만든 날
  updated_at timestamptz not null default now(),
  primary key (owner_id, kind, part)
);

-- "지난번 이후 바뀐 것"을 빨리 찾기 위한 색인
create index if not exists books_changed on public.books (owner_id, updated_at);
create index if not exists reads_changed on public.reads (owner_id, updated_at);
create index if not exists reads_by_day on public.reads (owner_id, day);
create index if not exists day_times_changed on public.day_times (owner_id, updated_at);

-- 표마다: 고친 시각 찍기, 본인만 읽고 쓰는 규칙 걸기
do $$
declare
  t text;
begin
  foreach t in array array['books', 'reads', 'day_times', 'settings', 'catalogs'] loop
    execute format('drop trigger if exists touch_updated_at on public.%I', t);
    execute format('create trigger touch_updated_at before insert or update on public.%I for each row execute function public.touch_updated_at()', t);

    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "본인 것만" on public.%I', t);
    execute format('create policy "본인 것만" on public.%I for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()))', t);

    -- 로그인한 사람에게만 표를 열어 준다 (로그인하지 않은 방문자는 아무것도 못 본다)
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end
$$;
