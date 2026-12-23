// 협업용 가짜 서버(e2e/fixtures)는 모듈을 읽을 때 E2E_PORT를 보므로, 이 파일을 가장 먼저 가져온다.
// 앱은 이 포트, 가짜 API 주소는 다음 포트를 쓴다.
process.env.E2E_PORT = process.env.BENCH_PORT || '4744';
