# Your phone

The app can write to you in Telegram. When a post is ready, you get its text and pictures and press **Approve** or **Not now**. You can also send it an idea, as a text or a voice note, and get a finished post back. You hear when a post did not go out or a channel stopped working.

This works with the app on your computer and on a server. Approving costs nothing. Checking the facts in a post costs a little, if you leave that switched on. An idea costs a little at your AI provider, because the AI writes the post.

## Connect your phone

You need the free Telegram app and a **bot**. A bot is a small account in Telegram that belongs to you and that this app uses to write to you. Make a new one only for this, even if you already have one that posts to your channel.

Each of your businesses needs a bot of its own.

1. In Telegram, open [@BotFather](https://t.me/BotFather). It has a blue tick.
2. Send `/newbot`. It asks for a name, for example `My shop desk`, and then for a user name that ends in `bot`.
3. BotFather answers with a long key. Copy it. Keep it secret, because whoever has it can use your bot.
4. In this app, open **Settings, Your phone**, put the key into the field and press **Connect**.
5. The app shows a code. On your phone, search for the user name of your bot, press **Start** and send the code.

The page then says **Connected** with your name. Press **Send a test message** to see it arrive.

## What comes to your phone

| | |
| --- | --- |
| **Posts that wait for your yes** | The pictures, the time, the channels and the text. They come about five minutes after the last change, and without a sound from 21:00 to 8:00. At most ten wait there at once |
| **When something goes wrong** | A post did not go out or missed its time, the app is not sure whether it is online, a channel stopped working or its key ends soon, or a post is ready that you publish by hand |
| **When a post is online** | The link, always without a sound |

You can switch each of them off in **Settings, Your phone**.

If the app notices something in a post, such as opening hours that do not match your Business page, the message begins with **Please check this first**. The buttons work all the same. More about it is in [Check before it goes out](check.md).

## Send an idea, get a post

Write to your bot, or hold the microphone and speak. For example:

> We have a free table on Friday evening. Only on Facebook, tomorrow at 9.

The app answers that it is writing. After about a minute the post comes with its buttons, and a version for each channel.

| You send | What happens |
| --- | --- |
| A text or a voice note | A new post. For a voice note, the app shows you first what it heard |
| A photo with a few words, or an album | A new post with these photos |
| A photo without words | The app asks what the post should say, or puts the photo into the post that waits already |
| A reply to a post, such as “make it shorter”, “without the price” or “on Monday at 10” | A new version of this post. The old message stops working |
| “Yes”, “thank you” and the like | Nothing. Only the buttons can approve |

**Where it goes.** If you name no channel, the post is for all connected channels, except email, WordPress and X. Those you have to name, because they reach customers directly, need a whole article, or cost money for every post. A channel that cannot take the post is left out, and the app says why. Instagram, for example, needs a picture, and it takes no very tall ones.

**When it goes out.** If you name no time, the post goes out when you approve it.

**What you need.** An AI model in **Settings, AI models**, and a connected channel. Voice notes need OpenAI or Google Gemini. They can be up to five minutes long. Videos have to be added in the app.

**What it costs.** Your AI provider charges for every idea, as it does for a post that you write in the app. A minute of speech costs about half a cent. Both count towards the monthly limit that you set for the AI. If something fails, **Try again** does not pay for the voice note a second time.

You can switch this off in **Settings, Your phone**.

## The buttons

- **Approve** does the same as in the app. The post goes out at its time. **Take it back** works until then.
- **Approve and post now** is there when a post has no time. It asks a second time, because the post is public at once.
- **Not now** leaves the post as it is. It waits in the app, and you can still approve it in the same message.
- A very long text, or a picture that Telegram cannot show, has no Approve button. Then you approve it in the app, where you see everything.

To change a post, reply to its message, or open the app. The new version comes to your phone as a new message, and the buttons of the old one stop working.

## Who can approve

- Only the person who sent the code. Other people can find your bot, but it does not answer them, and a group cannot be connected.
- You approve exactly what the message shows. If the text, a picture, the time or a channel changed, the app says so and shows the new version instead.
- The AI cannot approve, not even here. It can only add a warning. From what you send, it can only make drafts and change posts that still wait.
- **Settings, Activity** shows what was decided on the phone.

If you lose your phone, press **Disconnect** in **Settings, Your phone**. If somebody else may have the key of your bot, send `/revoke` to BotFather, which gives the bot a new key, and connect it again.

## Good to know

- Telegram can read what a bot writes and what you send to it: the text and pictures of your drafts, the names of your channels, and your ideas. Keys, passwords and your contacts are never sent there.
- Your ideas also go to your AI provider, with your business profile: texts, voice notes, and photos if the model can see. The app forgets what you sent after 30 days. The posts and photos stay.
- The app must be running to write to you. A button that you press, or an idea that you send, while your computer is off is noticed when the app starts again, if that is within 24 hours. A post whose time has passed by then is not sent.
- When you move everything to a server, the phone moves along. You do not have to connect it again.
- **“Another program uses the same bot”** means that a second program listens to this bot. Make a new bot only for this app.
