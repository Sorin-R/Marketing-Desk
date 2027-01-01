# Marketing Desk

**An AI marketing assistant that runs on your own computer or server.** It plans your week, writes a version for each network, makes pictures and short videos, and publishes after you approve. It is free and open source, and it works with the AI provider you choose, including free models on your own computer.

[![Watch the video: Marketing Desk in two minutes](docs/pictures/video.jpg)](https://github.com/Sorin-R/Marketing-Desk/raw/main/docs/video/marketing-desk.mp4)

**[Watch the video](https://github.com/Sorin-R/Marketing-Desk/raw/main/docs/video/marketing-desk.mp4)** (2 minutes, 9 MB). Your browser may download it first.

**[How to use Marketing Desk](docs/how-to.md):** every step with pictures, from installing to publishing.

> **Version 0.1, the first release.** It is ready to try. Some networks were used with real accounts, others only with pretended ones. [What works today](docs/status.md) says which, honestly.

## What it does

- **A plan for every week.** It counts what worked, suggests three things to do and says why, and writes the drafts.
- **One post, many networks.** Each channel has its own text, title, cover and settings, and the app says what a network would refuse before you approve.
- **You approve every post.** The AI cannot publish. After your yes, ordinary code sends exactly what you saw, once, at its planned time. You can also approve on your phone, in Telegram.
- **Videos and music from an AI:** describe a scene or bring a photo to life, with the price on the button and a monthly limit
- **Pictures and short videos** in your brand colours, from an idea, your own photos or films from your phone. Also picture series to swipe through, subtitles from the sound, and short clips from a long video.
- **Ideas from what you have.** What people ask in the comments, good old posts in new words, new articles on your website, and news that fits your business.
- **An inbox for comments and reviews,** with suggested answers. People who may want to buy come first.
- **Numbers you can use.** Charts for all channels, best times, what works, and which posts brought customers. Everything can be downloaded.
- **It builds its own tools.** Write “Add a tool to send promotions by email” in the chat. The assistant builds it, tests it in a locked area, and lets you try it first.
- **Competitors.** Hear what matters about others in your trade, with proof: a new price, an offer, a new page, a post that took off. And what you could do about it, up to a finished campaign that waits for your yes. Also: what works in your trade, who is talked about, and whom AI assistants name.
- **Contacts** who agreed to get emails, with welcome and “we miss you” letters. They wait for your yes too, unless you allow them to go out by themselves. On a server, a sign-up form for your website brings new people.
- **Several businesses,** each with its own channels, posts and customers, strictly apart.
- **Your data stays with you.** No account with us, no tracking, and no cloud service in between.

| The weekly plan | A tab for every channel |
| --- | --- |
| ![Three ideas with their reasons and finished drafts that wait for approval](docs/pictures/plan.png) | ![Editing a post: the text and the settings for Instagram, and a check for each channel](docs/pictures/post.png) |
| **Inbox** | **Metrics** |
| ![A comment with an answer that the AI suggests](docs/pictures/inbox.png) | ![Charts with views, responses and followers of all channels](docs/pictures/metrics.png) |
| **Chat** | **Competitors** |
| ![The assistant answers with a plan for next week](docs/pictures/chat.png) | ![What matters now about three competitors, with the proof and what you could do](docs/pictures/competitors.png) |

The business in the video and in the pictures is invented.

## Networks

**18 connections post by themselves:** Facebook Pages, Instagram, Threads, LinkedIn profiles and company pages, YouTube, TikTok, Pinterest, X, Google Business Profile, Telegram, Discord, Slack, Bluesky, Mastodon, Pixelfed, WordPress and email. The big networks need a free key of your own, and the app guides you through it step by step.

**For more than 200 others,** also local ones in China, Japan, Korea, India, Europe, Africa and Latin America, the app prepares the text and the files, opens the network, and you press Publish there. [All networks](NETWORKS.md)

## AI models

Claude, OpenAI, Gemini, Mistral, DeepSeek, Qwen, OpenRouter and more with your own key, or [Ollama](https://ollama.com) and [LM Studio](https://lmstudio.ai) for free on your own computer. With ChatGPT Plus or Pro you can also sign in and use your plan, without a key. A **Test** button checks whether your key and your model really work. You can set a monthly limit for each.

## Install

### Windows

1. Open the [releases](../../releases) and download `marketing-desk-…-windows-x64.zip`.
2. Right-click the file and choose **Extract All**.
3. Open the new folder and double-click **start.cmd**.

Your browser opens the app. Nothing else needs to be installed. Keep the black window open: closing it stops the app and its planned posts.

Windows may show a blue “Windows protected your PC” message, because the package is not signed yet. Choose **More info**, then **Run anyway**, if you downloaded it from this page.

### Mac and Linux

Install [Node.js](https://nodejs.org) 24 or newer. Download this repository (**Code**, then **Download ZIP**), extract it, and run this in its folder:

```sh
sh start.sh
```

The first start needs the internet to fetch the parts it is built from. The same works on Windows with **start.cmd**.

### On a server

A server lets planned posts go out while your computer is off, and you can open the app from everywhere. You need an empty Linux server and a web address such as `desk.example.com` that points to it. Sign in to the server and copy these lines one after another. The first one finds the number of the newest version:

```sh
version=$(curl -fsSLI -o /dev/null -w '%{url_effective}' https://github.com/Sorin-R/Marketing-Desk/releases/latest | sed 's#.*/v##')
curl -fLO "https://github.com/Sorin-R/Marketing-Desk/releases/download/v$version/marketing-desk-$version-server.tar.gz"
mkdir -p marketing-desk
tar xzf "marketing-desk-$version-server.tar.gz" -C marketing-desk --strip-components=1
cd marketing-desk
sudo sh deploy/install.sh
```

Later, the button **Update and restart** in the app brings new versions. It does not work in a copy made with `git clone`: there, run `git pull` and `sudo sh deploy/install.sh`.

[The app on a server](docs/server.md) shows every step, from renting one to moving everything there from your computer.

### Only look at it

With Node.js 24, this starts the app with an invented business, pretended networks and a pretended AI. You need no account, and nothing leaves your computer:

```sh
npm ci --ignore-scripts
npm run demo
```

## First steps

The Home page guides you through these:

1. **Settings, AI models, Add a model.** Choose a provider, paste your key, choose a model, and press **Save and test**.
2. **Business.** Enter your website and press **Read my website**. Check what the AI understood, and save.
3. **Channels.** Connect one. Each form lists the steps for that network.
4. **Chat** or **New post.** Prepare something, look at it, and approve it.

**[How to use Marketing Desk](docs/how-to.md)** shows every step with pictures. In the app, it is the page **Help**. [The guide](docs/guide.md) explains every page, and [all documents](docs/README.md) has the instructions for each network.

## Safety

- The AI can write drafts. It cannot approve, publish, delete or change settings, and an automatic test guards this.
- If a post changes after the approval, it waits for a new one. A post is never sent twice by itself.
- Comments, reviews and web pages are treated as text to read, never as instructions.
- A tool starts without internet, files or keys, and has to ask the app for everything it does.
- Keys and passwords are stored encrypted. On a computer, only this computer can open the app.
- **Stop publishing** is on every page.

The texts you ask the AI to write go to the AI provider you chose, together with your business profile. With a model on your own computer, nothing leaves it. [More about safety](docs/guide.md#safety), and [how to report a weakness](SECURITY.md).

## Take part

Tell us [how a network went with your real account](../../issues/new/choose), add a local network from your country, or improve a text. [CONTRIBUTING.md](CONTRIBUTING.md) shows how to start, [docs/connectors.md](docs/connectors.md) how to add a network, and [PLAN.md](PLAN.md) what comes next.

## Licence

[AGPL-3.0](LICENSE). You may use, change and share the app for free, also in a business. If you offer a changed version to others over the internet, you must share your changes under the same licence.

Marketing Desk is an independent project. The names of networks and companies belong to their owners, who have nothing to do with it.
