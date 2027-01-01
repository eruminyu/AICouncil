import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import type http from 'node:http';
import type { NextFunction, Request, Response } from 'express';
import type { TailscaleStatus } from '../../shared/types.js';
import {
  RemoteAuthManager,
  isLoopbackHostHeader,
  isOriginAllowed,
  resolveBindOptions,
  splitHostHeader,
  type ServerBindOptions,
} from './auth.js';

const LOCAL_BIND: ServerBindOptions = {
  host: '127.0.0.1',
  port: 3847,
  remoteEnabled: false,
  localOnly: true,
  tailscaleRequested: false,
};

interface FakeRequest {
  host?: string;
  origin?: string;
  peer?: string;
  headers?: Record<string, string>;
}

function request(spec: FakeRequest): http.IncomingMessage {
  const headers: Record<string, string> = { ...(spec.headers ?? {}) };
  if (spec.host !== undefined) headers.host = spec.host;
  if (spec.origin !== undefined) headers.origin = spec.origin;
  return {
    headers,
    url: '/api/host/exec',
    socket: { remoteAddress: spec.peer ?? '127.0.0.1' },
  } as unknown as http.IncomingMessage;
}

test('Host 머리글을 이름과 포트로 나눈다', () => {
  assert.deepEqual(splitHostHeader('127.0.0.1:3847'), { hostname: '127.0.0.1', port: '3847' });
  assert.deepEqual(splitHostHeader('LOCALHOST'), { hostname: 'localhost', port: '' });
  assert.deepEqual(splitHostHeader('[::1]:3847'), { hostname: '::1', port: '3847' });
  assert.deepEqual(splitHostHeader('[::1'), { hostname: '', port: '' });
  assert.deepEqual(splitHostHeader(undefined), { hostname: '', port: '' });

  assert.equal(isLoopbackHostHeader('localhost:3847'), true);
  assert.equal(isLoopbackHostHeader('[::1]:3847'), true);
  assert.equal(isLoopbackHostHeader('evil.example:3847'), false);
  assert.equal(isLoopbackHostHeader('0.0.0.0:3847'), false, '0.0.0.0 은 이 PC의 이름으로 치지 않는다');
  assert.equal(isLoopbackHostHeader(''), false);
});

test('이 서버의 화면에서 온 요청은 출처 검사를 통과한다', () => {
  const allowed: Array<[string, FakeRequest]> = [
    ['브라우저 밖의 호출(Origin 없음)', { host: '127.0.0.1:3847' }],
    ['앱 화면', { host: '127.0.0.1:3847', origin: 'http://127.0.0.1:3847' }],
    ['localhost 로 연 화면', { host: 'localhost:3847', origin: 'http://localhost:3847' }],
    ['이름만 다르게 부른 같은 PC', { host: '127.0.0.1:3847', origin: 'http://localhost:3847' }],
    ['IPv6 이름', { host: 'localhost:3847', origin: 'http://[::1]:3847' }],
    ['Tailscale 주소로 직접 연 화면', { host: '100.101.102.103:3847', origin: 'http://100.101.102.103:3847', peer: '100.64.0.7' }],
    ['Tailscale Serve(Host 유지)', { host: 'my-pc.tail1234.ts.net', origin: 'https://my-pc.tail1234.ts.net' }],
    [
      'Tailscale Serve(Host 바뀜)',
      { host: '127.0.0.1:3847', origin: 'https://my-pc.tail1234.ts.net', headers: { 'tailscale-user-login': 'me@example.com' } },
    ],
  ];
  for (const [name, spec] of allowed) {
    assert.equal(isOriginAllowed(request(spec)), true, name);
  }
});

test('다른 곳에서 온 요청은 출처 검사에서 걸린다', () => {
  const rejected: Array<[string, FakeRequest]> = [
    ['아무 웹사이트', { host: '127.0.0.1:3847', origin: 'https://example.com' }],
    ['출처를 숨긴 페이지', { host: '127.0.0.1:3847', origin: 'null' }],
    ['같은 PC의 다른 포트에서 도는 페이지', { host: '127.0.0.1:3847', origin: 'http://127.0.0.1:8080' }],
    ['넘겨받지 않은 요청의 *.ts.net 출처', { host: '127.0.0.1:3847', origin: 'https://attacker.tail9999.ts.net' }],
    ['Tailscale 망의 다른 기기가 내준 페이지', { host: '127.0.0.1:3847', origin: 'http://100.64.0.9:8080' }],
    ['포트만 같은 남의 도메인', { host: '127.0.0.1:3847', origin: 'http://evil.example:3847' }],
  ];
  for (const [name, spec] of rejected) {
    assert.equal(isOriginAllowed(request(spec)), false, name);
  }
});

