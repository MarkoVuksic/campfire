import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, query,
  serverTimestamp, setDoc, Timestamp, updateDoc, where, writeBatch,
} from 'firebase/firestore';

const HOUR = 3600 * 1000;
const at = (offset) => Timestamp.fromMillis(Date.now() + offset);
const CODE = 'TESTNI-KOD';

let env, ana, marko, stranger, anonymous, fires;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-campfire',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
after(() => env.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  fires = {
    past: { start: at(-3 * HOUR), end: at(-HOUR), topic: 'a' },
    active: { start: at(-HOUR), end: at(HOUR), topic: 'b' },
    future: { start: at(HOUR), end: at(3 * HOUR), topic: 'c' },
  };
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'config', 'access'), { code: CODE });
    for (const uid of ['ana', 'marko']) await setDoc(doc(db, 'users', uid), { accessCode: CODE });
    for (const [id, fire] of Object.entries(fires)) {
      await setDoc(doc(db, 'fires', id), fire);
      await setDoc(doc(db, 'fires', id, 'messages', 'm1'), { uid: 'ana', text: 'bok' });
    }
    await setDoc(doc(db, 'groups', 'ekipa'), { name: 'Ekipa', code: 'tajna123' });
    await setDoc(doc(db, 'users', 'ana', 'memberships', 'ekipa'), { code: 'tajna123' });
    await setDoc(doc(db, 'events', 'e-ana'), { uid: 'ana', type: 'app_open' });
  });
  ana = env.authenticatedContext('ana').firestore();
  marko = env.authenticatedContext('marko').firestore();
  stranger = env.authenticatedContext('stranger').firestore();
  anonymous = env.unauthenticatedContext().firestore();
});

const message = (fireId, extra = {}) => ({
  uid: 'ana', displayName: 'Ana', text: 'Bok!',
  createdAt: serverTimestamp(), expireAt: fires[fireId].end, ...extra,
});
const messages = (db, fireId) => collection(db, 'fires', fireId, 'messages');
const user = (extra = {}) => ({
  accessCode: CODE, consentAt: serverTimestamp(), createdAt: serverTimestamp(), ...extra,
});
const event = (extra = {}) => ({
  uid: 'ana', fireId: null, type: 'app_open', at: serverTimestamp(), ...extra,
});

test('users: only the correct access code creates a participant', async () => {
  const ref = doc(stranger, 'users', 'stranger');
  await assertFails(setDoc(ref, user({ accessCode: 'KRIVO' })));
  await assertFails(setDoc(ref, user({ extra: 1 })));
  await assertFails(setDoc(doc(stranger, 'users', 'netko'), user()));
  await assertFails(setDoc(doc(anonymous, 'users', 'stranger'), user()));
  await assertSucceeds(setDoc(ref, user()));
});

test('config: only participants read the access code, nobody changes it', async () => {
  await assertSucceeds(getDoc(doc(ana, 'config', 'access')));
  await assertFails(getDoc(doc(stranger, 'config', 'access')));
  await assertFails(getDoc(doc(anonymous, 'config', 'access')));
  await assertFails(setDoc(doc(ana, 'config', 'access'), { code: 'DRUGI' }));
});

test('users: without a configured code nobody can join', async () => {
  await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), 'config', 'access')));
  await assertFails(setDoc(doc(stranger, 'users', 'stranger'), user()));
});

test('users: owner can read and delete; others cannot', async () => {
  await assertFails(getDoc(doc(marko, 'users', 'ana')));
  await assertFails(deleteDoc(doc(marko, 'users', 'ana')));
  await assertSucceeds(getDoc(doc(ana, 'users', 'ana')));
  await assertSucceeds(deleteDoc(doc(ana, 'users', 'ana')));
});

test('users: only the owner changes the nickname, and nothing else', async () => {
  const ref = doc(ana, 'users', 'ana');
  await assertSucceeds(updateDoc(ref, { nickname: 'Iskra' }));
  await assertSucceeds(updateDoc(ref, { nickname: 'x'.repeat(30) }));
  for (const data of [
    { nickname: '' }, { nickname: 'x'.repeat(31) }, { nickname: 5 },
    { accessCode: 'DRUGI' }, { nickname: 'Iskra', x: 1 },
  ]) await assertFails(updateDoc(ref, data));
  await assertFails(updateDoc(doc(marko, 'users', 'ana'), { nickname: 'Uljez' }));
});

