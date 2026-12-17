import test from 'node:test';
import assert from 'node:assert/strict';
import { areaOf, approxKm, haversineKm, driveText, distanceText, CENTROIDS } from '../modules/regionCentroids.js';
import { baseOf, pendingVisits, planTrips, nearbyCompanies, kakaoRouteUrl } from '../modules/visitRoute.js';
import { recommend, scoreConsultant } from '../modules/consultantRecommend.js';

test('주소 → 시·군·구 중심 좌표: 여러 표기', () => {
  assert.equal(areaOf('경상북도 상주시 가상로 1').key, '경북 상주시');
  assert.equal(areaOf('경북 상주시').key, '경북 상주시');
  assert.equal(areaOf('경북상주시 가상동').key, '경북 상주시');
  assert.equal(areaOf('세종특별자치시 가상로 20').key, '세종 세종시');
  assert.equal(areaOf('세종시').key, '세종 세종시');
  assert.equal(areaOf('제주시 가상동').key, '제주 제주시');
  assert.equal(areaOf('제주특별자치도 서귀포시 가상로').key, '제주 서귀포시');
  assert.equal(areaOf('광주광역시 북구 가상로').key, '광주 북구');
  assert.equal(areaOf('대전광역시 서구 가상로').label, '대전 서구'); // 광역시 구는 시를 붙여 구별
  assert.equal(areaOf('경기도 광주시 가상읍').key, '경기 광주시');
  assert.equal(areaOf('경남 창원시 의창구 가상로').key, '경남 창원시');
  assert.equal(areaOf('서울특별시 강남구').key, '서울 강남구');
  assert.equal(areaOf('전북특별자치도 김제시').key, '전북 김제시');
  assert.equal(areaOf('강원특별자치도 고성군').key, '강원 고성군');
  assert.equal(areaOf('경상남도 고성군').key, '경남 고성군');
  assert.equal(areaOf('충청남도 (가상) 논산시 연무읍').key, '충남 논산시');
  assert.equal(areaOf('인천 남구').key, '인천 미추홀구'); // 옛 이름
  assert.equal(areaOf('경북 군위군').key, '대구 군위군'); // 2023 편입
  assert.equal(areaOf('충청북도').level, 'province');
  assert.equal(areaOf('중구'), null); // 시도 없이 여러 곳에 있는 이름
  assert.equal(areaOf(''), null);
  assert.equal(areaOf('주소 미상'), null);
});

test('좌표표: 시군구 수와 범위', () => {
  const count = Object.values(CENTROIDS).reduce((sum, list) => sum + Object.keys(list).length, 0);
  assert.ok(count >= 225, `시군구 ${count}곳`);
  for (const [province, list] of Object.entries(CENTROIDS)) for (const [name, [lat, lng]] of Object.entries(list)) {
    assert.ok(lat > 33 && lat < 38.7 && lng > 124.5 && lng < 131, `${province} ${name}`);
  }
});

test('거리: 직선거리와 도로 계수, 시간 문구', () => {
  const seoul = areaOf('서울 중구'), busan = areaOf('부산 중구');
  const straight = haversineKm(seoul, busan);
  assert.ok(straight > 300 && straight < 345, String(straight));
  assert.equal(approxKm(seoul, busan), Math.round(straight * 1.3));
  assert.equal(approxKm(areaOf('경북 상주시'), areaOf('경상북도 상주시')), 5); // 같은 시군구
  const km = approxKm(areaOf('경북 상주시'), areaOf('경북 문경시'));
  assert.ok(km > 15 && km < 40, String(km));
  assert.equal(driveText(60), '차로 약 1시간 10분');
  assert.equal(driveText(20), '차로 약 30분');
  assert.equal(distanceText(42), '약 42 km · 차로 약 50분');
  assert.equal(distanceText(null), '');
});

const co = (id, address, extra = {}) => ({ id, business_name: id, address, status: '진단 대기', consultant_id: 'c1', ...extra });

test('출발 기준점: 등록 지역 > 담당 경영체 최다 지역 > 시도', () => {
  const companies = [co('a', '경북 상주시'), co('b', '경북 상주시'), co('c', '경북 문경시'), co('x', '전남 목포시', { consultant_id: 'c2' })];
  assert.equal(baseOf({ id: 'c1', region: ['경북 안동시'] }, companies).key, '경북 안동시');
  const history = baseOf({ id: 'c1', region: ['경북'] }, companies);
  assert.equal(history.key, '경북 상주시');
  assert.equal(history.source, 'history');
  assert.equal(baseOf({ id: 'c9', region: ['충남'] }, companies).level, 'province');
  assert.equal(baseOf({ id: 'c9', region: ['충청'] }, companies), null);
  // id 없이(내 경영체 화면) 넘긴 목록 전체를 본다
  assert.equal(baseOf({ region: null }, companies.slice(0, 3)).key, '경북 상주시');
});

