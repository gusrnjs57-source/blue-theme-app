// 앱(www/)에 넣을 웹 파일만 복사 — 저장소 맨 위의 웹 파일이 원본 (GitHub Pages와 같은 파일)
import { cpSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
const FILES = ['index.html', 'styles.css', 'manifest.webmanifest', 'native.js', 'app.js', 'attend.js', 'field.js', 'quote.js', 'snap.js', 'export.js', 'ship.js', 'visit.js', 'voice.js', 'import.js', 'assist.js', 'home.js'];
const DIRS = ['icons', 'vendor', 'fonts'];
rmSync('www', { recursive: true, force: true });
mkdirSync('www');
FILES.forEach((f) => cpSync(f, `www/${f}`));
DIRS.forEach((d) => cpSync(d, `www/${d}`, { recursive: true }));
// index.html이 부르는 js가 빠지지 않았는지 확인
const html = readFileSync('index.html', 'utf8');
const missing = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]).filter((s) => !s.startsWith('http') && !FILES.includes(s));
if (missing.length) { console.error('build-www: 복사 목록에 없는 스크립트', missing); process.exit(1); }
console.log('www 준비 완료');
