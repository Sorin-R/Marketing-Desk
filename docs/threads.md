# Connect Threads

The app shows these steps in **Channels, Threads, Connect**. This page has them in one place, with the reasons.

Threads belongs to Meta, and Meta lets programs post only through an “app” that is registered with Meta. Secret keys cannot be part of open-source code, so every business makes a free app of its own. It posts only to your own profile, and for that Meta asks for no App Review.

Meta changes its screens now and then. The names below are from Meta's documentation and from guides of 2026.

## 1. Before you start

- A **Threads profile**. It should be public. For a private one, Meta wants your consent again every 90 days, which means a new key.
- A **Facebook account** to sign in at Meta.
- For posts with pictures: a **Facebook Page** or Instagram account that is connected to this app, see [facebook-instagram.md](facebook-instagram.md).

## 2. Create the Meta app

1. Open [Create an app](https://developers.facebook.com/apps/creation/).
2. Enter a name and your email address. Meta does not allow its own names in it.
3. Tick **Access the Threads API**.
4. Under Business, choose **I don't want to connect a business portfolio yet**.
5. Go through to the end and press **Create app**.

Make a new app, also if you have one for Facebook and Instagram. That one then stays as it is. You do not have to publish the new one.

## 3. Switch on the permissions

**Use cases**, then **Customize** next to Access the Threads API. Press **Add** next to:

| Permission | What it is for |
| --- | --- |
| `threads_basic` | Always there |
| `threads_content_publish` | Posting |
| `threads_manage_insights` | The Metrics page |
| `threads_delete` | Deleting posts from the app |
| `threads_read_replies` | Reading replies in the Inbox |
| `threads_manage_replies` | Answering them |

## 4. Invite your own profile

1. In the same place, open **Settings**. At the bottom, under User Token Generator, press **Add or Remove Threads Testers**.
2. **Add People**, **Threads Tester**, type the name of your profile, **Add**.
3. Open Threads with that profile: **Settings, Account, Website permissions, Invites**, and accept.

## 5. Copy the key

There are two ways. Meta's quick generator always hands out the same permissions, and `threads_delete` is not one of them (seen in December 2026). The Explorer lets you choose.

**The quick way: posting, results and the Inbox**

1. Sign in to Threads in the same browser, with the right profile.
2. Back in the settings of the use case, press **Generate Access Token** next to your profile. Leave everything switched on.
3. Copy the token, paste it into the app and press **Check and connect**.

If the app says that the token works for only an hour, also paste the **Threads app secret** from the same page.

**The full way: also deleting**

1. Sign in to Threads in the same browser, with the right profile.
2. Open the [Graph API Explorer](https://developers.facebook.com/tools/explorer/). Next to GET, change graph.facebook.com to **threads.net**.
3. On the right, under Meta App, choose your Threads app.
4. Press **Generate Threads Access Token**, leave everything switched on and press **Continue**. There is no list of permissions to choose from here.
5. The token is now in the field above. Press the small sign at its left: the list there must contain `threads_delete`. A warning “not you” next to your name does not matter. Copy the token. It works for one hour.
6. In your Meta app, open **Use cases, Customize, Settings** and copy the **Threads app secret** too.
7. Paste both into the app and press **Check and connect**.

The app uses the secret once to get a lasting key, and does not save it.

A key lasts 60 days. The app renews it by itself when it is about ten days old, so it only runs out if the app is not started for almost two months. If renewing does not work, the app tells you two weeks before the end, under **Channels**.

## What gets posted

| | |
| --- | --- |
| Text | up to 500 characters. An emoji counts as 3 or more. At most 5 links. The first link gets a preview if there is no picture |
| Topic | from the settings of the post. Without one, Threads turns the first hashtag into the topic |
| Pictures | up to 20, JPG or PNG, 8 MB each |
| Video | MP4, up to 50 MB, see below |
| Settings | who may answer, polls and more. See [what each network gets](platforms.md) |
| How often | at most 250 posts and 100 deletions in 24 hours |

**How pictures reach Threads.** Threads takes pictures only from a public web address, which a home computer does not have. The app uploads the picture to your Facebook Page without publishing it, and Threads fetches it from there. Facebook deletes such hidden pictures after about 24 hours.

**Videos** go the same way: the app puts the video on your Facebook Page, where nobody sees it, Threads fetches it, and the app deletes it there afterwards. This has not been tried with real accounts yet.

**Pictures made with AI.** Threads is told when a picture was made with AI, and shows a label.

**Changing and deleting later.** Threads lets no app change a post. You can do it yourself in the Threads app, but only for a short time after posting. Deleting works from the app.

**Replies in the Inbox.** The app reads the replies under your posts, also under posts that you made elsewhere, and sends your answers in the name of your profile. An answer has the same limits as a post. This was tried only against a stand-in so far, not with a real profile.

## When something goes wrong

| The app says | What to do |
| --- | --- |
| Threads does not accept this access token | Copy all of it again. If it is older than an hour, generate a new one |
| Threads did not accept the app secret | A Meta app has two secrets. Take the **Threads app secret**, not the App secret |
| This key may not post | Step 3, then generate a new key |
| The saved key was made without the permission | A key keeps the permissions it was made with. Check step 3, then make a new key the full way in step 5 and connect again |
| Threads no longer accepts the saved key | Generate a new one, then **Channels, Connect again** |
| The pictures go over your Facebook Page, and Meta no longer accepts its key | **Channels**, connect the Page again, then **Try again** on the post |

| Meta says | What to do |
| --- | --- |
| The user has not accepted the invite | Step 4, point 3. It can take a few minutes until Meta knows |
| Does not match tester profile | You are signed in to Threads with another profile. Change it, then generate the token again |