test('방문 남은 곳: 진행 단계이거나 앞으로 잡힌 대면 회차가 있는 곳', () => {
  const companies = [co('a', '경북 상주시'), co('b', '경북 문경시', { status: '완료' }), co('c', '경북 김천시', { status: '보고서 검토' }), co('d', '경북 구미시', { status: '포기' }), co('e', '경북 예천군', { consultant_id: 'c2' })];
  const sessions = [
    { company_id: 'c', kind: 'consulting', round_number: 2, scheduled_on: '2026-12-20' },
    { company_id: 'a', kind: 'diagnosis', round_number: 1, scheduled_on: '2026-12-01' }, // 지난 일정
    { company_id: 'a', kind: 'consulting', round_number: 1, scheduled_on: '2026-12-22', remote: true }, // 비대면
  ];
  const visits = pendingVisits(companies, sessions, 'c1', { today: '2026-12-17' });
  assert.deepEqual(visits.map(v => v.company.id), ['a', 'c']);
  assert.equal(visits[1].nextDate, '2026-12-20');
  assert.equal(visits[1].nextLabel, '컨설팅 2회');
  assert.equal(visits[0].nextDate, '');
  assert.equal(pendingVisits(companies, sessions, null, { today: '2026-12-17' }).length, 3);
});

test('동선 묶기: 가까운 곳끼리, 기준점에서 가까운 순으로', () => {
  const visits = ['경북 상주시', '전남 목포시', '경북 문경시', '전남 무안군', '경북 예천군', '주소 미상'].map((address, i) => ({ company: co('v' + i, address), area: areaOf(address), nextDate: i === 2 ? '2026-12-20' : '' }));
  const base = areaOf('경북 상주시');
  const plan = planTrips(visits, base);
  assert.equal(plan.trips.length, 2);
  assert.deepEqual(plan.trips[0].stops.map(s => s.area.label), ['상주시', '문경시', '예천군']);
  assert.deepEqual(plan.trips[1].stops.map(s => s.area.label).sort(), ['목포시', '무안군']);
  assert.equal(plan.trips[0].stops[0].legKm, 5);
  assert.equal(plan.trips[0].sameDay, '2026-12-20');
  assert.ok(plan.trips[0].km < plan.trips[1].km);
  assert.equal(plan.trips[0].km, plan.trips[0].stops.reduce((s, x) => s + x.legKm, 0) + plan.trips[0].returnKm);
  assert.deepEqual(plan.unlocated.map(v => v.company.address), ['주소 미상']);
  // 하루 최대 곳 수
  const many = Array.from({ length: 6 }, (_, i) => ({ company: co('m' + i, '경북 상주시'), area: areaOf('경북 상주시') }));
  assert.deepEqual(planTrips(many, base).trips.map(t => t.stops.length), [4, 2]);
  // 기준점이 없으면 첫 방문지에서 시작
  assert.equal(planTrips(visits.slice(0, 1), null).trips.length, 1);
  assert.deepEqual(planTrips([], base).trips, []);
});

test('같은 날 멀리 떨어진 두 곳은 경고', () => {
  const visits = [
    { company: co('a', '경북 상주시'), area: areaOf('경북 상주시'), nextDate: '2026-12-20' },
    { company: co('b', '전남 목포시'), area: areaOf('전남 목포시'), nextDate: '2026-12-20' },
  ];
  const { clashes } = planTrips(visits, null);
  assert.equal(clashes.length, 1);
  assert.ok(clashes[0].km > 200);
});

test('이번 방문 때 같이 들를 만한 곳: 같은 담당 · 30km 안', () => {
  const companies = [co('a', '경북 상주시'), co('b', '경북 문경시'), co('c', '전남 목포시'), co('d', '경북 상주시', { consultant_id: 'c2' }), co('e', '경북 상주시', { status: '완료' })];
  const near = nearbyCompanies(companies[0], companies, [], { today: '2026-12-17' });
  assert.deepEqual(near.map(item => item.company.id), ['b']);
  assert.ok(near[0].km <= 30);
  assert.deepEqual(nearbyCompanies(co('z', '', {}), companies, []), []);
});

test('카카오맵 링크', () => {
  assert.equal(kakaoRouteUrl({ key: '경북 상주시' }, { address: '경북 문경시 가상로' }), 'https://map.kakao.com/?sName=' + encodeURIComponent('경북 상주시') + '&eName=' + encodeURIComponent('경북 문경시 가상로'));
  assert.equal(kakaoRouteUrl(null, { address: '세종시' }), 'https://map.kakao.com/?eName=' + encodeURIComponent('세종시'));
  assert.equal(kakaoRouteUrl(null, {}), '');
});

test('추천 점수: 가까운 컨설턴트가 앞, 이유에 거리', () => {
  const people = [
    { id: 'far', name: '가', region: ['전남 목포시'], expertise: [], capacity: 5, active: true },
    { id: 'near', name: '나', region: ['경북 문경시'], expertise: [], capacity: 5, active: true },
    { id: 'none', name: '다', region: ['영남'], expertise: [], capacity: 5, active: true },
  ];
  const company = { id: 'x', business_name: 'x', address: '경북 상주시 가상로', status: '배정 대기' };
  const top = recommend(company, people, []);
  assert.deepEqual(top.map(t => t.consultant.id), ['near', 'none', 'far']);
  assert.match(top[0].text, /문경시에서 약 \d+ km · 차로 약/);
  assert.equal(top[1].km, null);
  const same = scoreConsultant(company, { id: 's', region: ['경북 상주시'], capacity: 5 }, {});
  assert.match(same.reasons.join(' · '), /같은 시·군·구 · 상주시에서 약 5 km/);
  assert.ok(same.score > top[0].score);
  // 이력으로 찾은 기준점
  const history = recommend(company, [{ id: 'h', name: '라', region: [], capacity: 5, active: true }], [{ id: 'y', address: '경북 문경시', consultant_id: 'h', status: '컨설팅 진행' }]);
  assert.match(history[0].text, /문경시에서/);
});
