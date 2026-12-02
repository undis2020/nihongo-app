# nihongo-app

나만의 일본어 공부 웹앱 (아이폰 홈 화면에 추가해서 사용)

- 처음 실행 시 목표 선택: 애니·드라마 / 여행 프리토킹 / JPT 준비 + 하루 공부량
- 목표에 맞춘 일차별 과정 (주차별로 접어서 보기, 지난·다음 일차 내용 보기)
- 히라가나 · 가타카나 · 기초 단어 · 기초 한자 · 문법 · 회화 문장 · 여행 회화 · 애니·드라마 표현
- 카드 뒤집기, 일본어 발음 듣기, 말하기 연습(음성 인식 / 녹음)
- 간격 반복 복습 (모름 → 오늘 다시, 알아요 → 1·3·7·14·30·60일 간격)
- 일본 상용한자 2,136자: 학년별(초등 1~6학년, 중학교 이상), 일본 한자와 한국 한자 나란히 비교, 음독·훈독, 사용 빈도 4단계, 찾기
- 공부 기록은 기기 안에 저장, 백업 파일로 내보내기/불러오기

## 파일
- `index.html` `style.css` `app.js`: 앱 화면과 동작
- `data.js`: 공부 내용 (단어·한자·문법·문장)
- `joyo.js`: 일본 상용한자 자료
- `sw.js` `manifest.webmanifest` `icons/`: 홈 화면 앱 설정, 오프라인 사용

## 자료 출처 (상용한자)
`joyo.js`는 아래 자료를 바탕으로 만들었고 CC BY-SA 4.0으로 공개합니다.
- 상용한자 목록·학년·읽기: 일본어 위키백과 「常用漢字一覧」 (문화청 상용한자표 2010), CC BY-SA 4.0
- 사용 빈도: [KANJIDIC2](https://www.edrdg.org/wiki/index.php/KANJIDIC_Project) (Electronic Dictionary Research and Development Group), CC BY-SA 4.0
- 한국 훈음: 교육부 한문 교육용 기초 한자 1800 (한국어 위키낱말사전 목록, CC BY-SA 4.0), 한국어문회 배정한자 대표 훈음 참고
- [libhangul](https://github.com/libhangul/libhangul) hanja.txt: Copyright (c) 2005,2006 Choe Hwanjin. All rights reserved. BSD 3-Clause License
