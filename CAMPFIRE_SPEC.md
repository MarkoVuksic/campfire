# Campfire: specifikacija tehničkog prototipa

Ovaj dokument je uputa za izradu aplikacije. Napravi **minimalni** tehnički prototip opisan ispod i ništa više. Ako nešto nije navedeno, ne dodaji to. Kod i komentari mogu biti na engleskom, ali **sav tekst koji korisnik vidi mora biti na hrvatskom**.

## 1. Što je Campfire

Studentski projekt za kolegij Društvene mreže. Problem koji rješavamo: *dugotrajnost i arhiviranje sadržaja stvara strah od izloženosti i sudjelovanja.*

Campfire je zajednički razgovor („vatra“) koji gori samo **2 sata dnevno**:
1. Jednom dnevno, u nasumično vrijeme, vatra se pali i svi korisnici dobiju push obavijest.
2. Dok vatra gori, korisnici razmjenjuju tekstualne poruke.
3. Kad se vatra ugasi, poruke više nisu dostupne nikome i trajno se brišu.

Ciljani korisnici su studenti i mladi (18–30) koji pratimo društvene mreže, ali rijetko pišemo jer se bojimo da će sadržaj ostati zauvijek. Aplikaciju će 3+ dana testirati oko 20 ispitanika.

## 2. Ograničenja (obavezno)

- **Progresivna web aplikacija (PWA)** namijenjena **isključivo mobitelu**. Desktop prikaz nije potreban.
- **Bez vlastitog poslužitelja i bez Cloud Functionsa.** Sve mora raditi na besplatnom Firebase planu (Spark).
- **Bez frameworka.** Koristi običan HTML, CSS i JavaScript (ES moduli) te Firebase JS SDK (modularni, v10+) učitan s CDN-a. Nema build koraka.
- Postojeći sustav za prijavu: **Firebase Authentication, Google prijava**.
- Vlastitu implementaciju kritičnih dijelova svedi na minimum.

## 3. Što NE radimo

Avatari, slike, glasovne poruke, reakcije, uređivanje ili brisanje poruka, postavke, upozorenje o snimci zaslona, desktop prilagodba i offline rad.

**Naknadno dodano (16. 12. 2026.): grupe.** Uz zajedničku vatru sudionik može napraviti grupu s nazivom i šifrom, pridružiti se bilo kojem broju grupa i pozvati druge porukom s linkom, nazivom i šifrom. Sve grupe gore u isto vrijeme. Iz grupe se može izaći.

**Naknadno dodano: nadimak.** Sudionik u izborniku može promijeniti ime koje se prikazuje uz njegove poruke.

**Naknadno promijenjeno: raspored zaslona.** Glavni zaslon je popis razgovora sa stanjem vatre na vrhu. Razgovor i izbornik otvaraju se preko cijelog zaslona, po uzoru na WhatsApp. Uz poruke se prikazuje vrijeme slanja.

**Naknadno promijenjeno: obavijesti.** Service worker sam prikazuje svaku obavijest, i kad je aplikacija otvorena. U izborniku se vidi jesu li obavijesti uključene i može se prikazati probna.

## 4. Arhitektura

| Dio | Tehnologija |
|---|---|
| Klijent | `index.html` + `app.js` + `style.css` |
| PWA | `manifest.json` + `firebase-messaging-sw.js` (service worker za push) |
| Hosting | Firebase Hosting (HTTPS) |
| Prijava | Firebase Authentication (Google) |
| Baza | Cloud Firestore |
| Push | Firebase Cloud Messaging (web push, VAPID ključ) |
| Brisanje poruka | Firestore TTL pravilo na polju `expireAt` (traži plaćeni plan; na Sparku ga zamjenjuje `delete-messages.js` preko GitHub Actionsa) |

Struktura projekta:

