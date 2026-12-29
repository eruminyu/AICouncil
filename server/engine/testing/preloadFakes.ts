import { demoReviewScript, installFakeAgents } from './fakeAgents.js';

// 명령줄 도구를 실제 프로세스로 띄워 시험할 때 AI 도구 대신 가짜 참석자를 끼워 넣는다.
// 제품 코드에 시험용 분기를 두지 않으려고 NODE_OPTIONS의 --import로 먼저 불러오는 방식을 쓴다.
// 환경 변수는 자식 프로세스로 이어지므로, 백그라운드로 떼어 낸 실행 프로세스에도 그대로 적용된다.
installFakeAgents(demoReviewScript(), { delayMs: Number(process.env.AICOUNCIL_FAKE_DELAY_MS) || 1 });
