import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, query,
  serverTimestamp, setDoc, Timestamp, updateDoc, where,
} from 'firebase/firestore';

const HOUR = 3600 * 1000;
const at = (offset) => Timestamp.fromMillis(Date.now() + offset);
const CODE = 'VATRA2026';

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
    for (const uid of ['ana', 'marko']) await setDoc(doc(db, 'users', uid), { accessCode: CODE });
    for (const [id, fire] of Object.entries(fires)) {
      await setDoc(doc(db, 'fires', id), fire);
      await setDoc(doc(db, 'fires', id, 'messages', 'm1'), { uid: 'ana', text: 'bok' });
    }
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

test('users: owner can read and delete, never update; others cannot', async () => {
  await assertFails(getDoc(doc(marko, 'users', 'ana')));
  await assertFails(deleteDoc(doc(marko, 'users', 'ana')));
  await assertSucceeds(getDoc(doc(ana, 'users', 'ana')));
  await assertFails(updateDoc(doc(ana, 'users', 'ana'), { accessCode: CODE, x: 1 }));
  await assertSucceeds(deleteDoc(doc(ana, 'users', 'ana')));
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

test('everything else is denied', async () => {
  await assertFails(getDoc(doc(ana, 'ostalo', 'x')));
  await assertFails(setDoc(doc(ana, 'ostalo', 'x'), { a: 1 }));
});
