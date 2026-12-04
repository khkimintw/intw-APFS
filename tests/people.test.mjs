import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profileFieldsPayload, avatarOriginalError, avatarSizeError, avatarStoragePath, canEditPerson, canEditRoles, canSeeField, applyPrivacy, normalizeExpertise, initials, maskPhone, canSeeAdminSite, matchesPerson } from '../modules/people.js';

const host = { id: 'h', role: 'host' }, admin = { id: 'a', role: 'admin' }, user = { id: 'u', role: 'user', user_kind: 'consultant' }, mgr = { id: 'm', role: 'user', can_manage_people: true }, other = { id: 'o', role: 'user' };

test('profile payload trims, nulls blanks and rejects role fields', () => {
  assert.deepEqual(profileFieldsPayload({ display_name: ' 김 ', title: '', expertise: 'AI, AI,  투자 ' }).payload, { display_name: '김', title: null, expertise: ['AI', '투자'] });
  assert.ok(profileFieldsPayload({ role: 'admin' }).error);
  assert.ok(profileFieldsPayload({ display_name: '' }).error);
  assert.ok(profileFieldsPayload({ phone: 'abc' }).error);
  assert.ok(profileFieldsPayload({ bio: 'x'.repeat(601) }).error);
  assert.ok(profileFieldsPayload({ expertise: Array.from({ length: 9 }, (_, i) => 't' + i) }).error);
  assert.ok(profileFieldsPayload({}).error);
});
test('avatar path must live under a profile folder', () => {
  const id = '11111111-2222-3333-4444-555555555555';
  assert.equal(profileFieldsPayload({ avatar_path: avatarStoragePath(id, 'image/png', 1) }).payload.avatar_path, id + '/avatar-1.png');
  assert.ok(profileFieldsPayload({ avatar_path: '../x.png' }).error);
  assert.equal(profileFieldsPayload({ avatar_path: null }).payload.avatar_path, null);
});
test('avatar files: type and 1MB limit', () => {
  assert.match(avatarOriginalError({ type: 'image/gif', size: 10 }), /JPG/);
  assert.match(avatarOriginalError({ type: 'image/png', size: 1024 * 1024 + 1 }), /1MB/);
  assert.equal(avatarOriginalError({ type: 'image/webp', size: 1024 * 1024 }), '');
  assert.match(avatarSizeError(2 * 1024 * 1024), /1MB/);
  assert.match(avatarSizeError(0), /읽지/);
});
test('who can edit whom', () => {
  assert.equal(canEditPerson(user, user), true);
  assert.equal(canEditPerson(user, other), false);
  assert.equal(canEditPerson(mgr, other), true);
  assert.equal(canEditPerson(admin, host), false);
  assert.equal(canEditPerson(host, admin), true);
  assert.equal(canEditRoles(mgr, other), false);
  assert.equal(canEditRoles(admin, admin), false);
  assert.equal(canEditRoles(admin, other), true);
  assert.equal(canSeeAdminSite(mgr), true);
  assert.equal(canSeeAdminSite(user), false);
});
test('privacy masking by level', () => {
  const s = { phone: 'managers', email: 'admins', region: 'members' };
  assert.equal(canSeeField(user, 'o', 'phone', s), false);
  assert.equal(canSeeField(mgr, 'o', 'phone', s), true);
  assert.equal(canSeeField(mgr, 'o', 'email', s), false);
  assert.equal(canSeeField(admin, 'o', 'email', s), true);
  assert.equal(canSeeField(user, 'u', 'email', s), true);
  const masked = applyPrivacy(user, { id: 'o', phone: '010-1234-5678', region: '서울', expertise: ['AI'] }, s);
  assert.equal(masked.phone, null); assert.equal(masked.region, '서울'); assert.deepEqual(masked.masked, ['phone']);
});
test('small helpers', () => {
  assert.deepEqual(normalizeExpertise('a,b\nc, a'), ['a', 'b', 'c']);
  assert.equal(initials('김경훈'), '김'); assert.equal(initials('Kyeonghun Kim'), 'KK'); assert.equal(initials(''), '?');
  assert.equal(maskPhone('010-1234-5678'), '•••-••••-5678');
  assert.equal(matchesPerson({ display_name: '김', expertise: ['투자'] }, '투자'), true);
});