test('fires: participants read, nobody writes', async () => {
  await assertSucceeds(getDoc(doc(ana, 'fires', 'active')));
  await assertFails(getDoc(doc(stranger, 'fires', 'active')));
  await assertFails(getDoc(doc(anonymous, 'fires', 'active')));
  await assertFails(updateDoc(doc(ana, 'fires', 'active'), { end: at(9 * HOUR) }));
  await assertFails(setDoc(doc(ana, 'fires', 'novo'), fires.active));
  await assertFails(deleteDoc(doc(ana, 'fires', 'active')));
});

test('messages: readable only while the fire burns, only by participants', async () => {
  await assertSucceeds(getDocs(messages(marko, 'active')));
  for (const id of ['past', 'future']) {
    await assertFails(getDocs(messages(ana, id)));
    await assertFails(getDoc(doc(ana, 'fires', id, 'messages', 'm1')));
  }
  await assertFails(getDocs(messages(stranger, 'active')));
  await assertFails(getDocs(messages(anonymous, 'active')));
});

test('messages: writable only while the fire burns, only by participants', async () => {
  await assertSucceeds(addDoc(messages(ana, 'active'), message('active')));
  await assertFails(addDoc(messages(ana, 'past'), message('past')));
  await assertFails(addDoc(messages(ana, 'future'), message('future')));
  await assertFails(addDoc(messages(stranger, 'active'), message('active', { uid: 'stranger' })));
});

test('messages: invalid content is rejected', async () => {
  const invalid = [
    { uid: 'marko' }, { text: '' }, { text: 'x'.repeat(501) }, { text: 5 },
    { createdAt: at(0) }, { expireAt: at(9 * HOUR) }, { displayName: '' }, { email: 'a@b.c' },
  ];
  for (const extra of invalid) {
    await assertFails(addDoc(messages(ana, 'active'), message('active', extra)));
  }
  await assertSucceeds(addDoc(messages(ana, 'active'), message('active', { text: 'x'.repeat(500) })));
});

test('messages: nobody updates or deletes, not even the author', async () => {
  const ref = doc(ana, 'fires', 'active', 'messages', 'm1');
  await assertFails(updateDoc(ref, { text: 'novo' }));
  await assertFails(deleteDoc(ref));
});

const membership = (db, uid, groupId) => doc(db, 'users', uid, 'memberships', groupId);
const join = (code, extra = {}) => ({ code, joinedAt: serverTimestamp(), ...extra });
const group = (extra = {}) => ({ name: 'Faks', code: 'sifra123', createdAt: serverTimestamp(), ...extra });

test('groups: joining requires the correct code', async () => {
  const ref = membership(marko, 'marko', 'ekipa');
  await assertFails(setDoc(ref, join('krivo123')));
  await assertFails(setDoc(ref, join('tajna123', { extra: 1 })));
  await assertFails(setDoc(ref, { joinedAt: serverTimestamp() }));
  await assertFails(setDoc(membership(marko, 'marko', 'nepostojeca'), join('tajna123')));
  await assertFails(setDoc(membership(marko, 'ana', 'ekipa'), join('tajna123')));
  await assertFails(setDoc(membership(stranger, 'stranger', 'ekipa'), join('tajna123')));
  await assertSucceeds(setDoc(ref, join('tajna123')));
});

test('groups: a member who leaves loses access and can rejoin with the code', async () => {
  const groupMessages = collection(ana, 'fires', 'active', 'groups', 'ekipa', 'messages');
  await assertFails(deleteDoc(membership(marko, 'ana', 'ekipa')));
  await assertSucceeds(deleteDoc(membership(ana, 'ana', 'ekipa')));
  await assertFails(getDocs(groupMessages));
  await assertFails(getDoc(doc(ana, 'groups', 'ekipa')));
  await assertSucceeds(setDoc(membership(ana, 'ana', 'ekipa'), join('tajna123')));
});

test('groups: only members see a group and its code', async () => {
  await assertSucceeds(getDoc(doc(ana, 'groups', 'ekipa')));
  await assertFails(getDoc(doc(marko, 'groups', 'ekipa')));
  await assertFails(getDocs(collection(ana, 'groups')));
  await assertFails(getDoc(membership(marko, 'ana', 'ekipa')));
  await assertSucceeds(getDocs(collection(ana, 'users', 'ana', 'memberships')));
});

