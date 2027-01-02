<!-- Made from src/web/help/topics.ts by npm run how-to. Change it there. -->

# How to use Marketing Desk

Every step from installing to publishing: 81 topics, with pictures. The same guide is in the app, on the page **Help**, where you can also search it.

Words in **bold** are buttons and names on the screen. Words `like this` are for you to type. In the pictures, an orange frame shows the important button. The business in them is invented.

<a id="contents"></a>

## Contents

**Install and sign in**

1. [Install it on Windows](#windows)
2. [Install it on Mac or Linux](#mac)
3. [Install it on a server](#server)
4. [Create your login](#login)
5. [The first four steps](#first)

**Connect your AI**

6. [With an API key](#key)
7. [With your ChatGPT account](#chatgpt)
8. [With an OpenRouter account](#openrouter)
9. [Free, on your own computer](#ollama)
10. [Test it, and set a limit](#limit)
11. [Switch on pictures](#pictures-ai)
12. [Choose the AI for videos, voice and music](#videos-ai)

**Describe your business**

13. [Fill in your business page](#profile)
14. [Check your time zone](#timezone)
15. [Add a second business](#second)

**Connect your channels**

16. [How connecting works](#how)
17. [Telegram](#telegram)
18. [Facebook Page and Instagram](#facebook)
19. [Threads](#threads)
20. [LinkedIn, your own profile](#linkedin)
21. [LinkedIn, company page](#linkedin-page)
22. [YouTube](#youtube)
23. [TikTok](#tiktok)
24. [Pinterest](#pinterest)
25. [X](#x)
26. [Google reviews](#google)
27. [Bluesky](#bluesky)
28. [Mastodon and Pixelfed](#mastodon)
29. [Discord](#discord)
30. [Slack](#slack)
31. [WordPress](#wordpress)
32. [Email](#email)
33. [All other networks, by hand](#byhand)

**Write and publish posts**

34. [Ask the assistant](#chat)
35. [Teach the assistant a skill](#skills)
36. [Write a post](#write)
37. [Another video for one channel](#own-files)
38. [Speak a post](#speak)
39. [Find a better first line](#openings)
40. [Check whether a text is easy to read](#easy)
41. [Make a picture series](#series)
42. [Use your usual posting times](#slots)
43. [Say yes to a post](#approve)
44. [See everything in the calendar](#calendar)
45. [Change or delete a post that is online](#online)
46. [Stop everything at once](#stop)

**Plans and ideas**

47. [Let the app plan your week](#plan)
48. [Turn new articles and videos into posts](#own-news)
49. [Post about the news of your trade](#news)
50. [Answer what people ask](#asked)
51. [Write good old posts new](#old)
52. [Learn why a post worked](#why)

**Comments and numbers**

53. [Answer comments](#inbox)
54. [See how your posts do](#metrics)
55. [Get a report every week or month](#reports)
56. [See which posts bring customers](#sales)

**Watch your competitors**

57. [Add a competitor](#comp-add)
58. [Act on what matters now](#comp-now)
59. [Add something you saw](#comp-saw)
60. [Look deeper](#comp-parts)

**Pictures and videos**

61. [Make a picture with AI](#picture)
62. [Make a short video](#video)
63. [Make a video with AI](#ai-video)
64. [Make music with AI](#ai-music)
65. [Put subtitles into a video](#subtitles)
66. [Cut short clips from a long video](#clips)
67. [Send subtitles to YouTube and LinkedIn](#captions)
68. [Edit a photo or a video](#editor)

**Customers and emails**

69. [Add your customers](#contacts)
70. [Send an email to your customers](#emails)
71. [Let people sign up for your emails](#signup)
72. [When somebody wants no more emails](#unsubscribe)
73. [Thank your regulars](#regulars)

**Phone, look and safety**

74. [Approve posts on your phone](#phone)
75. [Open the app on another device at home](#wifi)
76. [Move everything to your server](#move)
77. [Change the look](#look)
78. [Make your own tool](#tools)
79. [Ask about your business in Claude or ChatGPT](#apps)
80. [Update the app](#update)
81. [Make a copy of your data](#backup)

## Install and sign in

Choose one of the first three. Then go on with number [4](#login).

<a id="windows"></a>

### 1. Install it on Windows

The app runs on your own computer and opens in your browser.

*Cost and needs:* Free

> **Careful:** Windows may show “Windows protected your PC”, because the package is not signed yet. If you downloaded it from the page above, choose **More info**, then **Run anyway**.

1. Open the [download page on GitHub](https://github.com/Sorin-R/Marketing-Desk/releases/latest).
2. Under **Assets**, download the file that ends in `windows-x64.zip`.
3. Right-click the file and choose **Extract All**.
4. Open the new folder, and double-click **start.cmd**.

*You should see:* A black window opens, and then your browser with the app. Its address is `http://localhost:4600`.

*Good to know:* Keep the black window open. If you close it, the app stops, and planned posts do not go out. To start again later, double-click **start.cmd** again.

[Back to the contents](#contents)

<a id="mac"></a>

### 2. Install it on Mac or Linux

The same app, started from its source code.

*Cost and needs:* Free. You need Node.js 24 or newer.

1. Install [Node.js](https://nodejs.org).
2. Open the [project on GitHub](https://github.com/Sorin-R/Marketing-Desk), press **Code**, then **Download ZIP**, and extract the file.
3. Open the Terminal in that folder.
4. Type `sh start.sh` and press Enter.

*You should see:* After a few minutes, your browser opens the app. The first start takes longer, because it fetches the parts it needs.

[Back to the contents](#contents)

<a id="server"></a>

### 3. Install it on a server

A server is a small rented computer that never sleeps. Your posts go out while your computer is off, and you can open the app on your phone everywhere.

*Cost and needs:* You pay the company of the server every month. The app is free.

1. Rent an empty Linux server, best with Ubuntu 24.04, 2 GB of memory and 20 GB of space.
2. Where you bought your web address, open **DNS**, and add a record: type `A`, name `desk`, value: the number of your server.
3. On your computer, open PowerShell or the Terminal, and type `ssh root@` and the number of your server. Enter its password.
4. Copy the six lines from the part “On a server” in the [README](https://github.com/Sorin-R/Marketing-Desk#on-a-server), one after another.
5. Type your web address when it asks, and say yes to Docker.
6. Write down the **setup code** that it shows at the end.
7. Open your web address in the browser.

*You should see:* The page asks for the setup code. It proves that the server is yours.

*Good to know:* It can take an hour until a new web address works. If the page does not open, allow the ports 80 and 443 at the company of your server. [Every step in detail](https://github.com/Sorin-R/Marketing-Desk/blob/main/docs/server.md).

[Back to the contents](#contents)

<a id="login"></a>

### 4. Create your login

One name and one password for the app. There is only one account.

*Cost and needs:* Free

> **Careful:** The password cannot be recovered. Keep it in a safe place.

1. On a server only: type the code into **Setup code**.
2. Type **Your name**.
3. Choose a **Password** with at least 10 characters, and type it into **Password again** too.
4. Press **Create login**.

<img src="../src/web/help/img/login.webp" alt="The first page of the app, where you choose a name and a password" width="760">

*You should see:* The page **Home** opens.

[Back to the contents](#contents)

<a id="first"></a>

### 5. The first four steps

On a new app, the page Home shows what to do first.

*Cost and needs:* Free, except for what your AI costs

1. Look at the list **Get started** on **Home**.
2. Press the first line, and connect an AI. The next part shows each way.
3. Go back to **Home**, and press the next line, until all of them have a tick.

<img src="../src/web/help/img/first.webp" alt="A new app: the menu on the left and the list Get started on the page Home" width="760">

*You should see:* The list goes away when everything is done.

*Good to know:* On a computer, the menu is on the left. On a phone, the most used pages are at the bottom, and **More** opens the rest. This guide is always in the menu, under **Help**. On most pages, the question mark beside the name opens the right topic.

[Back to the contents](#contents)

## Connect your AI

The AI writes, answers and plans. One way is enough. All your businesses use the same AI models.

<a id="key"></a>

### 6. With an API key

For OpenAI, Claude, Google Gemini and many others. This way can do everything: texts, pictures, voices and listening.

*Cost and needs:* You pay the provider for what you use.

> **Careful:** A key is like a bank card. Never send it to anybody, and never put it into a chat. The app stores it encrypted.

1. Open **Settings** in the menu. The first tab is **AI models**.
2. Press **Add a model**.
3. Under **Provider**, choose for example **OpenAI**, **Anthropic (Claude)** or **Google Gemini**.
4. No key yet? Press the link that begins with **Get a key from**. Sign in there, make a key and copy it.
5. Paste it into **API key**.
6. Press **Load models**, and choose one under **Model**.
7. Leave **Effort** as it is.
8. Press **Save and test**.

<img src="../src/web/help/img/key.webp" alt="The window Add an AI model with OpenAI chosen and an empty field for the API key" width="760">

*You should see:* A list of checks with green ticks: the key, the model, writing an answer, looking at pictures, using tools.

*Good to know:* Most providers want you to buy some credit first. A ChatGPT or Claude subscription is not the same as an API key.

[Back to the contents](#contents)

<a id="chatgpt"></a>

### 7. With your ChatGPT account

Sign in to OpenAI, and your ChatGPT Plus or Pro plan pays for the answers. You need no key.

*Cost and needs:* Your ChatGPT Plus or Pro plan

1. Open **Settings**, tab **AI models**.
2. At **Use your ChatGPT plan**, press **Continue with ChatGPT**.
3. A new tab of OpenAI opens. If it does not, press **Open the page** in the window of the app.
4. Sign in there, and allow Marketing Desk to use your plan.
5. Go back to the app. Choose a **Model**, and press **Save and test**.
6. In the message “You're using your ChatGPT plan”, press **Got it**.

<img src="../src/web/help/img/chatgpt.webp" alt="Settings, AI models: the card Use your ChatGPT plan with the button Continue with ChatGPT" width="760">

*You should see:* The model stands in the list with your email address and **Works**.

*Good to know:* **On a server or from a phone,** the last page of the sign-in cannot open. That is normal. Copy the whole address of that page, paste it into the app, and press **Go on**. This way makes no pictures and no voices, and it cannot listen to speech. For those, also add an API key of OpenAI or Google Gemini.

[Back to the contents](#contents)

<a id="openrouter"></a>

### 8. With an OpenRouter account

One account for hundreds of models. Some are free.

*Cost and needs:* Prepaid credit at OpenRouter, or a free model

1. Open **Settings**, tab **AI models**.
2. At **Use an OpenRouter account**, press **Sign in with OpenRouter**. A new tab opens.
3. Sign in there. There you can also set how much the app may spend.
4. Go back to the app, choose a **Model**, and press **Save and test**.

*You should see:* The model stands in the list and says **Works**.

[Back to the contents](#contents)

<a id="ollama"></a>

### 9. Free, on your own computer

A model that runs on your computer. Nothing leaves it.

*Cost and needs:* Free. You need a strong computer.

1. Install [Ollama](https://ollama.com) or [LM Studio](https://lmstudio.ai), and download a model there.
2. In the app, open **Settings**, tab **AI models**, and press **Add a model**.
3. Under **Provider**, choose **Ollama** or **LM Studio**.
4. Choose the **Model**. If the list is empty, press **Load models**.
5. Press **Save and test**.

*You should see:* The checks tell you what this model can do.

*Good to know:* Small models write weaker texts than the large paid ones. The chat needs a model that can use tools.

[Back to the contents](#contents)

<a id="limit"></a>

### 10. Test it, and set a limit

See whether a model works, and stop it when it gets too expensive.

*Cost and needs:* A test costs almost nothing.

1. Open **Settings**, tab **AI models**.
2. At your model, press **Test**, and wait for the ticks.
3. To set a limit, press **Edit**, and open **Name, costs and backup**.
4. Fill in both prices from the price list of your provider.
5. Type the most it may cost into **Monthly limit (USD)**.
6. Under **Backup model**, choose another model, if you have one.
7. Press **Save and test**.

<img src="../src/web/help/img/limit.webp" alt="A model after the test, with a tick at each check" width="760">

*You should see:* Under the model stands what it used this month, and your limit.

*Good to know:* With two models or more, **Which AI does what** lets you choose a cheap one for simple jobs. The limit works only with the prices filled in. A ChatGPT plan has its limit in the settings of ChatGPT.

[Back to the contents](#contents)

<a id="pictures-ai"></a>

### 11. Switch on pictures

Lets the app make pictures.

*Cost and needs:* About 3 US cents for a draft, 5 for good and 21 for the finest quality

1. Add a model from OpenAI or Google Gemini with an API key, as in number [6](#key).
2. In **Settings**, tab **AI models**, go down to **Pictures**.
3. Choose the **Usual quality**.
4. Press **Test**. It makes one small picture.

*You should see:* A red apple on a white table, and “Pictures work”.

*Good to know:* OpenAI may ask you to verify your organisation first. The app tells you when that is so.

[Back to the contents](#contents)

<a id="videos-ai"></a>

### 12. Choose the AI for videos, voice and music

Each job can have its own AI: text, pictures, videos, voice and music.

*Cost and needs:* An API key of Google Gemini does all of them. OpenRouter and Higgsfield make videos too.

> **Careful:** Higgsfield may use your texts, photos and videos to train its AI.

1. Add Google Gemini or OpenRouter with an API key, as in number [6](#key).
2. In **Settings**, tab **AI models**, go down to **Which AI does what**.
3. Under **Videos**, choose the service and the **Video model**.
4. Type the most you want to pay into **At most each month, in US dollars**, and press **Save**.
5. Press **Test**. It is free and makes no video.
6. Under **Voice**, choose the **Usual voice**. Under **Music**, choose the **Music model**.

<img src="../src/web/help/img/videos-ai.webp" alt="The choices for videos, voice and music in the settings" width="760">

*You should see:* “The key works”, with the price of a short video.

*Good to know:* For Kling, Seedance, Wan and MiniMax, press **Connect Higgsfield**. It needs money on its own website, and an API key from there. The limit counts the videos of all your businesses together. It starts at 10 US dollars.

[Back to the contents](#contents)

## Describe your business

The AI reads this before it writes. The better it is, the less you correct.

<a id="profile"></a>

### 13. Fill in your business page

What you do, for whom, how you sound, what you sell.

*Cost and needs:* A little AI for reading your website. Typing is free.

1. Open **Business** in the menu.
2. Type your **Website address**, and press **Read my website**. Wait a moment.
3. Read every field and correct it. The AI can misunderstand things.
4. Under **Products and services**, check the names and prices.
5. Under **Facts the AI may use**, write one fact on each line, such as opening hours.
6. Under **Never say or do**, write what you do not want.
7. Press **Save**.

<img src="../src/web/help/img/profile.webp" alt="The page Your business with the field for the website address and the button Read my website" width="760">

*You should see:* “Saved. The AI uses it from now on.”

*Good to know:* No website? Then type it in yourself. Keep prices and opening hours up to date, because the app compares your posts with them.

[Back to the contents](#contents)

<a id="timezone"></a>

### 14. Check your time zone

Planned posts go out by this clock.

*Cost and needs:* Free

1. Open **Settings**, tab **Publishing**.
2. Under **Time zone of the business**, choose yours.
3. Leave **Let the AI check the facts before you approve a post** on, if a little AI for each post is fine for you.

*You should see:* The calendar shows your local time.

[Back to the contents](#contents)

<a id="second"></a>

### 15. Add a second business

Each business has its own channels, posts, contacts and settings. Nothing is mixed. Only the AI models are shared.

*Cost and needs:* Free

1. At the top of the menu, press the name of your business.
2. Press **+ Add a business**.
3. Type the **Name of the business**, and press **Add**.
4. To go back, press the name at the top again, and choose the other one.

<img src="../src/web/help/img/second.webp" alt="The menu of businesses at the top left with the button Add a business" width="760">

*You should see:* An empty app for the new business. The first one goes on working.

[Back to the contents](#contents)

## Connect your channels

A channel is a place where you post. Start with one. The easiest are Telegram, Bluesky and Discord.

<a id="how"></a>

### 16. How connecting works

The same few steps for every network.

*Cost and needs:* Free, except X

> **Careful:** The networks change their pages now and then. The names on their pages here are from December 2026.

1. Open **Channels** in the menu.
2. Go down to **Post automatically**.
3. At your network, press **Connect**. A window shows the steps for this network.
4. Follow the steps, and fill in the fields.
5. Press **Check and connect**. In the longer guides, press **Next** until you come to the last step.

<img src="../src/web/help/img/how.webp" alt="The page Channels: a list of networks with a Connect button at each" width="760">

*You should see:* The channel stands at the top under **Connected** and says **Ready**.

*Good to know:* You can close a guide at any time and go on later. **Check** tests a channel. If a key has ended, press **Connect again**: your posts stay as they are. **Usual settings** are the settings that every new post starts with.

[Back to the contents](#contents)

<a id="telegram"></a>

### 17. Telegram

Posts to your channel or group with a bot of your own.

*Cost and needs:* Free, about 5 minutes

1. In Telegram, open a chat with **@BotFather**. It has a blue tick.
2. Send `/newbot`, and choose a name, and a user name that ends in `bot`.
3. Copy the token from its answer.
4. Open your Telegram channel, then **Administrators**, and add your new bot. Allow it to post messages.
5. In the app, open **Channels**, and press **Connect** at Telegram.
6. Paste the token into **Bot token**.
7. Type the name of your channel into **Channel or group**, such as `@myshop`.
8. Press **Check and connect**.

<img src="../src/web/help/img/telegram.webp" alt="The window Connect Telegram with its steps and two fields" width="760">

*You should see:* Telegram stands under **Connected**.

[Back to the contents](#contents)

<a id="facebook"></a>

### 18. Facebook Page and Instagram

One guide connects both.

*Cost and needs:* Free, about 30 minutes

1. Check that you manage a **Facebook Page**. For Instagram you need a Business or Creator account that is linked to that Page.
2. In the app, open **Channels**, and press **Connect** at Facebook Page. The guide has six steps.
3. **Meta app:** open the page of Meta from the guide, and make an app. Tick **Manage everything on your Page** and, for Instagram, **Manage messaging and content on Instagram**.
4. **Permissions:** add the ones that the guide lists. Each has a **Copy** button.
5. **Publish the app:** fill in the icon, the address of your privacy page and the category, and press **Publish** at Meta.
6. **Keys:** copy the **App ID** and the **App secret** from **App settings**, **Basic**.
7. Open the **Graph API Explorer** from the guide, choose your app, add the same permissions, and press **Generate Access Token**. Tick your Page and your Instagram account.
8. Paste all three into the app, and press **Find my Pages**.
9. Tick your Page and your Instagram account, and press **Connect**.

<img src="../src/web/help/img/facebook.webp" alt="The guide Connect Facebook and Instagram with its six steps" width="760">

*You should see:* Both stand under **Connected**.

*Good to know:* “Meta found no Page”: make the token again, and tick your Page in the window of Facebook. Only you can see the posts? Then the Meta app is not published yet. [All details](https://github.com/Sorin-R/Marketing-Desk/blob/main/docs/facebook-instagram.md).

[Back to the contents](#contents)

<a id="threads"></a>

### 19. Threads

Posts to your Threads profile.

*Cost and needs:* Free, about 15 minutes. Posts with pictures also need your Facebook Page connected.

1. In the app, open **Channels**, and press **Connect** at Threads.
2. **Meta app:** make a new app at Meta, and tick **Access the Threads API**. Use a new one, also if you have one for Facebook.
3. **Permissions:** at Meta, open **Use cases**, **Customize**, and press **Add** at each permission of the guide.
4. **Invite yourself:** in **Settings** there, add your own profile as a **Threads Tester**. Then accept it in Threads under **Settings**, **Account**, **Website permissions**, **Invites**.
5. **Key:** press **Generate Access Token** next to your profile, and copy the token.
6. Paste it into **Access token**, and press **Check and connect**.

*You should see:* Threads stands under **Connected**.

*Good to know:* The key lasts 60 days. The app renews it by itself, if you open the app at least once a month. To delete posts from the app too, you need another kind of key: the guide shows how.

[Back to the contents](#contents)

<a id="linkedin"></a>

### 20. LinkedIn, your own profile

Posts as yourself.

*Cost and needs:* Free, about 15 minutes. You also need a LinkedIn company page, a privacy page and a square picture.

1. In the app, open **Channels**, and press **Connect** at LinkedIn profile.
2. **LinkedIn app:** open the page of LinkedIn from the guide, and make an app. Fill in a name, your company page, the address of your privacy page and the picture.
3. At LinkedIn, open **Settings**, press **Verify**, and confirm that the page is yours.
4. **Products:** ask for **Share on LinkedIn** and for **Sign In with LinkedIn using OpenID Connect**. You get both at once.
5. **Key:** open the token page from the guide, choose your app, and tick `openid`, `profile` and `w_member_social`.
6. Allow it, press **Copy token**, and paste it into **Access token**.
7. Press **Check and connect**.

<img src="../src/web/help/img/linkedin.webp" alt="The guide Connect your LinkedIn profile, first step" width="760">

*You should see:* Your profile stands under **Connected**.

*Good to know:* LinkedIn ends every key after 60 days. The app reminds you two weeks before. Then make a new key, and press **Connect again**. LinkedIn does not tell apps how posts of a profile did.

[Back to the contents](#contents)

<a id="linkedin-page"></a>

### 21. LinkedIn, company page

Posts as your company, with numbers.

*Cost and needs:* Free. LinkedIn checks your organisation first, which can take up to 30 working days.

1. You need a registered organisation, its website with a privacy page, and an email address at that organisation.
2. In the app, open **Channels**, and press **Connect** at LinkedIn page.
3. Make a new app at LinkedIn. Do not use the one of your profile.
4. Open **Products** there, and ask for the **Community Management API**.
5. Fill in the form of LinkedIn within 21 days, and wait for the email.
6. When LinkedIn says yes, make the key as the guide shows, paste it into **Access token**, and press **Check and connect**.

*You should see:* The page of your company stands under **Connected**.

*Good to know:* Until then, you can post there by hand, as in number [33](#byhand).

[Back to the contents](#contents)

<a id="youtube"></a>

### 22. YouTube

Sends videos and Shorts to your YouTube channel.

*Cost and needs:* Free, about 10 minutes

1. In the app, open **Channels**, and press **Connect** at YouTube.
2. **Get the keys:** open the page of Google from the guide with the account of your YouTube channel. Give the project a name, and choose **Desktop app**.
3. Copy the **Client ID** and the **Client secret** before you close that window.
4. **Switch on YouTube:** open the second page from the guide, and press **Enable**.
5. **Sign in:** paste both keys into the app, press **Go on**, and sign in at Google.
6. Answer three questions: who can see new videos, whether they are made for children, and what they are about.

<img src="../src/web/help/img/youtube.webp" alt="The guide Connect YouTube with its four steps" width="760">

*You should see:* Your YouTube channel stands under **Connected**.

*Good to know:* Google shows the whole secret only once. For covers of your own, YouTube wants your phone number confirmed at [youtube.com/verify](https://www.youtube.com/verify).

[Back to the contents](#contents)

<a id="tiktok"></a>

### 23. TikTok

Sends videos to your TikTok inbox. You finish them in the TikTok app.

*Cost and needs:* Free, about 20 minutes

1. In the app, open **Channels**, and press **Connect** at TikTok.
2. **Make the app:** at TikTok, press **Connect an app**, move the switch to **Sandbox**, and press **Create Sandbox**.
3. **Set it up:** choose **Desktop**, and add **Login Kit** and **Content Posting API**. Copy the address and the permissions from the guide.
4. Under **Target users**, add your own TikTok account.
5. **Sign in:** paste the two keys into the app, press **Go on**, and sign in at TikTok.
6. Choose the way into your inbox first.

*You should see:* Your TikTok account stands under **Connected**.

*Good to know:* After posting in the TikTok app, press **I posted it** at the post. This connection was built from TikTok's documents and has not been tried with a real account yet.

[Back to the contents](#contents)

<a id="pinterest"></a>

### 24. Pinterest

Pins pictures or a video to your boards.

*Cost and needs:* Free. Pinterest looks at your request first.

1. You need a Pinterest business account and the address of a privacy page.
2. In the app, open **Channels**, and press **Connect** at Pinterest.
3. **Ask for an app:** at Pinterest, press **Connect app**, fill in the form, and wait for the email.
4. **Return address:** copy the address from the guide into the settings of your app there.
5. **Sign in:** paste the two keys into the app, press **Go on**, and sign in at Pinterest.
6. Choose the board for new pins.

*You should see:* Your account stands under **Connected**.

*Good to know:* At first, only you see the pins. To show them to everybody, ask Pinterest for **Standard access**. This connection has not been tried with a real account yet.

[Back to the contents](#contents)

<a id="x"></a>

### 25. X

Posts to your X account.

*Cost and needs:* X charges you. In December 2026: 1.5 US cents for a post, 20 cents with a link in it.

1. In the app, open **Channels**, and press **Connect** at X.
2. **Make the app:** open the console of X from the guide, make an app, buy a few credits, and set a spending limit.
3. **Set up the sign-in:** copy the address from the guide into the settings of your app, and choose **Web App**.
4. Copy the **Client ID** and the **Client Secret** right away. X shows the secret only once.
5. **Sign in:** paste both into the app, press **Go on**, and sign in at X.

*You should see:* Your account stands under **Connected**. Before each post, the app shows what X will charge.

*Good to know:* Put your web address into your profile, and leave links out of the posts. This connection has not been tried with a real account yet.

[Back to the contents](#contents)

<a id="google"></a>

### 26. Google reviews

Brings your Google reviews into the Inbox, and posts on your profile in Google Search and Maps.

*Cost and needs:* Free. Google looks at your request, up to 14 days.

1. You need a Google Business Profile that has been verified for at least 60 days.
2. In the app, open **Channels**, and press **Connect** at Google Business Profile.
3. **Get the keys:** as at YouTube. The same keys work, if it is the same Google account.
4. **Ask for permission:** fill in the form of Google from the guide, and wait for the email.
5. **Switch on three services:** the guide has a link to each.
6. **Sign in:** paste the keys, press **Go on**, sign in at Google, and choose your business.

*You should see:* Your reviews appear in the **Inbox**.

*Good to know:* The app never answers a review by itself. This connection has not been tried with a real profile yet.

[Back to the contents](#contents)

<a id="bluesky"></a>

### 27. Bluesky

Posts to your Bluesky account.

*Cost and needs:* Free, about 2 minutes

> **Careful:** Use the app password, not your normal one.

1. In Bluesky, open **Settings**, **Privacy and Security**, **App Passwords**.
2. Press **Add App Password**, and give it a name, such as `Marketing`.
3. Copy the password. Bluesky shows it only once.
4. In the app, open **Channels**, and press **Connect** at Bluesky.
5. Fill in **Your Bluesky name** and **App password**, and press **Check and connect**.

*You should see:* Your account stands under **Connected**.

[Back to the contents](#contents)

<a id="mastodon"></a>

### 28. Mastodon and Pixelfed

Posts to your account on your server.

*Cost and needs:* Free, about 3 minutes

1. Mastodon: open **Preferences**, **Development**, **New application**. Keep the permissions that the window in the app names. Open the new application, and copy **Your access token**.
2. Pixelfed: open **Settings**, **Applications**, and make a personal access token with read and write.
3. In the app, open **Channels**, and press **Connect** at Mastodon or Pixelfed.
4. Fill in **Your server** and **Access token**, and press **Check and connect**.

*You should see:* Your account stands under **Connected**.

[Back to the contents](#contents)

<a id="discord"></a>

### 29. Discord

Posts to one channel of your Discord server.

*Cost and needs:* Free, about 2 minutes

1. In Discord, open the settings of the channel.
2. Choose **Integrations**, **Webhooks**, **New Webhook**. Give it the name and the logo of your business.
3. Press **Copy Webhook URL**.
4. In the app, open **Channels**, and press **Connect** at Discord.
5. Paste it into **Webhook address**, and press **Check and connect**.

*You should see:* Discord stands under **Connected**.

[Back to the contents](#contents)

<a id="slack"></a>

### 30. Slack

Posts to one channel of your Slack workspace.

*Cost and needs:* Free, about 10 minutes

1. Open api.slack.com/apps, press **Create New App**, then **From scratch**.
2. In **OAuth & Permissions**, add the bot scopes that the window in the app names.
3. Press **Install to Workspace**, and copy the **Bot User OAuth Token**.
4. In your Slack channel, type `/invite` and the name of the app.
5. In the app, open **Channels**, and press **Connect** at Slack.
6. Fill in **Bot token** and **Channel ID**, and press **Check and connect**.

*You should see:* Slack stands under **Connected**.

*Good to know:* You find the Channel ID when you click the name of the channel in Slack and scroll to the bottom.

[Back to the contents](#contents)

<a id="wordpress"></a>

### 31. WordPress

Puts articles on your website.

*Cost and needs:* Free, about 3 minutes. Your website needs https.

> **Careful:** Use the application password, not your normal one.

1. In WordPress, open **Users**, then **Profile**.
2. Go down to **Application Passwords**, type a name such as `Marketing`, and press **Add**. Copy the password.
3. In the app, open **Channels**, and press **Connect** at WordPress.
4. Fill in **Website address**, **WordPress user name** and **Application password**.
5. Press **Check and connect**.

*You should see:* Your website stands under **Connected**.

[Back to the contents](#contents)

<a id="email"></a>

### 32. Email

The mail account of your business, for your newsletter and follow-up emails.

*Cost and needs:* Free, about 5 minutes

> **Careful:** Write only to people who agreed to get your emails.

1. With Gmail or Outlook, switch on the two-step sign-in, and make an app password there.
2. In the app, open **Channels**, and press **Connect** at Email.
3. Fill in **Mail server (SMTP)** and **Port**. You find both in the help pages of your email provider.
4. Fill in **User name** and **Password**.
5. Fill in **Sender address**, **Sender name** and **Business postal address**.
6. Leave **Recipients** empty, if you want to write to your contacts only.
7. Press **Check and connect**.

<img src="../src/web/help/img/email.webp" alt="The window Connect Email with the fields for the mail server and the sender" width="760">

*You should see:* Email stands under **Connected**.

*Good to know:* Your postal address stands at the bottom of each email. Many countries require it.

[Back to the contents](#contents)

<a id="byhand"></a>

### 33. All other networks, by hand

Reddit, WhatsApp, local networks and many more. The AI writes the text, and you publish it yourself.

*Cost and needs:* Free

1. Open **Channels**, and go down to **All networks**. Open a group to see what the app knows.
2. In a post, press **Choose channels**, and look under **By hand**.
3. Tick a network, and press **Done**.
4. Approve the post. The app gives you the text to copy and a link to the network.

*You should see:* The post waits on **Home** until you have published it.

[Back to the contents](#contents)

## Write and publish posts

Nothing goes online without your yes.

<a id="chat"></a>

### 34. Ask the assistant

Ask for a post, a campaign, a picture, a plan or advice, in your own words.

*Cost and needs:* A little AI

1. Open **Chat** in the menu.
2. Type what you want, for example: `Write a post for Friday about our new rye bread, for Facebook and Instagram.`
3. To add a picture, a PDF or an Excel file, press **+** beside the field.
4. Press Enter.
5. When a post appears in the answer, look at it there, and open it to change it.

<img src="../src/web/help/img/chat.webp" alt="The page Chat with the field for your message" width="760">

*You should see:* An answer, often with a finished post that waits for your yes.

*Good to know:* You can speak too: press the microphone, speak, and press it again. This needs an API key of OpenAI or Google Gemini. Start a **New chat** for a new subject, because long chats cost more.

[Back to the contents](#contents)

<a id="skills"></a>

### 35. Teach the assistant a skill

A skill is your own instruction for one kind of job, such as a weekly offer.

*Cost and needs:* Free to write. Used in a chat, it costs a little AI.

1. Open **Chat**, and press **Skills** below the field.
2. Press **New skill**.
3. Fill in **Name** and **When should the assistant use it?**
4. Under **What should it do?**, write the steps as for a new colleague.
5. Press **Save**.
6. To use it, press **Skills** again, and choose it.

*You should see:* The name of the skill stands above the field, and counts for this chat.

*Good to know:* After a chat that went well, press **Save as skill**. The assistant writes down what worked, and you read it before you save.

[Back to the contents](#contents)

<a id="write"></a>

### 36. Write a post

One post, with a text for each channel.

*Cost and needs:* Free by hand. A little AI, if the AI writes.

1. Press **New post** at the top of the menu. On a phone, press the **+** at the top.
2. In the box **Channels**, press **Choose channels** on the right side.
3. Tick your channels, and press **Done**.
4. In **Write with AI**, say what the post is about, and press **Write**. Or type your own words into **Main text**.
5. Under **Pictures and video**, press **Add files**, **Choose from my files** or **Make a picture with AI**.
6. In the box **When**, choose **As soon as I approve it** or **At a planned time**.
7. Press **Save draft**.

<img src="../src/web/help/img/write.webp" alt="The page New post with the button Choose channels on the right of the first box" width="760">

*You should see:* The post is under **Posts**, **Drafts**. Nothing is online.

*Good to know:* Above the text, each channel has a tab with its own text and settings, such as covers, tags and reels. A channel can also get its own pictures or video: see [37](#own-files). **Ready for each channel?** says what a network would refuse.

[Back to the contents](#contents)

<a id="own-files"></a>

### 37. Another video for one channel

One post, with one video for Facebook and another for YouTube, for example.

*Cost and needs:* Free.

1. Open the post, or press **New post** at the top of the menu, and choose your channels.
2. Under **Pictures and video**, press **Add files**, and choose the video that most channels get.
3. In the row of channel names above the text, press the channel that gets another video, such as **YouTube**.
4. Scroll down to **What YouTube gets**, and press **Use other files for YouTube**.
5. Press **Remove** beside the old video. Then press **Add files** or **Choose from my files**, and choose the other video.
6. Look at **Ready for each channel?**, and press **Save draft** or **Review and approve**.

*You should see:* Before you approve, the window shows every channel with its own video.

*Good to know:* It works with pictures too. To go back, open the tab of the channel, and press **Use the files of all channels**.

[Back to the contents](#contents)

<a id="speak"></a>

### 38. Speak a post

Say what is new, and your AI writes a version for every channel.

*Cost and needs:* A little AI. Speaking needs an API key of OpenAI or Google Gemini. Typing works without it.

1. Open **Posts**, and press **Speak a post** at the top. It is on **Home** too.
2. Press the microphone, and allow it if the browser asks.
3. Say for example: `We have a new rye bread. Post it on Friday at six in the evening.`
4. Press the microphone again to stop.
5. Correct the words in **What you said**.
6. Press **Write the post**, and wait up to a minute.

<img src="../src/web/help/img/speak.webp" alt="The window Speak a post with the microphone and the field What you said" width="640">

*You should see:* A new draft, with a text for every channel and Friday at 18:00 as its time.

*Good to know:* Name a channel, and the post is only for that one.

[Back to the contents](#contents)

<a id="openings"></a>

### 39. Find a better first line

Your AI writes up to five other beginnings, and you choose one.

*Cost and needs:* A little AI

1. Open **Posts**, and press **Edit** at your post.
2. Below the text, press **Other opening lines**.
3. Wait until the list appears.
4. Choose one, and press **Use this one**.
5. Read the text once, and press **Save draft**.

<img src="../src/web/help/img/openings.webp" alt="Other opening lines: a list of five beginnings to choose from" width="640">

*You should see:* Only the beginning is different.

*Good to know:* The button appears when the text has 20 letters or more.

[Back to the contents](#contents)

<a id="easy"></a>

### 40. Check whether a text is easy to read

Under every text the app says how easy it is to read, with tips.

*Cost and needs:* Free

1. Write your text into **Main text**.
2. Look at the line below it. It says **Easy to read** or **Hard to read**.
3. Press that line to open the tips.
4. Change the sentence that the tip names.

<img src="../src/web/help/img/easy.webp" alt="The line Hard to read below a text, with its tips open" width="760">

*You should see:* The tip goes away when the sentence is better.

[Back to the contents](#contents)

<a id="series"></a>

### 41. Make a picture series

Your text on several slides that people swipe through. The app draws them itself.

*Cost and needs:* Free. Only **Write the slides** costs a little AI.

1. Open your post with **Edit**, and go to **Pictures and video**.
2. Press **Make a picture series**. The slides hold the sentences of your post already.
3. Press the small slides to look at each one, and change the words in **Large words**.
4. Under **Look**, choose **In your colour**, **Light** or **Dark**.
5. Press **Put into the post**.
6. Press **Save draft**.

<img src="../src/web/help/img/series.webp" alt="The window for a picture series with the slides and their words" width="760">

*You should see:* The slides stand in the post as pictures.

*Good to know:* To change them later, press **Change the picture series**.

[Back to the contents](#contents)

<a id="slots"></a>

### 42. Use your usual posting times

Set your times once. One press in a post takes the first free one.

*Cost and needs:* Free

1. Open **Calendar** in the menu, and press **Posting times**.
2. At a channel, press **Add a time**.
3. Tick the days, choose a time, press **Save**, then **Done**.
4. In a post, choose your channels first.
5. In the box **When**, press **Next free time**.

<img src="../src/web/help/img/slots.webp" alt="The window Posting times with the button Add a time at each channel" width="760">

*You should see:* The date and time are filled in. The post still waits for your yes.

*Good to know:* When a channel has five posts with numbers, the app suggests times that did better.

[Back to the contents](#contents)

<a id="approve"></a>

### 43. Say yes to a post

Only this step publishes.

*Cost and needs:* Free. Checking the facts costs a little AI.

> **Careful:** **Approve and publish now** puts the post online at once.

1. Open **Home**. Posts that wait stand under **What needs you**. They are also under **Posts**, **To approve**.
2. Press **Review and approve**.
3. Read the text of each channel, and look at the pictures and the time.
4. Read the warnings, if there are any, for example a price that does not match your **Business** page.
5. Press **Approve and plan**. Without a planned time, the button is called **Approve and publish now**.

<img src="../src/web/help/img/approve.webp" alt="The window Approve this post with the text for each channel" width="760">

*You should see:* “Approved and planned.” The post stands under **Planned**.

*Good to know:* If you change the post afterwards, it needs your yes again. You can approve on your phone too, see number [74](#phone).

[Back to the contents](#contents)

<a id="calendar"></a>

### 44. See everything in the calendar

All posts of a month on one page.

*Cost and needs:* Free

1. Open **Calendar** in the menu.
2. Press **‹** or **›** for another month.
3. Press a post to open it.
4. Press the **+** on a day to write a post for that day.

<img src="../src/web/help/img/calendar.webp" alt="The calendar with posts on many days" width="760">

*You should see:* Colours show what is a draft, what waits, what is approved and what is finished.

[Back to the contents](#contents)

<a id="online"></a>

### 45. Change or delete a post that is online

From the app, where the network allows it.

*Cost and needs:* Free, except on X

> **Careful:** A deleted post cannot come back.

1. Open **Posts**, and press **Published**.
2. At the post, press **Edit** or **Delete**.
3. Tick the channels, and press **Next**.
4. Read what will happen in each channel, and confirm.

*You should see:* The app says for each channel whether it worked.

*Good to know:* Instagram, Threads and TikTok let no app change a text. There, you do it by hand. Only texts can change, not pictures.

[Back to the contents](#contents)

<a id="stop"></a>

### 46. Stop everything at once

An emergency stop for all posts of this business.

*Cost and needs:* Free

1. On a computer, press **Stop publishing** at the top of any page. With only one business, the button is called **Stop all publishing**.
2. To go on, press **Start again** in the same place.

<img src="../src/web/help/img/stop.webp" alt="The top of the page with the button Stop publishing" width="760">

*You should see:* The top of the page says “Publishing is stopped”. No post goes out.

[Back to the contents](#contents)

## Plans and ideas

When you do not know what to post.

<a id="plan"></a>

### 47. Let the app plan your week

It looks back at what worked, suggests three things to do, and writes the drafts.

*Cost and needs:* Four or five requests to your AI. The page shows what a plan cost.

1. Open **Weekly plan** in the menu.
2. Press **Make my first plan**. Later the button is called **Make a new plan**.
3. Read the three points, and why they are there.
4. At a draft, press **Review and approve**, **Edit** or **Throw it away**.
5. To get a plan every week, go down, tick **Make a new plan every week**, and choose the day and the time.

<img src="../src/web/help/img/plan.webp" alt="The weekly plan with its first idea and the draft for it" width="760">

*You should see:* Three drafts with texts, days, times and ideas for pictures.

*Good to know:* A picture is made only when you press the button with its price.

[Back to the contents](#contents)

<a id="own-news"></a>

### 48. Turn new articles and videos into posts

A new article on your website, or a new YouTube video, becomes a draft by itself.

*Cost and needs:* A little AI for articles. Free for YouTube videos.

1. Open **Ideas** in the menu. The first part is **From your website and YouTube**.
2. Type the address of your blog into **Your website or blog**, and press **Add**.
3. If your YouTube is connected, you can also press the button that begins with **Add YouTube**.
4. Press **Look now**.
5. Under **Newest**, press **Write a draft** at an article, then **Open the draft**.

<img src="../src/web/help/img/own-news.webp" alt="The part From your website and YouTube on the page Ideas" width="760">

*You should see:* A draft about the article, with its link. From now on, each new article gets one within about an hour.

*Good to know:* The website needs a news list (RSS or Atom). Most blogs have one. If the app finds none, this does not work with your website.

[Back to the contents](#contents)

<a id="news"></a>

### 49. Post about the news of your trade

Your AI picks news that fits your business.

*Cost and needs:* A little AI

1. Open **Ideas**, and go to **In the news**.
2. In **A website with news**, type a news website of your trade or town, and press **Add**. Add one or two more.
3. Press **Find what fits**, and wait.
4. At one of the news, press **Write a post** or **Put into the weekly plan**.
5. At one that does not fit, press **Not useful**.

<img src="../src/web/help/img/news.webp" alt="News that fits the business, each with a reason and two buttons" width="760">

*You should see:* News with a reason why it fits you.

*Good to know:* Always open the news and read it before you post about it.

[Back to the contents](#contents)

<a id="asked"></a>

### 50. Answer what people ask

A list of the questions, complaints and wishes from your Inbox.

*Cost and needs:* A little AI. You need three comments or more in the last 90 days.

1. Open **Ideas**, and go to **What people ask**.
2. Press **Make the list**, and wait.
3. At a point, press **Write a post** or **Put into the weekly plan**.

<img src="../src/web/help/img/asked.webp" alt="The list What people ask with the number of people at each point" width="760">

*You should see:* Each point says **Question**, **Complaint** or **Wish**, and how many people wrote it.

*Good to know:* With fewer than three comments there is no button yet.

[Back to the contents](#contents)

<a id="old"></a>

### 51. Write good old posts new

Posts that did well months ago, with new words.

*Cost and needs:* A little AI. You need posts that are 90 days old or more.

1. Open **Ideas**, and go to **Good old posts**.
2. At a post, press **Write it new**, and wait.
3. Read the draft. No old date, price or offer should be in it.

<img src="../src/web/help/img/old.webp" alt="The part Good old posts with the button Write it new" width="760">

*You should see:* A new draft for the same channels, with the same picture. The old post stays as it is.

*Good to know:* If your posts are too young, a sentence tells you from which day it works.

[Back to the contents](#contents)

<a id="why"></a>

### 52. Learn why a post worked

Notes about what your strongest posts have in common. The weekly plan and the chat use them.

*Cost and needs:* Your own notes are free. Explaining costs a little AI.

1. Open **Ideas**, and go to **Why it worked**.
2. If you see **Explain why**, press it and wait.
3. To add what you know yourself, type it into **Your own note**, and press **Add**.
4. Press **Change** or **Remove** at a note that is wrong.

<img src="../src/web/help/img/why.webp" alt="Notes about why posts worked, with a field for your own note" width="760">

*You should see:* One note for each strong post, with a reason.

*Good to know:* **Explain why** appears only when a post did far better than usual. These are good guesses, not proof.

[Back to the contents](#contents)

## Comments and numbers

What people write, and how your posts do.

<a id="inbox"></a>

### 53. Answer comments

The comments from Facebook, Instagram and Threads on one page, and your Google reviews.

*Cost and needs:* Free. Suggestions cost a little AI.

> **Careful:** **Send this answer** puts it online, where everybody can read it.

1. Open **Inbox** in the menu. The number says how many wait.
2. Press **Suggest answers**, if you want help from your AI.
3. Read the comment and the suggested answer, and change it.
4. Press **Send this answer**.
5. If a comment needs no answer, press **No answer needed**.

<img src="../src/web/help/img/inbox.webp" alt="The Inbox with a comment, a suggested answer and the button Send this answer" width="760">

*You should see:* The answer stands under the comment on the network. People who may want to buy come first in the list.

*Good to know:* The app looks for new comments every 15 minutes. It never sends an answer by itself.

[Back to the contents](#contents)

<a id="metrics"></a>

### 54. See how your posts do

Views, responses and followers of all channels.

*Cost and needs:* Free, except on X

1. Open **Metrics** in the menu.
2. Choose a channel at the top, and 7, 30 or 90 days.
3. Press **Views**, **Responses** or another box to see it as a chart.
4. Go down to **Best time to post**, **What works** and **Best posts by views**.
5. Press **Download** for Excel, CSV or PDF.

<img src="../src/web/help/img/metrics.webp" alt="The page Metrics with five numbers and a chart" width="760">

*You should see:* Each number, and how it was in the time before.

*Good to know:* A dash means that the network does not tell this number. Comparing starts when a channel has five posts.

[Back to the contents](#contents)

<a id="reports"></a>

### 55. Get a report every week or month

How it went, on one page.

*Cost and needs:* Free. The app counts without an AI.

1. Open **Metrics**, and press **Reports**.
2. Press **Make last week's now** or **Make last month's now**.
3. Under **By itself**, choose **Every week** or **Every month**.
4. Press **Save**.

<img src="../src/web/help/img/reports.webp" alt="A report of one week with its numbers and best posts" width="760">

*You should see:* A page with your posts, views, responses, new followers and best posts.

*Good to know:* The report can also come to your phone, or by email to one address.

[Back to the contents](#contents)

<a id="sales"></a>

### 56. See which posts bring customers

Note how people found you, and the app adds it up.

*Cost and needs:* Free

1. Open **Contacts**, and open a person.
2. Under **How did they find you?**, choose the answer.
3. When they buy, press **Note a purchase**.
4. Open **Metrics**, and choose **Customers** in the menu at the top.

<img src="../src/web/help/img/sales.webp" alt="The page Metrics, Customers: which networks bring people who buy" width="760">

*You should see:* Which networks and posts brought people who bought.

[Back to the contents](#contents)

## Watch your competitors

The app reads only what everybody can see. They are not told.

<a id="comp-add"></a>

### 57. Add a competitor

Up to 30 businesses that you want to follow.

*Cost and needs:* Free. The search with your AI costs from a few cents to about a dollar.

1. Open **Competitors** in the menu.
2. Press **Add a competitor**.
3. Type their website, and press **Find their channels**.
4. Tick what you want to follow, and press **Add**.
5. You do not know any? Press **Find competitors for me**. The page shows a rough price first.

<img src="../src/web/help/img/comp-add.webp" alt="The window Add a competitor with a field for the website" width="640">

*You should see:* The business stands on the page. The first look only remembers what is there, news begins with the second.

*Good to know:* The app looks at their channels every six hours, and at their websites once a day. **Look now** does it at once.

[Back to the contents](#contents)

<a id="comp-now"></a>

### 58. Act on what matters now

New prices, offers, new pages and posts that did far better than usual.

*Cost and needs:* Free. Buttons that write cost a little AI.

1. Open **Competitors**. The part **Overview** begins with **What matters now**.
2. Read what stood there **Before** and what stands there **Now**.
3. Press **Make a post**, **Put it in the weekly plan** or **Answer with a campaign**.
4. Press **Not important** at things that you do not want to see.

<img src="../src/web/help/img/comp-now.webp" alt="What matters now: a competitor made a soup cheaper" width="760">

*You should see:* A new post with your own strong sides. It never uses their words or prices.

[Back to the contents](#contents)

<a id="comp-saw"></a>

### 59. Add something you saw

A video, a leaflet, a price list or a newsletter of a competitor.

*Cost and needs:* A little AI

1. Open **Competitors**.
2. Press **Paste a link**, **Paste a text** or **Choose files**.
3. Press **Read it**.
4. If the app asks whose it is, choose the business.

*You should see:* It stands in the part **Added**: what it is, its prices, and what it means for you.

[Back to the contents](#contents)

<a id="comp-parts"></a>

### 60. Look deeper

The buttons under “Part of this page” open more.

*Cost and needs:* Prices and the report are free. The others can cost a little AI, and say so.

1. Open **Competitors**, and choose a part at the top.
2. **Prices:** their prices beside yours.
3. **Cards:** strong and weak points, and what to say when a customer compares.
4. **What works:** topics and kinds of posts that do well in your trade.
5. **AI answers:** whether AI assistants name you or them.
6. **Mentions:** how often people talk about you and them.
7. **Report:** one month on one page, to print or save.

<img src="../src/web/help/img/comp-parts.webp" alt="The part Prices: your prices beside those of the competitors" width="760">

*You should see:* Each part explains itself at the top.

[Back to the contents](#contents)

## Pictures and videos

Making a video needs a new version of Chrome or Edge on a computer.

<a id="picture"></a>

### 61. Make a picture with AI

A picture for your post, in the right shape for each network.

*Cost and needs:* About 3 to 21 US cents for each picture. You need number [11](#pictures-ai).

1. Open **Pictures** in the menu.
2. Under **What should the picture show?**, name the subject, the place and the mood.
3. Choose a **Look** and a **Quality**.
4. Tick the **Shapes** you need. Each one costs as much as one picture.
5. Press **Make the picture**, and wait up to two minutes.
6. Press **Use in a new post**.

<img src="../src/web/help/img/picture.webp" alt="The page Pictures with the form for a new picture" width="760">

*You should see:* The picture under **Pictures made here**.

*Good to know:* With **Add a photo**, the AI builds the picture around your own product. Check the spelling, if there are words in it.

[Back to the contents](#contents)

<a id="video"></a>

### 62. Make a short video

From your pictures and videos, with words, music and a voice, if you like.

*Cost and needs:* Free from your own pictures. Planning costs a little AI, a computer voice about 3 US cents a minute.

> **Careful:** Use only music that you may use for advertising.

1. Open **Videos** in the menu.
2. Say what the video is about, and press **Plan it with AI**. Or press **Start with my pictures or videos**.
3. Read the scenes. Change the words, the pictures and the order.
4. Press **Play** in the preview.
5. Choose a **Shape**, a **Voice** and **Music**.
6. Press **Make the video**, and keep the page open.
7. Watch it once, and press **Use in a new post**.

<img src="../src/web/help/img/video.webp" alt="The page of a video with its scenes, words and preview" width="760">

*You should see:* An MP4 video of up to 90 seconds.

[Back to the contents](#contents)

<a id="ai-video"></a>

### 63. Make a video with AI

The AI films a scene that you describe, or brings one of your photos to life.

*Cost and needs:* You need number [12](#videos-ai). With Google Gemini, 5 seconds cost about 12 to 52 US cents.

> **Careful:** Watch every video before you use it. An AI can get hands, letters and products wrong.

1. Open **Videos** in the menu.
2. Under **Make a video with AI**, say what happens: the subject, the place, the light, and what moves.
3. To start from a photo, press **Bring a photo to life**, and choose one.
4. Choose **Upright, for reels** or **Wide, for YouTube**, a **Length** and a **Quality**.
5. Read the price on the button, and press it. You can leave the page.
6. Some minutes later, watch the video under **Videos made with AI**.
7. Press **Use in a new post**.

<img src="../src/web/help/img/ai-video.webp" alt="The form Make a video with AI with the price on the button" width="760">

*You should see:* A short video with the mark of an AI. Nothing goes out without your yes.

*Good to know:* If it was not made, the reason stands there. In the United Kingdom, Switzerland and the EU, Google takes no photos with children. To put words, music and other scenes around it, choose it as a scene in number [62](#video).

[Back to the contents](#contents)

<a id="ai-music"></a>

### 64. Make music with AI

A new piece of music to lie under your videos.

*Cost and needs:* About 10 US cents for each piece. You need an API key of Google Gemini.

1. Open **Videos**, and open one of your videos.
2. Under **Music**, press **Make music with AI**.
3. Say how it should sound: the mood, the instruments and the speed.
4. Choose a **Length**, and press the button with the price.
5. Press **Play** in the preview, and listen.

*You should see:* The music is under this video. It is in the list for your other videos too.

*Good to know:* It is always without singing. Do not name singers, bands or songs: the AI refuses that.

[Back to the contents](#contents)

<a id="subtitles"></a>

### 65. Put subtitles into a video

An AI writes down what is said, with the time of every line.

*Cost and needs:* About half a US cent for a minute of video. You need an API key of OpenAI or Google Gemini.

1. Open **Videos**, and press **Upload videos**.
2. Under **Videos you uploaded**, press **Subtitles and clips** at your video.
3. Press **Write down what is said**, and keep the page open.
4. Read the lines, correct them, and press **Save the lines**.
5. Press **Make the video with subtitles**, and wait.

<img src="../src/web/help/img/subtitles.webp" alt="A video that was uploaded, with the button Write down what is said" width="760">

*You should see:* A new video with the words in the picture.

*Good to know:* Lines too early or too late? Open **The words come too early or too late?** below them.

[Back to the contents](#contents)

<a id="clips"></a>

### 66. Cut short clips from a long video

The AI finds the good parts of a talk, and your computer cuts them.

*Cost and needs:* About half a US cent for a minute, and a little AI for the suggestions

1. Open **Videos**, and press **Choose a long video**.
2. Press **Write down what is said**, and wait.
3. Under **Short clips from it**, press **Suggest parts**.
4. Press **Watch** at a part. Press **−1 s** or **+1 s** to move its beginning or end.
5. Under **How the clips look**, choose a **Shape**.
6. Press **Make this clip**, and keep the page open.
7. Press **Use in a new post**.

<img src="../src/web/help/img/clips.webp" alt="The page Videos with the button Choose a long video" width="760">

*You should see:* A short video, ready for a post. The long video stays on your computer.

*Good to know:* Without an AI: press **Choose a part myself**.

[Back to the contents](#contents)

<a id="captions"></a>

### 67. Send subtitles to YouTube and LinkedIn

People can switch them on in the player.

*Cost and needs:* About half a US cent for a minute. Free, if the video was written down before.

1. In a post with a video, choose YouTube or LinkedIn under **Choose channels**.
2. Above the text, press the name of that channel.
3. Go to **Subtitles**. If you do not see it, press the line that begins with **More settings**.
4. Press **Take them from the sound**.
5. Read the lines, and press **Use these subtitles**.
6. Press **Save draft**.

*You should see:* Next to the button it says how many lines are in. They go out with the video.

*Good to know:* LinkedIn takes only English subtitles.

[Back to the contents](#contents)

<a id="editor"></a>

### 68. Edit a photo or a video

The app asks where: with its own tools, or by hand in Qboboo, an editor of another company that opens inside the app.

*Cost and needs:* A changed photo costs what your AI takes for a picture. The scenes of a video are free to change. Qboboo is free, with an account of your own.

1. Open **Pictures** or **Videos**, and press **Edit** at a file. In a post, **Edit** stands beside each file.
2. Press **Edit in Marketing Desk** or **Edit in Qboboo**.
3. In Marketing Desk, for a photo: type what should be different, press **Make the new picture**, and then **Use in a new post**.
4. In Marketing Desk, for a video: a video that you made here opens with its scenes. Any other video opens the page for subtitles and clips.
5. In Qboboo: change the file by hand, and press **Done** for a photo or **Export** for a video.

<img src="../src/web/help/img/editor.webp" alt="The window Where do you want to edit, with Marketing Desk and Qboboo" width="640">

*You should see:* The result is a new file in the app. The original stays as it is.

*Good to know:* The first time, Qboboo needs a key. Press **Set it up**, and follow the steps on the page. The file that you open there goes to Qboboo.

[Back to the contents](#contents)

## Customers and emails

The app writes only to people who agreed.

<a id="contacts"></a>

### 69. Add your customers

A simple list, with groups.

*Cost and needs:* Free

1. Open **Contacts** in the menu.
2. Press **Add a person**, and fill in what you know.
3. Tick **This person agreed to get emails from me** only if that is true. Then press **Save**.
4. Or press **Add from a file**, and choose a CSV file from Excel, Google Sheets or your shop.

<img src="../src/web/help/img/contacts.webp" alt="The page Contacts with invented people and their groups" width="760">

*You should see:* The people, and beside each one whether they **May get emails**.

*Good to know:* In the **Inbox**, **Save as contact** adds a person who wrote a comment.

[Back to the contents](#contents)

<a id="emails"></a>

### 70. Send an email to your customers

A welcome, a “we miss you”, or one email to a group.

*Cost and needs:* Free. You need **Email** connected, see number [32](#email).

> **Careful:** Emails that are sent cannot come back. Check the number of people first.

1. Open **Contacts**, and press **Follow-up emails**.
2. At **Welcome**, **We miss you** or **One email to a group**, press **Write it**.
3. Choose **Who gets it?**
4. Write the **Subject** and the **Email**, or press **Write it for me**.
5. Press **Save**.
6. Press **Send a test to me**, and read it in your mailbox.
7. Check who gets it, press the button that begins with **Send to**, and confirm.

<img src="../src/web/help/img/emails.webp" alt="Follow-up emails: Welcome, We miss you, and One email to a group" width="760">

*You should see:* The app says how many emails were sent.

*Good to know:* The app adds your postal address and a way to stop the emails.

[Back to the contents](#contents)

<a id="signup"></a>

### 71. Let people sign up for your emails

A form for your website or as a link. People confirm by email.

*Cost and needs:* Free. You need the app on a server, and **Email** connected.

1. Open **Contacts**, and press **Sign-up form**.
2. Press **Change the form**. Read the words, and put in the **Address of your privacy page**.
3. Press **Save**, then **Open the form**.
4. Press **Copy the link** for your profiles, or **Copy the code** for your website.
5. Try it yourself: under **As a link**, press **Open it**, type your own email address, and press **Sign up**.
6. Press the link in the email, then **Yes, sign me up**.

<img src="../src/web/help/img/signup.webp" alt="The part Sign-up form with the link and the code for a website" width="760">

*You should see:* You are in your contacts now. Without the confirmed email, nobody gets in.

*Good to know:* No email? Look in the spam folder. **Close the form** takes it off the web.

[Back to the contents](#contents)

<a id="unsubscribe"></a>

### 72. When somebody wants no more emails

Each email has a link to stop. The app remembers it for good.

*Cost and needs:* Free

1. The person presses the link at the bottom of the email, then **Yes, stop the emails**. You have to do nothing.
2. Did somebody ask you in another way? Open **Settings**, tab **No more email**.
3. Type the address, and press **Add**.

<img src="../src/web/help/img/unsubscribe.webp" alt="Settings, No more email, with the field for an address" width="760">

*You should see:* The contact says **Wants no emails**, and gets none.

*Good to know:* It counts also when the person stands in a file that you add later.

[Back to the contents](#contents)

<a id="regulars"></a>

### 73. Thank your regulars

See who comments often, and say thank you.

*Cost and needs:* Free. A suggestion costs a little AI.

> **Careful:** Everybody can read the answer.

1. Open **Contacts**, and press **Regulars**.
2. At a person, press **Say thank you**.
3. Type your words, or press **Suggest one**.
4. Press **Send it**.

<img src="../src/web/help/img/regulars.webp" alt="The list of regulars with the button Say thank you" width="760">

*You should see:* Your answer stands under their last comment.

*Good to know:* A regular wrote at least three comments under two or more posts in the last 90 days.

[Back to the contents](#contents)

## Phone, look and safety

Settings that make the work easier.

<a id="phone"></a>

### 74. Approve posts on your phone

Each post comes to you in Telegram. You press Approve or Not now. You can also send an idea and get a finished post back.

*Cost and needs:* Free. An idea costs a little AI.

1. In Telegram, open **@BotFather**, and send `/newbot`. Choose a name, and a user name that ends in `bot`. Copy the key.
2. In the app, open **Settings**, tab **Your phone**.
3. Paste it into **Key of your bot**, and press **Connect**. The app shows a code.
4. On your phone, open your new bot in Telegram, press **Start**, and send the code.
5. In the app, press **Send a test message**.

<img src="../src/web/help/img/phone.webp" alt="Settings, Your phone, with the steps and the field for the key" width="760">

*You should see:* The message arrives on your phone.

*Good to know:* Use a new bot, not the one of your Telegram channel. Each business needs its own.

[Back to the contents](#contents)

<a id="wifi"></a>

### 75. Open the app on another device at home

For a phone or a second computer in the same Wi-Fi.

*Cost and needs:* Free. The computer with the app has to stay on.

> **Careful:** Use this only at home or in your office, never in a café or a hotel. The connection is not encrypted.

1. On the computer with the app, open **Settings**, tab **Your Wi-Fi**.
2. Press **Let other devices open the app**.
3. If Windows asks, tick only private networks, and press **Allow**.
4. Type the address that the page shows into the browser of the other device.
5. Sign in with the same name and password.

<img src="../src/web/help/img/wifi.webp" alt="Settings, Your Wi-Fi, with the button Let other devices open the app" width="760">

*You should see:* The same app on the other device.

[Back to the contents](#contents)

<a id="move"></a>

### 76. Move everything to your server

From your computer to the server, with one button, and back.

*Cost and needs:* Free. You need number [3](#server).

1. On the **server**, open **Settings**, tab **Your computer**, and press **Show a code**.
2. On your **computer**, open **Settings**, tab **Your server**.
3. Type the address of the server and the code, and press **Connect**.
4. Type your password, and press **Move everything**.

<img src="../src/web/help/img/move.webp" alt="Settings, Your server, with the fields for the address and the code" width="760">

*You should see:* The server does the work, and the app on the computer rests, so nothing goes out twice.

*Good to know:* **Bring everything back** returns it all.

[Back to the contents](#contents)

<a id="look"></a>

### 77. Change the look

Dark or light, your colour, the background.

*Cost and needs:* Free

1. Open **Settings**, tab **Appearance**. On a computer, the palette at the top right opens it too.
2. Choose **Dark**, **Light** or **Like the device**.
3. Choose a colour and a background.
4. Press **Save**.

<img src="../src/web/help/img/look.webp" alt="Settings, Appearance, with colours, backgrounds and a preview" width="760">

*You should see:* The small preview changes at once.

*Good to know:* It is saved only in this browser, so every device can look different.

[Back to the contents](#contents)

<a id="tools"></a>

### 78. Make your own tool

Say what you need, and the assistant builds it, for example a tool for bookings.

*Cost and needs:* AI, more than for a post. You need a strong model.

> **Careful:** Read what a tool may access before you keep it, most of all if somebody else made it.

1. Open **Tools** in the menu.
2. Say what the tool should do, and press **Build it in the chat**.
3. Answer the questions, and read the plan.
4. Press **Try it**. It works with invented people first.
5. Press **Keep the tool**, read what it may do, and confirm.

<img src="../src/web/help/img/tools.webp" alt="The page Tools with the button Build it in the chat" width="760">

*You should see:* The tool stands in the menu.

*Good to know:* There is a ready-made tool for email promotions, so that you can look at one first.

[Back to the contents](#contents)

<a id="apps"></a>

### 79. Ask about your business in Claude or ChatGPT

Other AI apps on your computer can read your posts and numbers. They can change nothing.

*Cost and needs:* Free in this app

> **Careful:** What the other app reads goes to the company behind it. The key is shown only once.

1. Open **Settings**, tab **Other AI apps**.
2. Type a name for the key, and press **Make a key**.
3. Choose your AI app, and follow the steps on the page.

*You should see:* In that app you can ask, for example: `How did my posts do last week?`

[Back to the contents](#contents)

<a id="update"></a>

### 80. Update the app

The app looks once a day for a new version. It never updates without your press.

*Cost and needs:* Free

1. Open **Settings**, tab **Updates**.
2. Read what is new.
3. Press **Update and restart**, and wait for about a minute.

<img src="../src/web/help/img/update.webp" alt="Settings, Updates, with the version of the app" width="760">

*You should see:* “You have the newest version.”

*Good to know:* Your data stays. If the new version does not start, the old one comes back. The button works in the package for Windows and on a server that was set up as in number [3](#server).

[Back to the contents](#contents)

<a id="backup"></a>

### 81. Make a copy of your data

So that nothing is lost if your computer breaks.

*Cost and needs:* Free

> **Careful:** The folder holds the key to your saved passwords. Keep the copy private.

1. Close the app.
2. Open your user folder, and copy the folder **MarketingDesk** to another disk.
3. Start the app again.

*You should see:* A second copy of all posts, pictures and settings.

*Good to know:* On a server: [these steps](https://github.com/Sorin-R/Marketing-Desk/blob/main/docs/guide.md#update-and-back-up).

[Back to the contents](#contents)