```
/public
  index.html
  app.js
  style.css
  manifest.json
  firebase-messaging-sw.js
  /icons            (192x192 i 512x512 PNG, logo Campfire)
firestore.rules
firestore.indexes.json
firebase.json
/scripts
  seed-fires.js     (upis rasporeda vatri, Admin SDK)
  export-metrics.js (izvoz metrika u CSV, Admin SDK)
README.md           (opis projekta)
UPUTE.md            (koraci postavljanja na hrvatskom)
```

Firebase konfiguraciju (`firebaseConfig`, VAPID ključ) drži u jednoj konstanti na vrhu `app.js`, s jasnim mjestom za upis.

## 5. Model podataka (Firestore)

```
fires/{fireId}                 fireId = datum "YYYY-MM-DD"
  start: Timestamp
  end: Timestamp               (start + 2 h)
  topic: string                tema dana

fires/{fireId}/messages/{id}
  uid: string
  displayName: string          nadimak ili samo ime (npr. "Marko"), bez prezimena i e-maila
  text: string                 1–500 znakova
  createdAt: Timestamp         serverTimestamp()
  expireAt: Timestamp          = fires/{fireId}.end (za TTL)

users/{uid}
  accessCode: string           pristupni kod eksperimenta
  nickname: string             nadimak, 1–30 znakova (postoji tek nakon promjene)
  consentAt: Timestamp
  createdAt: Timestamp

users/{uid}/memberships/{groupId}
  code: string                 šifra grupe, provjeravaju je pravila
  joinedAt: Timestamp

groups/{groupId}               groupId = naziv bez dijakritika, npr. "ekipa-s-faksa"
  name: string                 2–30 znakova
  code: string                 6–30 znakova, čitaju je samo članovi
  createdAt: Timestamp

fires/{fireId}/groups/{groupId}/messages/{id}
                               ista polja kao fires/{fireId}/messages

events/{id}
  uid: string
  fireId: string | null
  type: "app_open" | "fire_view" | "message_sent" | "push_open"
  at: Timestamp                serverTimestamp()
```

U `events` se **nikad** ne zapisuje sadržaj poruke, e-mail ni ime.

## 6. Firestore Security Rules (ključni dio)

Pravila moraju provoditi mehanizam na poslužitelju, neovisno o klijentu. Uvijek koristi `request.time`, nikad vrijeme klijenta.

- **users/{uid}:** `create` samo ako je `request.auth.uid == uid` i `accessCode` jednak polju `code` dokumenta `config/access` (kod nije u pravilima jer je repozitorij javan). Vlasnik smije čitati i brisati svoj dokument, a `update` je dopušten samo za polje `nickname`.
- **Pomoćna funkcija `isParticipant()`:** korisnik je prijavljen i postoji `users/{request.auth.uid}`.
- **fires/{fireId}:** `read` ako `isParticipant()`. `write` nikome (raspored upisuje samo skripta preko Admin SDK-a).
- **fires/{fireId}/messages:**
  - `read` ako `isParticipant()` **i** `fire.start <= request.time < fire.end`
  - `create` ako vrijedi isto **i** `uid == request.auth.uid`, `text` je string duljine 1–500, `createdAt == request.time`, `expireAt == fire.end` i nema drugih polja
  - `update` i `delete` nikome
- **users/{uid}/memberships:** `create` samo za sebe i samo ako je `code` jednak šifri grupe. Vlasnik smije čitati i brisati. `update` nije dopušten.
- **groups/{groupId}:** `get` samo članovima, `create` ako `isParticipant()`. `list`, `update` i `delete` nikome.
- **fires/{fireId}/groups/{groupId}/messages:** isto kao `messages`, uz uvjet članstva u grupi.
- **events:** `create` ako `isParticipant()`, `uid == request.auth.uid`, `type` je jedna od dopuštenih vrijednosti i `at == request.time`. `read` i `delete` samo za vlastite zapise (potrebno za brisanje računa).
- Sve ostalo je zabranjeno.

## 7. Zasloni i tok korištenja

Dizajn je samo za mobitel, jedan stupac.

