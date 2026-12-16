# Campfire

A group chat that burns for only two hours a day. Once a day, at a random time, the fire is lit and everyone gets a notification. When it goes out, the messages are gone for everyone.

Team project for the **Social Networks** (*Društvene mreže*) course, Faculty of Electrical Engineering and Computing, University of Zagreb (2026/2027).

**Live app:** https://campfire-e5f96.firebaseapp.com (mobile only; taking part requires an access code from the team)

![Conversation list, a group chat and the extinguished fire](screenshot.png)

**Short version:** an installable web app with no framework, no build step and no server of our own. The two-hour window is not a trick in the interface. It is enforced by database security rules, so messages cannot be read or written outside it, even by calling the API directly.

---

## The problem

Everything we write online is archived, and it can resurface years later in front of an employer, a relative or a stranger. So we keep following social networks and take part in them less and less. Our starting point was this claim: *the permanence and archiving of content creates a fear of exposure and participation.*

Campfire flips the default. Nothing is kept, so nobody has to wonder where a sentence will end up.

## The idea

Three mechanisms work together:

- **Synchronicity:** everyone is notified at the same moment, so the group actually gathers.
- **Scarcity:** two hours a day make each conversation an event rather than a feed.
- **Enclosure:** a group is open only to people who know its code.

### Tested before it was built

Before writing any code we ran the mechanism by hand in a WhatsApp group with 14 participants over three days (a *piggyback prototype*).

| Day | Topic | Wrote a message | Messages |
|---|---|---|---|
| 1 | Champions League | 12/14 (86%) | 56 |
| 2 | Love Island Adria | 11/14 (79%) | 67 |
| 3 | University canteens | 9/14 (64%) | 43 |

8 of 14 said they had written something they would not have written in an ordinary group. The topic had the strongest influence on activity, which is why the app opens every fire with a topic of the day.

## What it does

- **Daily fire** with a topic and a live countdown. When it reaches zero, the conversation disappears from the screen.
- **Shared fire** for all participants, plus any number of **private groups** with a name and a code.
- **Invitations** through the phone's share sheet, with a link that fills in the form.
- **Nicknames** instead of profiles. Others see only the name you choose.
- **Push notifications** on Android and iPhone.
- **Full account deletion** from the menu, including all recorded usage data.

## How to use it

1. Open the link on your phone and add the app to the home screen. On an iPhone (iOS 16.4+) do this from Safari **before** signing in, otherwise notifications do not work.
2. Open Campfire from the home screen, enter the access code and sign in with Google.
3. Tap **Uključi obavijesti** to turn notifications on.
4. Wait for the fire. The app does not tell you when the next one is, because that is the point.
5. While it burns, open the shared fire or one of your groups and write. Use **Nova grupa** to create a group and the person icon in a chat to invite others or leave.

The interface is in Croatian.

## Built with

| Part | Technology |
|---|---|
| App | Hand-written HTML, CSS and JavaScript (ES modules), installable as a PWA |
| Sign-in | Firebase Authentication (Google) |
| Database | Cloud Firestore with real-time listeners |
| Access control | Firestore Security Rules |
| Notifications | Firebase Cloud Messaging and a service worker |
| Hosting | Firebase Hosting |
| Scripts | Node.js with the Firebase Admin SDK |
| Scheduled notifications and message deletion | GitHub Actions |
| Tests | Firebase Emulator Suite and the Node.js test runner |

## How it was built

1. **Ideation:** research into the causes of the problem, validation with users, choice of mechanisms.
2. **Piggyback prototype:** the WhatsApp experiment above.
3. **Specification:** the results turned into [CAMPFIRE_SPEC.md](CAMPFIRE_SPEC.md) (Croatian).
4. **Implementation:** security rules and their tests first, then the interface, notifications and scripts. The code was written with the help of Claude Code.
5. **Testing on phones**, followed by groups, nicknames and the current chat-style layout.

### Details worth knowing

**The server's clock decides.** Every read and write of a message is checked against the start and end of the fire with the server's time. Changing the clock on the phone does not help.

**Group codes are never exposed.** Only members can read a group, and the code of somebody who wants to join is compared inside the security rules.

**Metrics never touch the content.** The app records that a message was sent, not what it said. The event and the message are written together, so the counts always match.

```
public/            the app, service worker, manifest and icons
firestore.rules    security rules
tests/             tests of the security rules
scripts/           fire schedule and metrics export
```

## Metrics

The experiment measures whether a limited, disappearing conversation gets people to take part. For every fire, `export-metrics.js` calculates the share of participants who wrote, messages per active participant, the share of messages from the most active 20%, the median time to the first message, activity in the first 15 minutes and the response to the notification. A second file tracks how many participants from day one keep coming back. Exact definitions are in [UPUTE.md](UPUTE.md) (Croatian).

## Running locally

Requires Node.js 24.12+ and Java 21+.

```bash
git clone https://github.com/MarkoVuksic/campfire.git
cd campfire
npm install
npm run test:rules    # security rules tests
npm run emulators     # app on http://localhost:5000
```

On `localhost` the app always uses the emulators, never the real database. Setting up your own Firebase project and running the experiment are described step by step in [UPUTE.md](UPUTE.md) (Croatian).

## Limitations

- **Permanent deletion follows shortly after the fire goes out.** Participants lose access at that very moment, but Firestore's built-in expiry needs a paid plan, so a scheduled GitHub Actions workflow deletes the messages, usually within half an hour and at the latest the next morning.
- **Screenshots cannot be prevented** in a web app.
- **Notifications depend on GitHub Actions.** With no server of our own, a scheduled workflow sends them, and GitHub can occasionally start it late.
- **The project team can technically read messages** in the database while a fire burns. They are not end-to-end encrypted.

## Team

Built by Team 9:

- Marko Vukšić
- Lisian Shehu
- Toni Ivanović
- Jure Rončević
