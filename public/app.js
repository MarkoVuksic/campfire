import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import {
  connectAuthEmulator, deleteUser, getAuth, GoogleAuthProvider, onAuthStateChanged,
  reauthenticateWithPopup, signInWithPopup, signOut,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import {
  collection, connectFirestoreEmulator, deleteDoc, disableNetwork, doc, enableNetwork, getDoc,
  getDocs, getFirestore, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, where, writeBatch,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import { deleteToken, getMessaging, getToken } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging.js';

// >>> ENTER YOUR FIREBASE CONFIGURATION HERE (see README.md, steps 1 and 4) <<<
const CONFIG = {
  firebase: {
    apiKey: 'AIzaSyADvb6VjkYMAFCm15544PdtHaI4MZ8XLZ4',
    authDomain: 'campfire-e5f96.firebaseapp.com',
    projectId: 'campfire-e5f96',
    storageBucket: 'campfire-e5f96.firebasestorage.app',
    messagingSenderId: '796140756059',
    appId: '1:796140756059:web:8f7a6f5925f4739f22f37e',
  },
  vapidKey: 'BAaM652-dFuHBz5C6THsjZMehwqQg9dbhW9vxDkJ_5-dAm43jHXXZe1bXcepYiSPvLmjAMHexDgFhiGBU-vaK5U',
};

const FIRE_CHECK_MS = 30_000;
const MAX_LENGTH = 500;
const BATCH_LIMIT = 500;
const REAUTH_AFTER_MS = 4 * 60_000; // Firebase requires a sign-in newer than 5 minutes to delete an account

// On localhost the app talks to the local emulators, never to the real project.
const isLocal = location.hostname === 'localhost';
const firebaseConfig = isLocal ? { ...CONFIG.firebase, projectId: 'demo-campfire' } : CONFIG.firebase;
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
if (isLocal) {
  connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, 'localhost', 8080);
}
auth.languageCode = 'hr';
const google = new GoogleAuthProvider();

const $ = (id) => document.getElementById(id);
const show = (id, visible) => { $(id).hidden = !visible; };

let user = null;             // signed-in participant, otherwise null
let pendingCode = null;      // access code typed before the Google popup
let deleting = false;
let fire = null;             // today's fire: { id, start, end, topic }
let stopMessages = null;     // unsubscribe function while the fire burns
let viewedFireId = null;     // fire_view is recorded once per fire

// ---------- Events ----------

function eventData(type) {
  return { uid: user.uid, fireId: isBurning() ? fire.id : null, type, at: serverTimestamp() };
}

function logEvent(type) {
  if (!user || deleting) return;
  setDoc(doc(collection(db, 'events')), eventData(type)).catch(console.error);
}

// ---------- Sign-in ----------

$('join-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('join-error').textContent = '';
  $('join').disabled = true;
  pendingCode = $('access-code').value.trim();
  try {
    await signInWithPopup(auth, google);
  } catch (error) {
    pendingCode = null;
    $('join').disabled = false;
    if (['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(error.code)) return;
    console.error(error);
    $('join-error').textContent = error.code === 'auth/popup-blocked'
      ? 'Preglednik je blokirao prozor za prijavu. Dopusti skočne prozore i pokušaj ponovno.'
      : 'Prijava nije uspjela. Pokušaj ponovno.';
  }
});

onAuthStateChanged(auth, async (account) => {
  if (!account) {
    leave();
    return;
  }
  const code = pendingCode;
  pendingCode = null;
  try {
    const ref = doc(db, 'users', account.uid);
    if (!(await getDoc(ref)).exists()) {
      if (code === null) {
        await signOut(auth);
        return;
      }
      await setDoc(ref, { accessCode: code, consentAt: serverTimestamp(), createdAt: serverTimestamp() });
    }
    await enter(account);
  } catch (error) {
    if (error.code === 'permission-denied') {
      $('join-error').textContent = 'Pristupni kod nije točan.';
      await signOut(auth);
    } else {
      console.error(error);
      $('join-error').textContent = 'Povezivanje nije uspjelo. Provjeri internet i ponovno otvori aplikaciju.';
      leave();
    }
  }
});

async function enter(account) {
  user = account;
  $('join-form').reset();
  $('join-error').textContent = '';
  $('join').disabled = false;
  show('welcome', false);
  await checkFire();
  if (!user) return;
  show('fire', true);
  logEvent('app_open');
  if (openedFromPush) {
    openedFromPush = false;
    logEvent('push_open');
  }
  updatePush();
}

function leave() {
  user = null;
  fire = null;
  viewedFireId = null;
  render();
  $('send-form').reset();
  updateCounter();
  $('menu').close();
  $('delete-dialog').close();
  $('join').disabled = false;
  show('fire', false);
  show('welcome', true);
}

// ---------- Fire ----------

function isBurning() {
  const now = Date.now();
  return fire !== null && fire.start.toMillis() <= now && now < fire.end.toMillis();
}

async function checkFire() {
  if (!user) return;
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zagreb' }).format();
  try {
    const snapshot = await getDoc(doc(db, 'fires', today));
    if (!user) return;
    fire = snapshot.exists() ? { id: today, ...snapshot.data() } : null;
  } catch (error) {
    console.error(error); // keep the last known state, the next check retries
  }
  render();
}

function render() {
  const burning = isBurning();
  show('burning', burning);
  show('out', !burning);
  if (!burning) {
    stopMessages?.();
    stopMessages = null;
    $('messages').replaceChildren();
    return;
  }
  $('topic').textContent = fire.topic;
  $('countdown').textContent = formatRemaining(fire.end.toMillis() - Date.now());
  if (!stopMessages) listen();
  if (viewedFireId !== fire.id) {
    viewedFireId = fire.id;
    logEvent('fire_view');
  }
}

function formatRemaining(ms) {
  const total = Math.ceil(ms / 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${Math.floor(total / 3600)}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`;
}

async function listen() {
  let stopped = false;
  let unsubscribe = () => {};
  stopMessages = () => {
    stopped = true;
    unsubscribe();
  };
  // Rules on an already open connection can be evaluated with the time it was opened, so
  // somebody who opened the app before the start would be refused. Reconnect first.
  await disableNetwork(db);
  await enableNetwork(db);
  if (stopped) return;

  const messages = query(collection(db, 'fires', fire.id, 'messages'), orderBy('createdAt'));
  unsubscribe = onSnapshot(messages, showChanges, (error) => {
    // The server decides: if it refuses, show the fire as out until the next check.
    console.error(error);
    if (stopped) return;
    fire = null;
    render();
  });
}

function showChanges(snapshot) {
  const list = $('messages');
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  let ownAdded = false;
  // Apply only the differences, so screen readers announce just the new messages.
  for (const { type, doc: message, oldIndex, newIndex } of snapshot.docChanges()) {
    if (type === 'modified' && oldIndex === newIndex) continue;
    if (oldIndex !== -1) list.children[oldIndex].remove();
    if (newIndex !== -1) list.insertBefore(messageItem(message.data()), list.children[newIndex] ?? null);
    if (type === 'added' && message.data().uid === user.uid) ownAdded = true;
  }
  if (atBottom || ownAdded) list.scrollTop = list.scrollHeight;
}

function messageItem({ uid, displayName, text }) {
  const own = uid === user.uid;
  const item = document.createElement('li');
  const name = document.createElement('span');
  name.className = own ? 'name visually-hidden' : 'name';
  name.textContent = own ? 'Ti' : displayName;
  const body = document.createElement('p');
  body.textContent = text;
  item.classList.toggle('own', own);
  item.append(name, body);
  return item;
}

function updateCounter() {
  $('counter').textContent = `${$('text').value.length}/${MAX_LENGTH}`;
}
$('text').addEventListener('input', updateCounter);

$('send-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = $('text').value.trim();
  $('send-error').textContent = '';
  if (!text || !isBurning()) return;

  // The message and its event are written together, so the metrics always match.
  const batch = writeBatch(db);
  batch.set(doc(collection(db, 'fires', fire.id, 'messages')), {
    uid: user.uid,
    displayName: (user.displayName ?? '').trim().split(/\s+/)[0].slice(0, 50) || 'Sudionik',
    text,
    createdAt: serverTimestamp(),
    expireAt: fire.end,
  });
  batch.set(doc(collection(db, 'events')), eventData('message_sent'));

  $('text').value = '';
  updateCounter();
  try {
    await batch.commit();
  } catch (error) {
    console.error(error);
    if (!isBurning()) return;
    if (!$('text').value) $('text').value = text;
    updateCounter();
    $('send-error').textContent = 'Poruka nije poslana. Pokušaj ponovno.';
  }
});

setInterval(() => { if (user) render(); }, 1000);
setInterval(checkFire, FIRE_CHECK_MS);

// An installed app often stays in memory, so returning to it also counts as opening it.
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !user) return;
  render();
  await checkFire();
  logEvent('app_open');
});

// ---------- Push notifications ----------

const canPush = 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
let openedFromPush = new URLSearchParams(location.search).get('src') === 'push';
if (openedFromPush) history.replaceState(null, '', location.pathname); // a reload must not count again

// The service worker sends this when a notification is clicked while the app is already open.
navigator.serviceWorker?.addEventListener('message', async (event) => {
  if (event.data?.src !== 'push') return;
  await checkFire();
  logEvent('push_open');
});

async function updatePush() {
  show('push', false);
  if (!canPush) return;
  if (Notification.permission === 'granted') {
    try {
      await registerPush();
    } catch (error) {
      console.error(error);
      showPush('Obavijesti nisu uključene. Pokušaj ponovno.', true);
    }
  } else if (Notification.permission === 'denied') {
    showPush('Obavijesti su blokirane. Dopusti ih u postavkama mobitela da znaš kad se vatra upali.', false);
  } else {
    showPush('Uključi obavijesti da znaš kad se vatra upali.', true);
  }
}

function showPush(text, withButton) {
  $('push-text').textContent = text;
  show('push-enable', withButton);
  show('push', true);
}

async function registerPush() {
  // The configuration is passed in the URL so that it lives only in this file.
  const config = encodeURIComponent(JSON.stringify(firebaseConfig));
  await navigator.serviceWorker.register(`/firebase-messaging-sw.js?config=${config}`);
  const serviceWorkerRegistration = await navigator.serviceWorker.ready;
  await getToken(getMessaging(app), { vapidKey: CONFIG.vapidKey, serviceWorkerRegistration });
}

$('push-enable').addEventListener('click', async () => {
  await Notification.requestPermission();
  await updatePush();
});

// ---------- Menu ----------

$('menu-open').addEventListener('click', () => $('menu').showModal());
$('menu-close').addEventListener('click', () => $('menu').close());
$('sign-out').addEventListener('click', () => signOut(auth));
$('delete-open').addEventListener('click', () => {
  $('delete-error').textContent = '';
  $('delete-dialog').showModal();
});
$('delete-cancel').addEventListener('click', () => $('delete-dialog').close());

$('delete-confirm').addEventListener('click', async () => {
  const account = auth.currentUser;
  $('delete-error').textContent = '';
  $('delete-confirm').disabled = true;
  deleting = true;
  try {
    // Re-authenticate first: the popup needs a fresh tap, and nothing is deleted if it fails.
    if (Date.now() - Date.parse(account.metadata.lastSignInTime) > REAUTH_AFTER_MS) {
      await reauthenticateWithPopup(account, google);
    }
    await deleteOwnEvents(account.uid);
    await deleteDoc(doc(db, 'users', account.uid));
    if (canPush && Notification.permission === 'granted') {
      await deleteToken(getMessaging(app)).catch(console.error);
    }
    await deleteUser(account);
  } catch (error) {
    console.error(error);
    $('delete-error').textContent = 'Brisanje nije uspjelo. Pokušaj ponovno.';
  } finally {
    deleting = false;
    $('delete-confirm').disabled = false;
  }
});

async function deleteOwnEvents(uid) {
  const own = query(collection(db, 'events'), where('uid', '==', uid), limit(BATCH_LIMIT));
  for (;;) {
    const snapshot = await getDocs(own);
    if (snapshot.empty) return;
    const batch = writeBatch(db);
    snapshot.forEach((event) => batch.delete(event.ref));
    await batch.commit();
  }
}

// ---------- Static content ----------

for (const target of document.querySelectorAll('[data-info]')) {
  target.append($('info-template').content.cloneNode(true));
}
const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isInstalled = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
show('ios-hint', isIos && !isInstalled);