test('개발용 Vite 화면(5173)은 --dev-ui 로 띄운 서버만 받는다', () => {
  const vite: FakeRequest[] = [
    { host: '127.0.0.1:3847', origin: 'http://localhost:5173' },
    { host: '127.0.0.1:3847', origin: 'http://127.0.0.1:5173' },
    { host: 'localhost:3847', origin: 'http://[::1]:5173' },
  ];
  for (const spec of vite) {
    // 묶인 앱 · 빌드해서 띄운 서버: 이 PC에서 5173번으로 뜬 다른 개발 서버의 페이지일 수 있다.
    assert.equal(isOriginAllowed(request(spec)), false, JSON.stringify(spec));
    assert.equal(isOriginAllowed(request(spec), { devUi: true }), true, JSON.stringify(spec));
  }
  // 개발 모드라도 이 PC의 이름이 아닌 곳의 5173은 받지 않는다.
  const foreign = { host: '127.0.0.1:3847', origin: 'http://evil.example:5173' };
  assert.equal(isOriginAllowed(request(foreign), { devUi: true }), false);

  // 검사를 거는 쪽(originGuard)이 서버를 띄운 방식을 그대로 따르는지
  const passes = (bind: ServerBindOptions): boolean => {
    let passed = false;
    const res = { status: () => res, json: () => res };
    new RemoteAuthManager(bind).originGuard(request(vite[0]) as unknown as Request, res as unknown as Response, (() => {
      passed = true;
    }) as NextFunction);
    return passed;
  };
  assert.equal(passes(LOCAL_BIND), false);
  assert.equal(passes({ ...LOCAL_BIND, devUi: true }), true);
});

test('개발 모드는 --dev-ui 를 붙여 띄웠을 때만 켜진다', () => {
  const argv = process.argv;
  try {
    process.argv = ['node', 'index.js'];
    assert.equal(resolveBindOptions().devUi, false);
    process.argv = ['node', 'index.js', '--port', '3847', '--dev-ui'];
    assert.equal(resolveBindOptions().devUi, true);
  } finally {
    process.argv = argv;
  }
});

test('같은 PC에서 와도 Host가 이 PC의 이름이 아니면 토큰을 요구한다', () => {
  const auth = new RemoteAuthManager(LOCAL_BIND);

  const trusted: FakeRequest[] = [
    { host: '127.0.0.1:3847' },
    { host: 'localhost:3847', peer: '::1' },
    { host: '[::1]:3847', peer: '::ffff:127.0.0.1' },
  ];
  for (const spec of trusted) {
    assert.equal(auth.requiresAuthForRequest(request(spec)), false, JSON.stringify(spec));
    assert.equal(auth.isAuthenticated(request(spec)), true, JSON.stringify(spec));
  }

  // DNS 리바인딩: 브라우저가 보기에는 같은 출처라 출처 검사는 통과한다. 그래서 Host로 한 번 더 가린다.
  const rebinding = { host: 'evil.example:3847', origin: 'http://evil.example:3847' };
  assert.equal(isOriginAllowed(request(rebinding)), true);
  assert.equal(auth.requiresAuthForRequest(request(rebinding)), true);
  assert.equal(auth.isAuthenticated(request(rebinding)), false);

  const needsToken: FakeRequest[] = [
    { host: '0.0.0.0:3847' },
    {},
    { host: '127.0.0.1:3847', headers: { 'tailscale-user-login': 'me@example.com' } },
    { host: 'my-pc.tail1234.ts.net' },
    { host: '127.0.0.1:3847', peer: '100.64.0.7' },
  ];
  for (const spec of needsToken) {
    assert.equal(auth.requiresAuthForRequest(request(spec)), true, JSON.stringify(spec));
    assert.equal(auth.isAuthenticated(request(spec)), false, JSON.stringify(spec));
  }
});