**Zaslon 1: Dobrodošlica i informiranje** (prikazuje se dok korisnik nije sudionik)
- Logo i naziv „Campfire“, slogan: *Razgovor s prijateljima koji gori samo dva sata.*
- Obavezne informacije (kratko, jednostavnim jezikom):
  - ovo je studentski eksperiment na kolegiju Društvene mreže, s trajanjem testiranja;
  - koji se podaci prikupljaju (vrijeme otvaranja aplikacije, broj poslanih poruka, otvaranje obavijesti) i da se koriste samo za analizu eksperimenta;
  - sadržaj poruka se ne analizira i briše se nakon gašenja vatre;
  - račun i podatke moguće je obrisati u svakom trenutku u izborniku.
- Upute: na iPhoneu prvo **dodaj aplikaciju na početni zaslon** (Dijeli → Dodaj na početni zaslon), inače obavijesti ne rade. Prikaži ovu uputu samo na iOS-u kad aplikacija nije pokrenuta kao instalirana.
- Polje „Pristupni kod“, kvačica „Pročitao/la sam i pristajem“ i gumb „Prijava Google računom“.
- Nakon prijave zapisuje se `users/{uid}` i traži dopuštenje za obavijesti (preko gumba, ne automatski).

**Zaslon 2: Vatra** (glavni zaslon)
- **Ugašena:** velika ikona ugašene vatre i tekst „Vatra je ugašena. Javit ćemo ti kad se upali.“ Ne prikazuj vrijeme sljedeće vatre, jer mora ostati iznenađenje.
- **Gori:** na vrhu tema dana i odbrojavanje „Vatra se gasi za 1:23:45“. Ispod je lista poruka u stvarnom vremenu (`onSnapshot`): vlastite poruke desno, tuđe lijevo s imenom. Na dnu je polje za unos s brojačem znakova i gumb „Pošalji“.
- Kad odbrojavanje dođe do nule, lista se odmah isprazni i prikaže se stanje „ugašena“, bez ponovnog učitavanja stranice.
- Aktivnu vatru odredi tako da pročitaš dokument `fires/{današnji datum u Europe/Zagreb}` i usporediš `start`/`end` s trenutnim vremenom. Stanje provjeravaj svakih 30 sekundi.

**Zaslon 3: Izbornik** (ikona u kutu)
- „O eksperimentu“ ponovno prikazuje informacije sa zaslona 1.
- „Odjava“.
- „Obriši moj račun i podatke“: potvrdni dijalog, zatim brisanje vlastitih `events`, dokumenta `users/{uid}` i Firebase Auth računa (ako treba, ponovna prijava). Nakon toga se korisnik vraća na zaslon 1.

## 8. Push obavijesti

- U klijentu: `getToken()` s VAPID ključem nakon što korisnik dopusti obavijesti. Token se sprema u `pushTokens/{token}` (naknadno promijenjeno, potrebno za automatsko slanje).
- `firebase-messaging-sw.js` prikazuje svaku obavijest. Klik na obavijest otvara aplikaciju s parametrom `?src=push`, a aplikacija tada zapiše događaj `push_open`.
- Naknadno promijenjeno: obavijesti automatski šalje GitHub Actions skriptom `send-push.js`. Ručno slanje ostaje kao zamjena.
- Izvorno: same obavijesti tim zakazuje ručno u **Firebase Console → Messaging**, za svaki termin iz rasporeda. To opiši u README-u.

## 9. Skripte (Node.js, `firebase-admin`, servisni ključ iz lokalne datoteke koja nije u gitu)

- **`seed-fires.js`**: argumenti su početni datum, broj dana, raspon sati (zadano 16–22) i datoteka s temama. Za svaki dan nasumično izvlači početak (u punim minutama, Europe/Zagreb), postavlja `end = start + 2 h` i nasumično bira temu bez ponavljanja. Upisuje `fires/{datum}` i ispisuje tablicu termina, koju tim koristi za zakazivanje obavijesti.
- **`export-metrics.js`**: čita `fires` i `events` i za svaku vatru u CSV zapisuje:
  - broj sudionika (`users`) i broj onih koji su pisali (X/N)
  - ukupno poruka i poruke po aktivnom sudioniku
  - udio poruka 20 % najaktivnijih (najmanje 2 sudionika)
  - medijan vremena od `start` do prve poruke po sudioniku
  - broj poruka u prvih 15 minuta (učinak teme)
  - udio sudionika s `push_open` unutar vatre (odaziv na obavijest)
  - termin i temu vatre

  U drugu datoteku zapisuje zadržavanje: koliko je sudionika iz 1. dana aktivno i dalje.

