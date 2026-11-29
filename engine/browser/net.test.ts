// 온라인 연결 코드: 연결 정보(SDP)를 코드 한 줄로 싸고 푼다. 코드가 아닌 글·다른 종류의 코드는 거부한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { packCode, unpackCode } from "./net.ts";

test("연결 코드: 싸고 풀면 그대로이고, 복사해 건네기 좋은 글자만 쓴다", async () => {
  const sdp = "v=0\r\no=- 46117317 2 IN IP4 127.0.0.1\r\na=candidate:1 1 udp 2113937151 192.168.0.2 5000 typ host\r\n".repeat(6);
  const code = await packCode("offer", sdp);
  assert.match(code, /^ARONA1-[A-Za-z0-9_-]+$/);
  assert.ok(code.length < sdp.length, "압축한다");
  assert.equal(await unpackCode("offer", `  ${code}\n`), sdp, "앞뒤 빈칸·줄바꿈은 봐준다");
});

test("연결 코드: 코드가 아니거나 종류가 다르면 undefined", async () => {
  const code = await packCode("offer", "v=0");
  assert.equal(await unpackCode("answer", code), undefined, "초대 코드를 응답 코드 자리에 넣었다");
  for (const bad of ["", "hello", "ARONA1-", "ARONA1-!!!!", "ARONA1-AAAA", code.slice(0, -4), "ARONA1-" + "A".repeat(30000)]) assert.equal(await unpackCode("offer", bad), undefined, bad.slice(0, 20));
});