test('다른 웹사이트에서 온 요청은 403으로 끊고 다음 단계로 넘기지 않는다', () => {
  const auth = new RemoteAuthManager(LOCAL_BIND);
  const run = (spec: FakeRequest) => {
    const seen = { status: 0, body: undefined as unknown, passed: false };
    const res = {
      status(code: number) {
        seen.status = code;
        return res;
      },
      json(body: unknown) {
        seen.body = body;
        return res;
      },
    };
    auth.originGuard(request(spec) as unknown as Request, res as unknown as Response, (() => {
      seen.passed = true;
    }) as NextFunction);
    return seen;
  };

  const foreign = run({ host: '127.0.0.1:3847', origin: 'https://example.com' });
  assert.equal(foreign.passed, false);
  assert.equal(foreign.status, 403);
  assert.match(JSON.stringify(foreign.body), /받지 않습니다/);

  const own = run({ host: '127.0.0.1:3847', origin: 'http://127.0.0.1:3847' });
  assert.equal(own.passed, true);
  assert.equal(own.status, 0);
});

const FAKE_TAILSCALE: TailscaleStatus = {
  installed: true,
  running: true,
  backendState: 'Running',
  binaryPath: '/usr/bin/tailscale',
  selfHostName: 'my-pc',
  selfDnsName: 'my-pc.tail1234.ts.net',
  selfIp: '100.64.0.1',
  selfIps: ['100.64.0.1'],
  selfOs: 'windows',
  peers: [
    { id: 'p1', hostName: 'other-pc', shortName: 'other-pc', dnsName: 'other-pc.tail1234.ts.net', ip: '100.64.0.7', os: 'linux', online: true },
  ],
};

test('토큰을 확인하지 못한 쪽에는 이 PC의 이름 · 계정 · 주소 · Tailscale 기기 목록을 주지 않는다', async () => {
  const auth = new RemoteAuthManager(LOCAL_BIND);
  let asked = 0;
  const loadTailscale = async () => {
    asked++;
    return FAKE_TAILSCALE;
  };

  // 같은 PC에서 왔지만 Host가 이 PC의 이름이 아니라 토큰이 필요한 요청(토큰 없음).
  const info = await auth.buildStatusInfo(request({ host: 'evil.example:3847' }), loadTailscale);
  assert.equal(asked, 0, '확인하지 못한 쪽의 요청으로 Tailscale 상태를 알아보지 않는다');
  assert.equal(info.authenticated, false);
  assert.equal(info.requiresAuth, true);
  assert.equal(info.token, undefined);
  assert.equal(info.hostname, '');
  assert.equal(info.username, '');
  assert.equal(info.host, '');
  assert.equal(info.tailscaleBindIp, null);
  assert.deepEqual(info.lanUrls, []);
  assert.deepEqual(info.tailscaleUrls, []);
  assert.equal(info.sshTunnelCommand, '');
  assert.equal(info.tailscaleServeCommand, '');
  assert.deepEqual(info.tailscale.peers, []);
  assert.equal(info.tailscale.selfDnsName, '');
  assert.equal(info.tailscale.selfIp, null);
  const text = JSON.stringify(info);
  for (const secret of ['my-pc', 'other-pc', '100.64.0.']) {
    assert.ok(!text.includes(secret), `응답에 ${secret} 가 들어 있다`);
  }
  // 로그인 화면이 쓰는 값은 남아 있어야 한다.
  assert.equal(info.platform, process.platform);
  assert.equal(info.port, 3847);
});

test('이 PC의 화면에서 온 요청에는 전체 정보를 준다', async () => {
  const auth = new RemoteAuthManager(LOCAL_BIND);
  const info = await auth.buildStatusInfo(request({ host: '127.0.0.1:3847' }), async () => FAKE_TAILSCALE);
  assert.equal(info.authenticated, true);
  assert.equal(info.requiresAuth, false);
  assert.equal(info.hostname, os.hostname());
  assert.deepEqual(info.tailscaleUrls, ['http://my-pc.tail1234.ts.net:3847', 'http://100.64.0.1:3847']);
  assert.equal(info.tailscale.peers.length, 1);
  assert.ok(info.sshTunnelCommand.includes('my-pc.tail1234.ts.net'));
});
