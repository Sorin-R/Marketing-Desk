# The plan

Why Marketing Desk exists, how it is built, what is done and what comes next. [What works today](docs/status.md) says what was tried with real accounts.

## The idea

A small business gets a marketing team that it could not pay for otherwise. It installs one free app on its own computer or server. The app learns the business, plans, writes, designs and publishes, brings the answers together, and learns from the results. If something is missing, the owner asks for it in the chat, and the app builds it.

Three things make it different:

1. **It builds its own tools from the chat.**
2. **It knows local networks,** not only the ten famous ones. [NETWORKS.md](NETWORKS.md) has them all.
3. **It is light.** One program and one file for the data, without extra servers.

## What does not change

- **People decide.** The AI writes and plans. Ordinary code publishes exactly what a person approved, once.
- **Text from outside is never an instruction.** Comments, emails and websites can contain tricks for an AI.
- **Data stays with the owner.** Keys are encrypted. The app contacts only what the owner has connected.
- **Only official ways.** No browser robots, automatic likes, fake reviews, bought contacts or cold mass messages.
- **Where a network has no official way,** the app prepares everything and a person presses Publish there.
- **Honest words.** What nobody tried with a real account is marked so.

## How it fits together

```mermaid
flowchart LR
  You[You: browser, phone or chat] --> App[App]
  App --> AI[Assistant]
  AI --> LLM[AI model you choose]
  AI --> Drafts[Drafts and plans]
  Drafts --> Check[Check]
  Check --> Approve{You approve}
  Approve --> Queue[Calendar]
  Queue --> Publisher[Publisher]
  Publisher --> Nets[Networks and email]
  Nets --> Results[Numbers and comments]
  Results --> AI
  AI --> Builder[Tool builder]
  Builder --> Locked[Locked test area]
  Locked --> App
```

| Decision | Why |
| --- | --- |
| TypeScript for everything, run by Node.js without a build step for the server | One language for the app, the connections and the tools the AI writes |
| SQLite, one file for each business | Nothing to install, a backup is a copy, and businesses cannot mix |
| Each network is one file | It can be added, tested and removed without touching the rest |
| Each installation uses its own keys for the big networks | Secret keys cannot be part of open source. Guides in the app help to get them |
| AGPL-3.0 | Free for everyone, and improvements that are offered to others stay free too |

## Done

- AI models with a test, spending limits and a choice of effort
- Business profile from a website, chat, posts, calendar, approval, and a check before it
- 18 connections that post by themselves, with a text, title, cover and settings for each network
- Pictures, short videos, and an editor for both
- Weekly plan, metrics, inbox for comments and reviews, contacts, follow-up emails, sales tracking
- Competitors: their public posts, what works for them, and changes on their websites
- Ideas from comments, old posts, the own website and the news, picture series, subtitles, short clips, and a sign-up form
- Tools that the assistant builds, and use from other AI apps
- Several businesses, approval on the phone, and moving everything between computer and server

## Next

**1. Try everything for real.** Connections, videos and settings that so far met only stand-ins. Everybody with an account can [help with this](../../issues/new/choose).

**2. Every network that can post automatically.** Somebody somewhere needs each of them, also the small and local ones.

1. Read the documentation of each network first, and correct its entry in NETWORKS.md. Nothing is built on a guess.
2. Open networks, where people connect with their own account and wait for nobody. Related ones can share a connection, for example the Mastodon and Lemmy families.
3. Networks that must give permission first.
4. Networks that cost money, when somebody asks. The guide names the price before connecting.

Networks where sanctions rules may apply stay off until the owner allows them. A connection that stops working and that nobody can test goes back to “by hand”, so that no post gets lost.

**3. Easier to install.** A signed installer for Windows and one for Mac.

## Later

In no fixed order. [Tell us](../../issues/new/choose) what would help your business most.

- Private messages in the inbox, and more networks there
- Asking happy customers for a review
- A connection to shops such as Shopify and WooCommerce
- Missing advertising labels in the check
- Landing pages, link pages, QR codes and coupons
- Posts for other countries, with their holidays and networks
- A library for tools that people share, with their permissions and test results
- Ready-made plans for restaurants, salons, shops, trades and others
- Approval by clients, and reports with an agency's own logo
- Ads with strict spending limits, where people approve every budget
