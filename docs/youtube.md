# Connect YouTube

The app shows these steps in **Channels**, next to YouTube. This page has them in one place, with the reasons.

Google gives you two free keys of your own. Nobody has to check anything, and it takes about 10 minutes.

The names below are from Google's documentation of December 2026. This connection was built from that documentation and tested with a pretend YouTube. On 26 December 2026 it also sent one video to a real channel and deleted it again. Covers, tags, subtitles, playlists and planned times have not been tried with a real channel yet.

## What you need first

- The **Google account** of your YouTube channel.
- A **YouTube channel**.

## Steps

1. Open the [Personal mode](https://console.cloud.google.com/auth/overview/personal) of Google with the account of your channel. It is made for people who are the only user of their app. The keys work only for this account.
2. Give the project a name. When Google asks for the application type, choose **Desktop app**. If there is a box **Use this client for an AI-powered agent**, leave it empty. Read and tick Google's terms, and press **Continue**. Then Google shows a **Client ID** and a **Client secret**. Copy both before you close that window: Google shows the whole secret only this once.
3. Open [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com). Check that your new project is chosen at the top, and press **Enable**.
4. Copy the two keys into the guide, press **Go on**, and sign in at Google.
5. Answer three questions: who can see new videos, whether they are made for children, and what they are about. YouTube wants all three for every video. You can change the answers with **Connect again**.

**Why Personal mode?** In an unfinished project of the other kind, Google ends every sign-in after 7 days. If you use such a project, the app shows the date under the channel.

## What gets posted

| | |
| --- | --- |
| Video | one MP4, up to 50 MB. YouTube decides from its shape and length whether it becomes a Short |
| Title | needed, up to 100 characters |
| Description | up to 5,000 characters |
| Settings of each video | cover, tags, category, language, subtitles, playlist, who can see it, a time from which everyone can see it, paid promotion and more. See [what each network gets](platforms.md) |
| Not possible | `<` and `>` in the title or the description, plain text, pictures. YouTube offers community posts to no program |

Google allows 100 uploads a day for free. New keys no longer make videos private: Google ended that rule on 2 November 2026.

If the connection breaks during an upload, the app goes on where it stopped. It never uploads a video a second time when the first one has arrived.

**Covers.** YouTube takes covers of your own only when the phone number of the channel is confirmed. You do this once on [youtube.com/verify](https://www.youtube.com/verify). If YouTube refuses the cover, the video stays online without it, and the app tells you.

**Subtitles** need a second permission, “See, edit, and permanently delete your YouTube videos, ratings, comments and captions”. The app asks for it when you sign in. If you connected YouTube with an older version, press **Channels, Connect again** once. If Google refuses, add the permission `https://www.googleapis.com/auth/youtube.force-ssl` to your project first, at Google under [Data access](https://console.cloud.google.com/auth/scopes).

**Changing later.** The title and the description can change. The video itself stays.

**Numbers.** Views, likes and comments of each video. For the channel: subscribers, videos and all views.

## When something goes wrong

| The app says | What to do |
| --- | --- |
| Google does not accept the two keys of your app | Copy both again. If you no longer have the whole secret, make a new one in your project at Google |
| The YouTube Data API v3 is not switched on in your Google project | Step 3. Then wait a few minutes |
| This Google account has no YouTube channel yet | Create one on YouTube, then sign in again |
| The free daily amount of requests is used up | The app tries again after midnight in California by itself |
| YouTube no longer accepts the saved sign-in | **Channels, Connect again** |

## Sources

[Personal mode](https://support.google.com/cloud/answer/15544987), [sign-in for desktop apps](https://developers.google.com/identity/protocols/oauth2/native-app), [uploading](https://developers.google.com/youtube/v3/docs/videos/insert), [changes at YouTube](https://developers.google.com/youtube/v3/revision_history)