test('groups: a participant creates a group and joins it at once', async () => {
  const create = (db, uid, id, data, code = data.code) => {
    const batch = writeBatch(db);
    batch.set(doc(db, 'groups', id), data);
    batch.set(membership(db, uid, id), join(code));
    return batch.commit();
  };
  await assertFails(create(stranger, 'stranger', 'faks', group()));
  await assertFails(create(marko, 'marko', 'faks', group(), 'drugo123'));
  await assertFails(create(marko, 'marko', 'Faks!', group()));
  for (const extra of [{ name: 'F' }, { name: 'x'.repeat(31) }, { code: '12345' }, { uid: 'marko' }]) {
    await assertFails(create(marko, 'marko', 'faks', group(extra)));
  }
  await assertSucceeds(create(marko, 'marko', 'faks', group()));
  // An existing group cannot be taken over, changed or deleted.
  await assertFails(create(marko, 'marko', 'ekipa', group()));
  await assertFails(updateDoc(doc(ana, 'groups', 'ekipa'), { code: 'nova1234' }));
  await assertFails(deleteDoc(doc(ana, 'groups', 'ekipa')));
});

test('groups: messages are only for members and only while the fire burns', async () => {
  const groupMessages = (db, fireId) => collection(db, 'fires', fireId, 'groups', 'ekipa', 'messages');
  await assertSucceeds(addDoc(groupMessages(ana, 'active'), message('active')));
  await assertSucceeds(getDocs(groupMessages(ana, 'active')));
  await assertFails(addDoc(groupMessages(ana, 'active'), message('active', { uid: 'marko' })));
  await assertFails(addDoc(groupMessages(ana, 'active'), message('active', { text: '' })));
  await assertFails(getDocs(groupMessages(marko, 'active')));
  await assertFails(addDoc(groupMessages(marko, 'active'), message('active', { uid: 'marko' })));
  for (const id of ['past', 'future']) {
    await assertFails(getDocs(groupMessages(ana, id)));
    await assertFails(addDoc(groupMessages(ana, id), message(id)));
  }
});

test('events: participants create valid events of their own', async () => {
  const add = (db, data) => addDoc(collection(db, 'events'), data);
  await assertSucceeds(add(ana, event()));
  await assertSucceeds(add(ana, event({ type: 'push_open', fireId: '2026-01-10' })));
  await assertFails(add(ana, event({ uid: 'marko' })));
  await assertFails(add(ana, event({ type: 'drugo' })));
  await assertFails(add(ana, event({ at: at(0) })));
  await assertFails(add(ana, event({ text: 'sadržaj' })));
  await assertFails(add(stranger, event({ uid: 'stranger' })));
});

test('events: only own events can be read and deleted', async () => {
  const own = (db, uid) => query(collection(db, 'events'), where('uid', '==', uid));
  await assertSucceeds(getDocs(own(ana, 'ana')));
  await assertFails(getDocs(own(marko, 'ana')));
  await assertFails(getDocs(collection(ana, 'events')));
  await assertFails(deleteDoc(doc(marko, 'events', 'e-ana')));
  await assertFails(updateDoc(doc(ana, 'events', 'e-ana'), { type: 'push_open' }));
  await assertSucceeds(deleteDoc(doc(ana, 'events', 'e-ana')));
});

test('pushTokens: participants manage only their own devices', async () => {
  const token = (extra = {}) => ({ uid: 'ana', updatedAt: serverTimestamp(), ...extra });
  const ref = doc(ana, 'pushTokens', 't1');
  await assertFails(setDoc(doc(stranger, 'pushTokens', 't1'), token({ uid: 'stranger' })));
  await assertFails(setDoc(ref, token({ uid: 'marko' })));
  await assertFails(setDoc(ref, token({ x: 1 })));
  await assertSucceeds(setDoc(ref, token()));
  await assertSucceeds(setDoc(ref, token()));
  await assertFails(getDoc(doc(marko, 'pushTokens', 't1')));
  await assertFails(setDoc(doc(marko, 'pushTokens', 't1'), token({ uid: 'marko' })));
  await assertFails(deleteDoc(doc(marko, 'pushTokens', 't1')));
  await assertFails(getDocs(collection(ana, 'pushTokens')));
  await assertSucceeds(getDocs(query(collection(ana, 'pushTokens'), where('uid', '==', 'ana'))));
  await assertSucceeds(deleteDoc(ref));
});

test('everything else is denied', async () => {
  await assertFails(getDoc(doc(ana, 'ostalo', 'x')));
  await assertFails(setDoc(doc(ana, 'ostalo', 'x'), { a: 1 }));
});
