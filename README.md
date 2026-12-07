# 책탑 (독서기록 어플)

아이가 읽은 책을 바코드로 찍어 기록하는 웹 어플입니다. 주소로 열어서 쓰고, 아이폰 홈 화면에 추가할 수 있습니다.

- 읽은 책을 쌓아 놓고 뒤표지 바코드를 연달아 찍으면 그날 기록이 됩니다.
- 단계별 책 목록에 있는 책은 제목, 단계, 표지가 바로 뜹니다. 없는 책은 책 검색으로 찾아 새로 등록합니다.
- 기록은 폰 안에 먼저 저장되고 인터넷 저장소(Supabase)로 올라가서, 가족 계정으로 로그인한 다른 기기에서도 보입니다.

## 화면

| 주소 | 하는 일 |
| --- | --- |
| `index.html` | 어플 (로그인, 오늘, 달력, 통계, 찍기, 설정) |
| `test.html` | 바코드 시험판 (바코드가 잘 읽히는지 확인하는 화면) |

## 파일 구성

| 파일 | 하는 일 |
| --- | --- |
| `js/main.js` | 시작점. 로그인 상태에 따라 화면을 고른다 |
| `js/config.js` | 인터넷 저장소 주소와 공개 키, 분류와 단계 |
| `js/store.js` | 어플의 기억 (책, 읽은 기록, 시간, 설정) |
| `js/db.js` | 폰 안 저장소 (IndexedDB) |
| `js/sync.js` | 동기화 (올리고 받아 오기), 책 목록 받기, 책 조회 |
| `js/remote-supabase.js` | Supabase와 말을 주고받는 부분 |
| `js/catalog.js` | 책 목록에서 바코드 번호와 제목으로 찾기 |
| `js/ui-today.js` | 오늘 화면 |
| `js/ui-calendar.js` | 달력 화면 (날짜별 권수, 그날 기록 고치기) |
| `js/ui-stats.js` | 통계 화면 (오늘, 이번 주, 이번 달, 올해, 전체) |
| `js/rows.js` | 책 한 줄 (오늘 화면과 달력 화면이 같이 쓴다) |
| `js/ui-scan.js` | 찍기 화면 |
| `js/ui-editor.js` | 책 정보 고치기, 새 책 단계 고르기 |
| `js/ui-settings.js` | 설정 |
| `js/ui-import.js` | 목록 올리기 확인 창 (엑셀에서 읽은 책을 올리기 전에 보여 준다) |
| `js/excel.js` | 엑셀(.xlsx)과 CSV 파일 읽기 |
| `js/list-import.js` | 읽은 표에서 책 목록 뽑기 (칸 찾기, 한글책과 영어책 가리기, 지금 목록에 더하기) |
| `js/sheets.js`, `js/dom.js`, `js/dates.js`, `js/sound.js`, `js/env.js` | 창, 그리기 도구, 날짜, 소리, 여는 방식 알아내기 |
| `js/scanner.js`, `js/scan-worker.js`, `js/isbn.js` | 카메라 켜기, 바코드 읽기, 책 번호 확인 |
| `js/test.js`, `css/app.css` | 바코드 시험판 |
| `css/main.css` | 어플의 모양 |
| `supabase/schema.sql` | 저장 구조와 잠금 규칙 (Supabase SQL Editor에 붙여 넣어 실행) |
| `supabase/functions/book-lookup/index.ts` | 목록에 없는 책을 찾아 주는 중계 프로그램 (카카오 책 검색, Open Library) |
| `vendor/zxing-wasm/` | 바코드 인식 엔진 zxing-wasm 3.1.8 (MIT 라이선스) |
| `vendor/supabase/` | Supabase 공식 라이브러리 supabase-js 2.120.0 (MIT 라이선스) |
| `vendor/fflate/` | 엑셀 파일의 압축을 푸는 fflate 0.8.4 (MIT 라이선스). 목록을 올릴 때만 불러온다 |
| `manifest.webmanifest`, `icons/` | 홈 화면에 추가했을 때의 이름과 아이콘 |

빌드 과정이 없습니다. 파일을 고치고 올리면 그대로 반영됩니다.
`js/` 폴더에 파일을 새로 만들면 `index.html` 아래쪽의 파일 목록(안 뜰 때 스스로 고치기)에도 적습니다.

## 넣지 않는 것

이 저장소는 공개입니다. 독서 기록, 책 목록, 비밀 키는 여기에 넣지 않습니다.
`js/config.js`의 주소와 공개 키는 공개해도 되는 값이고, 기록은 로그인한 계정만 읽고 쓸 수 있게 저장소 쪽에서 잠겨 있습니다.
책 목록은 로그인한 뒤 설정 화면에서 엑셀(.xlsx)이나 CSV 파일로 올리며, 인터넷 저장소의 로그인 뒤쪽에만 있습니다. 파일은 폰 안에서 읽고, 올리면 지금 목록에 더해집니다.
