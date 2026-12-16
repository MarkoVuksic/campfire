import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import {
  connectAuthEmulator, deleteUser, getAuth, GoogleAuthProvider, onAuthStateChanged,
  reauthenticateWithPopup, signInWithPopup, signOut,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import {
  collection, connectFirestoreEmulator, deleteDoc, disableNetwork, doc, enableNetwork, getDoc,
  getDocs, getFirestore, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc, where, writeBatch,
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
const SHARED_CHAT = { id: '', name: 'Zajednička vatra' };
// Readable both as a name on a dark bubble and as a background for dark initials
const PERSON_COLORS = ['#F2A541', '#7FD1AE', '#8EC5FF', '#F59AB5', '#C9B0FF', '#E8D26A', '#FF9E80'];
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

const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isInstalled = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

const $ = (id) => document.getElementById(id);
const show = (id, visible) => { $(id).hidden = !visible; };

let user = null;             // signed-in participant, otherwise null
let pendingCode = null;      // access code typed before the Google popup
let deleting = false;
let accessCode = null;       // experiment code, included in invitations
let nickname = null;         // name shown with the user's messages
let groups = [];             // the user's groups: { id, name, code }
let chat = null;             // open conversation (a group or SHARED_CHAT), null = the list
let fire = null;             // today's fire: { id, start, end, topic }
let stopMessages = null;     // unsubscribe function while the fire burns
let unread = 0;              // messages that arrived while the user was reading older ones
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
    const snapshot = await getDoc(ref);
    if (!snapshot.exists()) {
      if (code === null) {
        await signOut(auth);
        return;
      }
      await setDoc(ref, { accessCode: code, consentAt: serverTimestamp(), createdAt: serverTimestamp() });
    }
    // The code can change during the experiment, so invitations use the current one.
    accessCode = (await getDoc(doc(db, 'config', 'access'))).data()?.code ?? '';
    nickname = snapshot.data()?.nickname ?? firstName(account);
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

function firstName(account) {
  return (account.displayName ?? '').trim().split(/\s+/)[0].slice(0, 30) || 'Sudionik';
}

async function enter(account) {
  user = account;
  $('join-form').reset();
  $('join-error').textContent = '';
  $('join').disabled = false;
  show('welcome', false);
  await loadGroups();
  await checkFire();
  if (!user) return;
  restoreChat();
  logEvent('app_open');
  if (openedFromPush) {
    openedFromPush = false;
    logEvent('push_open');
  }
  updatePush();
  openInvitation();
}

function leave() {
  user = null;
  accessCode = null;
  nickname = null;
  groups = [];
  chat = null;
  fire = null;
  viewedFireId = null;
  render();
  $('send-form').reset();
  updateCounter();
  for (const dialog of document.querySelectorAll('dialog')) dialog.close();
  if (history.state) history.replaceState(null, '');
  $('join').disabled = false;
  showScreen();
}

function showScreen() {
  show('welcome', !user);
  show('home', user && !chat);
  show('chat', chat);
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
  show('chat-live', burning);
  show('chat-burning', burning);
  show('chat-out', !burning);
  show('chat-ended', !burning);
  if (!burning || !chat) closeMessages();
  if (!burning) return;
  const remaining = formatRemaining(fire.end.toMillis() - Date.now());
  for (const element of document.querySelectorAll('[data-topic]')) element.textContent = fire.topic;
  for (const element of document.querySelectorAll('[data-countdown]')) element.textContent = remaining;
  if (chat && !stopMessages) listen();
  if (viewedFireId !== fire.id) {
    viewedFireId = fire.id;
    logEvent('fire_view');
  }
}

function messagesCollection() {
  return chat.id
    ? collection(db, 'fires', fire.id, 'groups', chat.id, 'messages')
    : collection(db, 'fires', fire.id, 'messages');
}

function closeMessages() {
  stopMessages?.();
  stopMessages = null;
  unread = 0;
  $('messages').replaceChildren();
  show('to-bottom', false);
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

  const messages = query(messagesCollection(), orderBy('createdAt'));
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
  const first = !list.hasChildNodes();
  const atBottom = isAtBottom();
  let ownAdded = false;
  // Apply only the differences, so screen readers announce just the new messages.
  for (const { type, doc: message, oldIndex, newIndex } of snapshot.docChanges()) {
    if (type === 'modified' && oldIndex === newIndex) {
      showDelivery(list.children[newIndex], message);
      continue;
    }
    if (oldIndex !== -1) list.children[oldIndex].remove();
    if (newIndex !== -1) {
      const item = messageItem(message);
      item.classList.toggle('new', type === 'added' && !first);
      list.insertBefore(item, list.children[newIndex] ?? null);
    }
    if (type !== 'added') continue;
    if (message.data().uid === user.uid) ownAdded = true;
    else if (!first && !atBottom) unread += 1;
  }
  // Show the name only on the first of several messages in a row from the same person.
  for (const item of list.children) {
    const follows = item.dataset.author === item.previousElementSibling?.dataset.author;
    item.classList.toggle('follow', follows);
    item.firstElementChild.classList.toggle('visually-hidden', follows || item.classList.contains('own'));
  }
  if (atBottom || ownAdded) scrollToBottom(!first);
  updateToBottom();
}

function isAtBottom() {
  const list = $('messages');
  return list.scrollHeight - list.scrollTop - list.clientHeight < 80;
}

function scrollToBottom(smooth) {
  const list = $('messages');
  const animate = smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  list.scrollTo({ top: list.scrollHeight, behavior: animate ? 'smooth' : 'instant' });
}

function updateToBottom() {
  if (isAtBottom()) unread = 0;
  show('to-bottom', !isAtBottom());
  $('unread').textContent = unread || '';
}
$('messages').addEventListener('scroll', updateToBottom, { passive: true });
$('to-bottom').addEventListener('click', () => scrollToBottom(true));

const clock = new Intl.DateTimeFormat('hr-HR', { hour: '2-digit', minute: '2-digit' });

function messageItem(message) {
  const { uid, displayName, text } = message.data();
  const own = uid === user.uid;
  const item = document.createElement('li');
  item.classList.toggle('own', own);
  item.dataset.author = `${uid} ${displayName}`;
  item.style.setProperty('--avatar', personColor(uid));
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = own ? 'Ti' : displayName;
  const body = document.createElement('p');
  body.textContent = text;
  const meta = document.createElement('span');
  meta.className = 'meta';
  meta.append(document.createElement('time'));
  if (own) meta.append(icon('clock'));
  item.append(name, body, meta);
  showDelivery(item, message);
  return item;
}

// Own messages show a clock while they are being sent and a tick once the server has them.
function showDelivery(item, message) {
  // A message that is still being sent has no server time yet, so it is estimated.
  const { createdAt } = message.data({ serverTimestamps: 'estimate' });
  item.querySelector('time').textContent = clock.format(createdAt.toDate());
  const state = item.querySelector('.meta svg');
  if (!state) return;
  const pending = message.metadata.hasPendingWrites;
  state.firstElementChild.setAttribute('href', pending ? '#i-clock' : '#i-check');
  state.setAttribute('aria-label', pending ? 'Šalje se' : 'Poslano');
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('role', 'img');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

function personColor(id) {
  const sum = [...id].reduce((total, character) => total + character.codePointAt(0), 0);
  return PERSON_COLORS[sum % PERSON_COLORS.length];
}

function fillAvatar(element, { id, name }) {
  if (id === SHARED_CHAT.id) {
    const image = new Image();
    image.src = '/icons/icon.svg';
    image.alt = '';
    element.replaceChildren(image);
    return;
  }
  element.style.setProperty('--avatar', personColor(id));
  element.textContent = [...name][0].toLocaleUpperCase('hr');
}

function updateCounter() {
  $('counter').textContent = `${$('text').value.length}/${MAX_LENGTH}`;
  $('send-form').classList.toggle('ready', $('text').value.trim() !== '');
  $('text').style.height = 'auto'; // grow with the text, up to the limit in CSS
  $('text').style.height = `${$('text').scrollHeight}px`;
}
$('text').addEventListener('input', updateCounter);

$('send-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = $('text').value.trim();
  $('send-error').textContent = '';
  if (!text || !isBurning()) return;

  // The message and its event are written together, so the metrics always match.
  const batch = writeBatch(db);
  batch.set(doc(messagesCollection()), {
    uid: user.uid,
    displayName: nickname,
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

// ---------- Groups ----------

// "Ekipa s Faksa" -> "ekipa-s-faksa". The result is the document ID, so names are unique.
function groupId(name) {
  return name.toLowerCase().replaceAll('đ', 'd').normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

const membershipRef = (id) => doc(db, 'users', user.uid, 'memberships', id);

async function loadGroups() {
  const { uid } = user;
  try {
    const memberships = await getDocs(collection(db, 'users', uid, 'memberships'));
    const documents = await Promise.all(memberships.docs.map(({ id }) => getDoc(doc(db, 'groups', id))));
    if (user?.uid !== uid) return;
    groups = documents.filter((item) => item.exists()).map((item) => ({ id: item.id, ...item.data() }));
  } catch (error) {
    console.error(error);
  }
  renderChats();
}

function renderChats() {
  groups.sort((a, b) => a.name.localeCompare(b.name, 'hr'));
  $('chats').replaceChildren(...[SHARED_CHAT, ...groups].map((target) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.className = 'row';
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.ariaHidden = 'true';
    fillAvatar(avatar, target);
    const text = document.createElement('span');
    text.className = 'row-text';
    const kind = document.createElement('small');
    kind.textContent = target.id ? 'Grupa' : 'Svi sudionici';
    text.append(target.name, kind);
    button.append(avatar, text);
    button.addEventListener('click', () => openChat(target));
    item.append(button);
    return item;
  }));
}

// An open conversation is a step in the browser history, so the back button and the back
// gesture return to the list instead of closing the app.
function openChat(target) {
  history.pushState({ chat: target.id }, '');
  showChat(target);
}

function restoreChat() {
  const id = history.state?.chat;
  showChat([SHARED_CHAT, ...groups].find((item) => item.id === id) ?? null);
}

function showChat(target) {
  closeMessages();
  chat = target;
  $('group-dialog').close();
  $('send-form').reset();
  $('send-error').textContent = '';
  $('invite-status').textContent = '';
  showScreen();
  updateCounter();
  if (chat) {
    $('chat-name').textContent = chat.name;
    $('group-name').textContent = chat.name;
    $('group-code').textContent = chat.code ?? '';
    fillAvatar($('chat-avatar'), chat);
    fillAvatar($('group-avatar'), chat);
    show('group-open', chat.id);
  }
  render();
}

window.addEventListener('popstate', () => { if (user) restoreChat(); });
$('chat-back').addEventListener('click', () => history.back());

// Runs a group form: one request at a time, and Croatian errors instead of Firebase ones.
function onGroupForm(formId, dialogId, deniedMessage, action) {
  const form = $(formId);
  const button = form.querySelector('button');
  const error = $(`${formId}-error`);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    button.disabled = true;
    try {
      const joined = await action();
      if (!groups.some(({ id }) => id === joined.id)) groups.push(joined);
      renderChats();
      form.reset();
      $(dialogId).close();
      openChat(groups.find(({ id }) => id === joined.id));
      // Inviting people is the next step after creating a group.
      if (formId === 'group-create') $('group-dialog').showModal();
    } catch (failure) {
      if (failure.code !== 'permission-denied') console.error(failure);
      error.textContent = failure.code === 'permission-denied'
        ? deniedMessage
        : failure.userMessage ?? 'Nije uspjelo. Provjeri internet i pokušaj ponovno.';
    } finally {
      button.disabled = false;
    }
  });
}

onGroupForm('group-join', 'join-dialog', 'Naziv ili šifra grupe nisu točni.', async () => {
  const id = groupId($('join-name').value);
  const code = $('join-code').value.trim();
  if (!id) throw Object.assign(new Error('Empty group ID'), { userMessage: 'Upiši naziv grupe.' });
  const known = groups.find((item) => item.id === id);
  if (!known) await setDoc(membershipRef(id), { code, joinedAt: serverTimestamp() });
  return known ?? { id, ...(await getDoc(doc(db, 'groups', id))).data() };
});

onGroupForm('group-create', 'create-dialog', 'Grupa s tim nazivom već postoji. Odaberi drugi naziv.', async () => {
  const name = $('create-name').value.trim();
  const code = $('create-code').value.trim();
  const id = groupId(name);
  if (!id || name.length < 2) {
    throw Object.assign(new Error('Invalid name'), { userMessage: 'Naziv mora imati barem dva znaka i sadržavati slova ili brojke.' });
  }
  if (code.length < 6) {
    throw Object.assign(new Error('Short code'), { userMessage: 'Šifra mora imati najmanje 6 znakova.' });
  }
  const batch = writeBatch(db);
  batch.set(doc(db, 'groups', id), { name, code, createdAt: serverTimestamp() });
  batch.set(membershipRef(id), { code, joinedAt: serverTimestamp() });
  await batch.commit();
  return { id, name, code };
});

$('leave-open').addEventListener('click', () => {
  $('leave-name').textContent = chat.name;
  $('leave-error').textContent = '';
  $('leave-dialog').showModal();
});
$('leave-confirm').addEventListener('click', async () => {
  const { id } = chat;
  $('leave-error').textContent = '';
  $('leave-confirm').disabled = true;
  try {
    await deleteDoc(membershipRef(id));
    groups = groups.filter((item) => item.id !== id);
    renderChats();
    $('leave-dialog').close();
    history.back();
  } catch (error) {
    console.error(error);
    $('leave-error').textContent = 'Izlazak nije uspio. Provjeri internet i pokušaj ponovno.';
  } finally {
    $('leave-confirm').disabled = false;
  }
});

// ---------- Invitations ----------

// Codes travel after "#", which browsers never send to a server. They are also written out
// in the text, because an app installed on an iPhone does not open links from messages.
$('invite-share').addEventListener('click', async () => {
  const link = `${location.origin}/#${new URLSearchParams({ kod: accessCode, grupa: chat.name, sifra: chat.code })}`;
  const text = [
    `Pridruži se grupi „${chat.name}“ na Campfireu!`,
    link,
    '',
    `Pristupni kod: ${accessCode}`,
    `Naziv grupe: ${chat.name}`,
    `Šifra grupe: ${chat.code}`,
  ].join('\n');
  try {
    if (navigator.share) {
      await navigator.share({ text });
    } else {
      await navigator.clipboard.writeText(text);
      $('invite-status').textContent = 'Pozivnica je kopirana. Zalijepi je u poruku.';
    }
  } catch (error) {
    if (error.name === 'AbortError') return; // the user closed the share sheet
    console.error(error);
    $('invite-status').textContent = 'Dijeljenje nije uspjelo. Pošalji naziv i šifru grupe ručno.';
  }
});

let invitation = null;

function readInvitation() {
  const values = new URLSearchParams(location.hash.slice(1));
  if (!values.has('grupa')) return;
  invitation = { name: values.get('grupa'), code: values.get('sifra') ?? '' };
  history.replaceState(history.state, '', location.pathname); // do not leave the codes in the address bar
  if (!user) $('access-code').value = values.get('kod') ?? '';
  openInvitation();
}

// Joining is never automatic: the form is filled in and the user confirms it.
function openInvitation() {
  if (!user || !invitation) return;
  $('join-name').value = invitation.name;
  $('join-code').value = invitation.code;
  invitation = null;
  if (!$('join-dialog').open) $('join-dialog').showModal();
}

window.addEventListener('hashchange', readInvitation);

// ---------- Push notifications ----------

const canPush = 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
let openedFromPush = new URLSearchParams(location.search).get('src') === 'push';
if (openedFromPush) history.replaceState(history.state, '', location.pathname + location.hash); // a reload must not count again

// The service worker sends this when a notification is clicked while the app is already open.
navigator.serviceWorker?.addEventListener('message', async (event) => {
  if (event.data?.src !== 'push') return;
  await checkFire();
  logEvent('push_open');
});

async function updatePush() {
  if (!canPush) {
    setPush(isIos && !isInstalled
      ? 'Na iPhoneu obavijesti rade samo u aplikaciji otvorenoj s početnog zaslona: Dijeli → Dodaj na početni zaslon.'
      : 'Ovaj preglednik ne podržava obavijesti.');
  } else if (Notification.permission === 'granted') {
    try {
      await registerPush();
      setPush('Obavijesti su uključene.', { on: true });
    } catch (error) {
      console.error(error);
      setPush('Obavijesti nisu uključene. Pokušaj ponovno.', { canEnable: true });
    }
  } else if (Notification.permission === 'denied') {
    setPush('Obavijesti su blokirane. Dopusti ih u postavkama mobitela da znaš kad se vatra upali.');
  } else {
    setPush('Uključi obavijesti da znaš kad se vatra upali.', { canEnable: true });
  }
}

// The state is always in the menu. The card on the main screen disappears once push works.
function setPush(text, { on = false, canEnable = false } = {}) {
  $('push-state').textContent = text;
  $('push-text').textContent = text;
  show('push-test-body', on);
  show('push-enable', canEnable);
  show('push', !on);
}

async function registerPush() {
  await navigator.serviceWorker.register('/firebase-messaging-sw.js');
  const serviceWorkerRegistration = await navigator.serviceWorker.ready;
  const token = await getToken(getMessaging(app), { vapidKey: CONFIG.vapidKey, serviceWorkerRegistration });
  if (!user) return;
  await setDoc(doc(db, 'pushTokens', token), { uid: user.uid, updatedAt: serverTimestamp() });
}

// Shown by the phone itself, without Firebase: it tells whether the phone allows notifications.
$('push-test').addEventListener('click', async () => {
  const registration = await navigator.serviceWorker.ready;
  await registration.showNotification('Probna obavijest', {
    body: 'Ovako će izgledati obavijest kad se vatra upali.',
    icon: '/icons/icon-192.png',
    tag: 'proba',
  });
});

$('push-enable').addEventListener('click', async () => {
  await Notification.requestPermission();
  await updatePush();
});

// ---------- Menu ----------

for (const button of document.querySelectorAll('[data-open]')) {
  button.addEventListener('click', () => $(button.dataset.open).showModal());
}
for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => button.closest('dialog').close());
}

function showProfile() {
  $('profile-name').textContent = nickname;
  fillAvatar($('profile-avatar'), { id: user.uid, name: nickname });
}

$('menu-open').addEventListener('click', () => {
  showProfile();
  $('nickname').value = nickname;
  $('nickname-status').textContent = '';
  $('menu').showModal();
});
$('nickname-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.target.querySelector('button');
  const value = $('nickname').value.trim();
  if (!value) {
    $('nickname-status').textContent = 'Upiši nadimak.';
    return;
  }
  button.disabled = true;
  try {
    await updateDoc(doc(db, 'users', user.uid), { nickname: value });
    nickname = value;
    $('nickname').value = value;
    showProfile();
    $('nickname-status').textContent = 'Nadimak je spremljen.';
  } catch (error) {
    console.error(error);
    $('nickname-status').textContent = 'Nadimak nije spremljen. Provjeri internet i pokušaj ponovno.';
  } finally {
    button.disabled = false;
  }
});
// Also forget the devices, so that the next person on this phone can register it again.
$('sign-out').addEventListener('click', async () => {
  try {
    await deletePushToken(auth.currentUser.uid);
  } catch (error) {
    console.error(error);
  }
  await signOut(auth);
});

async function deletePushToken(uid) {
  if (canPush && Notification.permission === 'granted') {
    const serviceWorkerRegistration = await navigator.serviceWorker.ready;
    const token = await getToken(getMessaging(app), { vapidKey: CONFIG.vapidKey, serviceWorkerRegistration });
    const ref = doc(db, 'pushTokens', token);
    const own = query(collection(db, 'pushTokens'), where('uid', '==', uid));
    if ((await getDocs(own)).docs.some(({ id }) => id === token)) await deleteDoc(ref);
    await deleteToken(getMessaging(app));
  }
}
$('delete-open').addEventListener('click', () => {
  $('delete-error').textContent = '';
  $('delete-dialog').showModal();
});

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
    await deleteAll(query(collection(db, 'events'), where('uid', '==', account.uid)));
    await deleteAll(collection(db, 'users', account.uid, 'memberships'));
    await deleteAll(query(collection(db, 'pushTokens'), where('uid', '==', account.uid)));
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

async function deleteAll(source) {
  for (;;) {
    const snapshot = await getDocs(query(source, limit(BATCH_LIMIT)));
    if (snapshot.empty) return;
    const batch = writeBatch(db);
    snapshot.forEach((item) => batch.delete(item.ref));
    await batch.commit();
  }
}

// ---------- Static content ----------

for (const target of document.querySelectorAll('[data-info]')) {
  target.append($('info-template').content.cloneNode(true));
}
show('ios-hint', isIos && !isInstalled);
readInvitation();