## 10. Vizualni identitet i pristupačnost

- **Boje:** pozadina `#1B1F2A` (noć), naglasak `#E4572E` (žar), drugi naglasak `#F2A541` (plamen), tekst `#FFFFFF` i `#C9CED8`.
- **Fontovi:** naslovi u serifnom pismu (`Georgia, serif`), tekst u `system-ui, sans-serif`.
- **Logo:** plamen iznad dvije prekrižene cjepanice. Koristi priložene PNG datoteke iz `/public/icons`. Ako ih nema, napravi jednostavan SVG u istim bojama.
- **Pristupačnost (WCAG 2.1 AA):**
  - kontrast teksta barem 4.5:1
  - dodirne površine barem 44×44 px
  - `aria-live="polite"` na listi poruka
  - oznake (`label`) na svim poljima
  - stanje vatre se uvijek iskazuje tekstom, a ne samo bojom
- **Univerzalni dizajn:**
  - *jednostavna i intuitivna upotreba:* jedan glavni zaslon i jedna radnja;
  - *tolerancija na pogreške:* potvrda prije brisanja računa i jasno odbrojavanje do gašenja.

## 11. Kriteriji gotovosti (interno testiranje)

Prototip je gotov kad je sve od navedenog provjereno i opisano u README-u:

1. Aplikacija je dostupna preko javnog HTTPS linka i može se instalirati na Android i iPhone.
2. Bez točnog pristupnog koda nije moguće pristupiti vatri.
3. Izvan vatre nije moguće čitati ni pisati poruke, ni preko aplikacije ni izravnim pozivom Firestore API-ja. Testiraj pravila Firebase emulatorom (`@firebase/rules-unit-testing`).
4. Poruka poslana s jednog mobitela pojavljuje se na drugom unutar par sekundi (višekorisnički rad).
5. Nakon gašenja vatre poruke nestaju s ekrana i nisu dostupne, a TTL ih briše iz baze.
6. Zakazana obavijest iz konzole stiže na oba mobitela, a klik na nju bilježi `push_open`.
7. `events` se zapisuju ispravno i `export-metrics.js` daje ispravan CSV. Podaci ostaju i nakon ponovnog pokretanja aplikacije.
8. Brisanje računa uklanja korisnikove podatke.
9. Aplikacija radi stabilno kroz barem 2–3 uzastopne vatre unutar tima.

## 12. Upute (`UPUTE.md`, na hrvatskom) moraju sadržavati

1. Izradu Firebase projekta i registraciju web aplikacije.
2. Uključivanje Google prijave i dodavanje domene hostinga u Authorized domains.
3. Izradu Firestore baze, deploy pravila (`firebase deploy --only firestore:rules`) i uključivanje TTL pravila na polju `expireAt` za kolekcijsku grupu `messages`.
4. Generiranje VAPID ključa (Cloud Messaging → Web Push certificates) i upis u `app.js`.
5. Deploy aplikacije (`firebase deploy --only hosting`).
6. Pokretanje `seed-fires.js` i ručno zakazivanje obavijesti u konzoli za svaki termin.
7. Pokretanje `export-metrics.js` nakon testiranja.
8. Upute za ispitanike: kako instalirati aplikaciju na Android i iPhone.

Radi postupno. Prvo postavi strukturu projekta i prijavu, zatim zaslon vatre i pravila, zatim push, metrike i skripte. Nakon svakog koraka pokreni aplikaciju lokalno (`firebase emulators:start`) i provjeri da radi.
