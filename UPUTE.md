# Campfire: upute za postavljanje i vođenje eksperimenta

Što je Campfire i kako je napravljen piše u [README.md](README.md), a puna specifikacija u [CAMPFIRE_SPEC.md](CAMPFIRE_SPEC.md).

**Potrebno na računalu:** Node.js 24.12 ili noviji i, za lokalno testiranje, Java 21 ili novija. Zatim u mapi projekta:

```
npm install
```

## Postavljanje

### 1. Firebase projekt

1. Na [console.firebase.google.com](https://console.firebase.google.com) napravi novi projekt.
2. U **Project settings → General → Your apps** dodaj web aplikaciju (ikona `</>`).
3. Prikazani `firebaseConfig` prepiši u konstantu `CONFIG.firebase` na vrhu datoteke `public/app.js`.
4. Poveži mapu s projektom:

```
npx firebase login
npx firebase use --add
```

### 2. Google prijava

1. **Authentication → Sign-in method → Google → Enable**.
2. U **Authentication → Settings → Authorized domains** provjeri jesu li navedene domene `ID-PROJEKTA.firebaseapp.com` i `ID-PROJEKTA.web.app`. Ako koristiš vlastitu domenu, dodaj je.

### 3. Baza, pravila i brisanje poruka

1. **Firestore Database → Create database**, način rada *Production*, lokacija u Europi.
2. U konzoli napravi kolekciju `config` s dokumentom `access` i poljem `code` (string). To je pristupni kod za sudionike. Možeš ga promijeniti u svakom trenutku: već prijavljeni ostaju prijavljeni. Dok dokument ne postoji, nitko se ne može prijaviti.
3. Objavi pravila:

```
npx firebase deploy --only firestore:rules
```

4. Odaberi kako se poruke trajno brišu. U oba slučaja ih od trenutka gašenja vatre sudionici ne mogu čitati, jer to provode pravila.

**Plan Spark (besplatno): GitHub Actions.** Firestore TTL [traži uključenu naplatu](https://firebase.google.com/docs/firestore/pricing), pa na Sparku ne radi. Umjesto njega isti automatski posao koji šalje obavijesti (korak 6) pokreće `scripts/delete-messages.js` i briše poruke svih ugašenih vatri, obično unutar pola sata, a najkasnije sljedeće jutro. Može se pokrenuti i s računala: `npm run delete-messages`.

Ako skripta ne radi, isto rade ove dvije naredbe s datumom vatre (prva briše zajedničku vatru, druga sve grupe):

```
npx firebase firestore:delete fires/2027-01-11/messages --recursive --force
npx firebase firestore:delete fires/2027-01-11/groups --recursive --force
```

Metrike se pritom ne gube, jer se računaju iz kolekcije `events`.

**Plan Blaze (potrebna kartica): TTL.** U Google Cloud konzoli otvori **Firestore → Time-to-live → Create policy** i upiši kolekcijsku grupu `messages` i polje `expireAt`. Poruke se obično brišu unutar 24 sata od gašenja.

### 4. Ključ za obavijesti

1. **Project settings → Cloud Messaging → Web configuration → Web Push certificates → Generate key pair**.
2. Javni ključ upiši u `CONFIG.vapidKey` u `public/app.js`.

### 5. Objava aplikacije

```
npx firebase deploy --only hosting
```

Sudionicima pošalji adresu `https://ID-PROJEKTA.firebaseapp.com`. Nemoj slati `web.app`: prijava je pouzdanija kad je aplikacija na istoj domeni kao `authDomain`, osobito na iPhoneu.

## Vođenje eksperimenta

### 6. Raspored vatri i obavijesti

1. U **Project settings → Service accounts → Generate new private key** preuzmi ključ i spremi ga u mapu projekta kao `serviceAccountKey.json`. Ta datoteka daje potpun pristup bazi: ne šalji je nikome. Git je već ignorira.
2. Kopiraj `scripts/teme.primjer.txt` u `scripts/teme.txt` i upiši svoje teme (jedna po retku, barem onoliko koliko ima dana). Git ignorira `teme.txt`, da sudionici ne vide teme unaprijed.
3. Napravi raspored:

```
node scripts/seed-fires.js --od 2027-01-11 --dana 5 --sati 16-22 --teme scripts/teme.txt
```

`--sati` je raspon u kojem se vatra može *upaliti*. Skripta ne prepisuje postojeće vatre. Ako želiš novi raspored, prvo obriši stare dokumente u `fires`.

4. Obavijesti šalje GitHub Actions (`.github/workflows/obavijesti.yml`). Svakih 15 minuta provjerava pali li se uskoro vatra, pričeka njezin početak i pošalje obavijest svim uređajima koji su ih uključili. Jednokratno postavljanje: sadržaj datoteke `serviceAccountKey.json` spremi kao tajnu `FIREBASE_SERVICE_ACCOUNT` (**GitHub → Settings → Secrets and variables → Actions**). Je li slanje uspjelo, piše u kartici **Actions**. GitHub katkad kasni s pokretanjem, pa obavijest može stići nešto kasnije.

   **Ručna zamjena**, ako automatsko slanje zakaže: zakaži obavijest u **Firebase Console → Messaging → New campaign → Notifications**:
   - naslov, npr. „Vatra je upaljena!“, i tekst, npr. „Gori samo dva sata. Pridruži se!“
   - **Target:** web aplikacija Campfire
   - **Scheduling:** datum i vrijeme iz stupca *Početak*, vremenska zona Europe/Zagreb

Nemoj koristiti oba načina za istu vatru, jer će sudionici dobiti dvije obavijesti.

**Ako obavijest ne stigne na mobitel:**
1. U aplikaciji otvori izbornik (⋮) → **Obavijesti**. Mora pisati *Obavijesti su uključene*.
2. Dodirni **Pošalji probnu obavijest**. Nju prikazuje sam mobitel, bez Firebasea. Ako se ne vidi, obavijesti su isključene u postavkama mobitela (za Campfire ili Chrome) ili je uključen način *Ne uznemiravaj*.
3. Ako se probna vidi, a prava ne stiže, provjeri je li zadnje pokretanje u GitHub kartici **Actions** uspjelo, odnosno kod ručnog slanja je li kampanja u konzoli *Completed*. Dostava može potrajati nekoliko minuta.
4. Na iPhoneu aplikacija mora biti otvorena s početnog zaslona, uz iOS 16.4 ili noviji.

Raspored ne otkrivaj sudionicima, jer vrijeme paljenja mora ostati iznenađenje.

### 7. Metrike

```
node scripts/export-metrics.js
```

Nastaju dvije datoteke, prilagođene hrvatskom Excelu (točka-zarez i decimalni zarez).

`metrike-vatre.csv`, jedan redak po vatri:

| Stupac | Značenje |
|---|---|
| `sudionika` | računi otvoreni do kraja te vatre (obrisani računi ne ulaze) |
| `pisalo`, `udio_pisalo` | koliko ih je poslalo barem jednu poruku |
| `poruka`, `poruka_po_aktivnom` | ukupno i prosjek po onima koji su pisali |
| `udio_poruka_top_20_posto` | udio poruka 20 % najaktivnijih od svih sudionika, najmanje 2 osobe |
| `medijan_min_do_prve_poruke` | minute od paljenja do prve poruke, medijan po sudioniku |
| `poruka_prvih_15_min` | učinak teme |
| `udio_push_open` | udio sudionika koji su za vrijeme vatre otvorili obavijest |

`metrike-zadrzavanje.csv`: koliko je sudionika aktivnih na datum prve vatre bilo aktivno i na datume sljedećih. Aktivan je tko je taj dan imao barem jedan događaj.

Udjeli su zapisani od 0 do 1. Događaj `app_open` bilježi se i kad se korisnik vrati u aplikaciju koja je ostala otvorena u pozadini.

**Prije pravog eksperimenta** obriši podatke internog testiranja, inače će ući u metrike. Ova naredba briše cijelu bazu, uključujući raspored, pa je pokreni prije koraka 6:

```
npx firebase firestore:delete --all-collections
```

### 8. Upute za ispitanike

**Android (Chrome)**
1. Otvori poveznicu koju si dobio/la.
2. Izbornik (⋮) → **Dodaj na početni zaslon** → **Instaliraj**.
3. Otvori Campfire s početnog zaslona, upiši pristupni kod i prijavi se Google računom.
4. Dodirni **Uključi obavijesti** i dopusti ih.

**iPhone (iOS 16.4 ili noviji)**
1. Otvori poveznicu u **Safariju**.
2. **Dijeli → Dodaj na početni zaslon → Dodaj**.
3. Zatvori Safari i otvori Campfire **s početnog zaslona**. Tek se ondje prijavi.
4. Dodirni **Uključi obavijesti** i dopusti ih.

**Nadimak**
- Izbornik (⋮) → **Nadimak**. Dok ga ne promijeniš, prikazuje se ime s Google računa. Već poslane poruke zadržavaju staro ime.

**Grupe**
- Na popisu razgovora dodirni **Nova grupa** i odaberi naziv i šifru (najmanje 6 znakova). Možeš biti u više grupa, sve su na popisu.
- Iz grupe izlaziš tako da otvoriš razgovor, dodirneš ikonu osobe s plusom (gore desno) i odabereš **Izađi iz grupe**. Vratiti se možeš samo sa šifrom.
- Za pozivanje u istom izborniku dodirni **Pošalji pozivnicu** i pošalji je npr. preko WhatsAppa.
- Tko primi pozivnicu, otvara link i potvrđuje pridruživanje. Na iPhoneu link otvara Safari, a ne instaliranu aplikaciju, pa ondje pod **Pridruži se grupi** treba upisati naziv i šifru iz poruke.

Sve grupe gore u isto vrijeme kao zajednička vatra. Metrike zbrajaju poruke iz zajedničke vatre i svih grupa.

## Lokalno testiranje

```
npm run test:rules     # testovi sigurnosnih pravila
npm run emulators      # aplikacija na http://localhost:5000, sučelje emulatora na http://localhost:4000
```

Na `localhost` aplikacija uvijek koristi emulatore, nikad pravu bazu. Vatru za probu dodaj u sučelju emulatora: dokument `fires/DANAŠNJI-DATUM` (npr. `2027-01-11`) s poljima `start` i `end` (timestamp) i `topic` (string). Na isti način u Firebase konzoli možeš pomaknuti `start` i `end` za interno testiranje na mobitelima.

Skripte rade i s emulatorom ako je postavljena varijabla `FIRESTORE_EMULATOR_HOST=localhost:8080`. U PowerShellu: `$env:FIRESTORE_EMULATOR_HOST = "localhost:8080"`.

Obavijesti se lokalno ne mogu primati dok nije upisan VAPID ključ.

## Kriteriji gotovosti

„Lokalno“ znači provjereno u Chromeu s Firebase emulatorima. Ostalo tim provjerava na mobitelima nakon objave.

| # | Kriterij | Lokalno | Na mobitelima |
|---|---|---|---|
| 1 | Javni HTTPS link, instalacija na Android i iPhone | – | ✔ |
| 2 | Bez točnog koda nema pristupa vatri | ✔ | ☐ |
| 3 | Izvan vatre nema čitanja ni pisanja, ni izravno preko API-ja | ✔ (`npm run test:rules`) | – |
| 4 | Poruka se na drugom uređaju pojavljuje unutar par sekundi | ✔ (dva preglednika) | ✔ |
| 5 | Nakon gašenja poruke nestaju s ekrana i nisu dostupne | ✔ | ☐ |
| 5b | Poruke su trajno obrisane iz baze (korak 3) | ✔ | ☐ |
| 6 | Obavijest iz konzole stiže, a klik bilježi `push_open` | djelomično (simulirana obavijest) | ✔ |
| 7 | `events` i CSV su ispravni, podaci ostaju nakon ponovnog pokretanja | ✔ | ☐ |
| 8 | Brisanje računa uklanja korisnikove podatke | ✔ | ☐ |
| 9 | Stabilan rad kroz 2–3 uzastopne vatre | – | ☐ |
