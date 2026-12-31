# The photo and video editor

You can change a photo or cut a video without leaving the app. The editor opens in a window over the page. You choose it in **Settings, Photo and video editor**. For now there is one, [Qboboo](https://docs.qboboo.com/), and others can be added. What you finish there is saved in the app as a new file, ready for a post. The original stays as it is.

Qboboo is a service of another company. You need a free account and a key of your own, and an internet connection. Without it, everything else in the app works as before.

## Connect it, about five minutes

1. Open **Settings, Photo and video editor**, and choose **Qboboo**. The page shows the address of your app, for example `http://localhost:4600`.
2. Open [the dashboard of Qboboo](https://sdk.qboboo.com/) and create an account, or sign in. It may send you a code by email first.
3. Under **API keys**, press **New key**. As **Website origin**, enter exactly the address from step 1. Do not add anything after it.
4. Press **Create key**, and copy the key right away, because it is shown only once.
5. Paste it in the app and press **Save and test**.

The test is free. It shows how much of your plan is used, and warns you when the key belongs to another address.

**Each key works with one address.** One account can have many keys, so you need only one account, also when you use the app at two addresses. You can change the address of a key later: in the dashboard under **API keys**, press **Edit website** beside it.

**The editor opens on the computer where the app runs, or on a server with https.** It does not open at the address in your Wi-Fi, such as `http://192.168.1.20:4600`. So on the computer, always use `http://localhost:4600`, for the key too.

Each business chooses and connects its editor by itself. You can use the same key in all of them. The drafts of each business stay apart.

If the app has several editors one day, you can connect more than one. **Edit** opens the one marked **In use**, and you change it with one press. Each editor keeps its own key and drafts.

## Edit

The app first asks where you want to edit:

- **Edit in Marketing Desk:** a photo is changed by your AI, from what you write. A video made in the app opens with its scenes. Any other video opens the page for subtitles and short clips. A picture series in a post opens with its slides.
- **Edit in Qboboo:** the editor opens in a window of the app, and you change the file by hand.

You begin in one of three places:

- **From the top of the pages Pictures and Videos:** press **Edit a photo** or **Edit a video**, and choose a file or add a new one.
- **From one photo or video:** press **Edit** beside it.
- **In a post:** press **Edit** beside the picture or the video. At the end, press **Put it in the post**, and the new one takes the place of the old one.

In the editor, press **Done** for a photo or **Export** for a video. The app saves the result and asks what you want to do with it.

The bar at the top belongs to the app:

- **Save draft** keeps your work at Qboboo, so that you can go on another day. Nothing is saved by itself.
- **Drafts** opens or deletes drafts. It also lists the videos you finished in the last 24 hours. If you closed the editor before a video was ready, you bring it into the app there.

## Good to know

- **One hour.** Each opening lasts an hour. The app tells you ten minutes before the end, so that you can save a draft and open it again.
- **Limits of Qboboo in December 2026.** The smallest plan has 100 openings and 10 finished videos a month, and 128 MB for drafts and videos. The larger plans are free too. You choose one in the dashboard, under **Subscription**. Photos do not count as finished videos.
- **Size.** A video can be up to 96 MB and 10 minutes long, and the finished one up to two minutes. From a larger file or a MOV, your computer makes an MP4 first.
- **GIFs** that move cannot be edited, because they would come out as a still picture.
- **Pictures made by an AI** keep their mark after you change them.
- **An approved post** does not change. Edit the post, put the new picture in, and approve it again.

## What goes to Qboboo

- The photo or video you open. Videos are finished on the computers of Qboboo.
- Drafts with their original files, until you delete them. Finished videos stay there for about a day.
- A random number that stands for your business. Your posts, contacts, channels and other keys are not sent.

Qboboo calls its editor a test version and asks for material that is not confidential. Do not edit anything private there.

The key is stored locked and never leaves the part of the app that runs on your computer or server. The browser only gets a pass for one opening. When you open the editor, the page loads a small program from Qboboo that shows it, as its documentation asks for. It is not loaded at any other time.

## When it does not open

| What you see | What to do |
| --- | --- |
| Your key belongs to another address | In the dashboard, under **API keys**, press **Edit website** beside your key. Enter exactly the address that the app shows in **Settings, Photo and video editor**, and press **Save website**. The key stays the same. `localhost` and `127.0.0.1` count as two different addresses |
| The editor opens only on the computer | You have the app open on another device. Open it on the computer where it runs |
| Qboboo does not accept this key | Make a new key in the dashboard, and paste it under **Use another key** |
| The editor could not be loaded | Check the internet connection. A program that blocks ads can also be the reason |
| Your plan is used up | Choose a larger free plan in the dashboard, or wait until the first day of the next month |

**After a move to a server**, the app has a new address. In the same account of Qboboo, make a second key with the new address, and paste it on the server. Drafts stay with the address where you began them, so finish them before you move.

## For developers: add another editor

The window, the drafts and the saving of results are the same for every editor. A new one needs four things:

1. An entry in `EDITORS` in `src/shared/editor.ts`: its name, one line about it, its dashboard and its limits. From then on it can be chosen in the settings.
2. Its part in the server, a file like `src/server/qboboo.ts` with an entry in `src/server/editor-kinds.ts`: how to test a key for free, how to get a pass for one opening, and the only addresses from which the page may load something. The key itself must never reach the browser.
3. The way to open it, a file like `src/web/qboboo.ts` with an entry in `src/web/editor-kinds.ts`.
4. Its steps and what is sent there, in `src/web/editor-guides.tsx`.

The compiler names each place that is still missing. The test in `tests/editor.test.ts` shows two editors side by side.
