// 홈 화면 설치용. 저장해 두는 것 없이 항상 서버에서 새로 받는다.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
