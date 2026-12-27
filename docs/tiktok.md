# Connect TikTok

The app shows these steps in **Channels**, next to TikTok. This page has them in one place, with the reasons.

TikTok lets programs send videos only through an “app” that is registered with TikTok. For your own account, a test version of it, a **sandbox**, is enough, and nobody has to check that one. Plan about 20 minutes.

The names below are from TikTok's documentation of December 2026. This connection was built from that documentation and tested with a pretend TikTok. It has not been tried with a real account yet.

## Two ways

| | Into your TikTok inbox | Straight onto your profile |
| --- | --- | --- |
| What happens | The video waits in your TikTok inbox. You paste the text and post it in the TikTok app | The app posts the video with its text |
| Who sees it | You choose in the TikTok app | Only you, until TikTok has checked your app. Your account has to be private too |
| Limit | 5 waiting videos in 24 hours | TikTok's daily limit for your account |

Choose the inbox first. TikTok's [rules](https://developers.tiktok.com/docs/en/content-sharing-guidelines) say no to apps that somebody uses only for the accounts they manage, so do not count on passing the check for the second way.

TikTok does not write anywhere whether everyone can see a video that a sandbox put into your inbox. You will find out with the first one.

## Steps

1. Open [Manage apps](https://developers.tiktok.com/apps/) and sign in, or make a developer account.
2. Press **Connect an app** and choose who owns it.
3. On the page of the app, move the switch beside its name to **Sandbox**, press **Create Sandbox**, enter a name and confirm.
4. Fill in **App details**, and choose **Desktop** as the platform.
5. Press **Add products** and add **Login Kit** and **Content Posting API**. For the second way, also switch on Direct Post there.
6. At Login Kit, enter the address that the guide shows as the **Redirect URI** for Desktop. On your own computer, it is `http://127.0.0.1:4600/connect/tiktok`.
7. Under **Scopes**, these have to be in the list:

   | Permission | What it is for |
   | --- | --- |
   | `user.info.basic` | Knowing whose account it is |
   | `video.upload` | Videos into the inbox |
   | `video.publish` | Videos straight onto the profile |
   | `user.info.stats`, `video.list` | Numbers of the account and of the videos |

8. Press **Apply changes**. Then open **Sandbox settings**, and under Target users add the TikTok account you want to post to. TikTok says that this can take an hour.
9. Copy the **Client key** and the **Client secret** of the sandbox into the guide, press **Go on**, and sign in at TikTok.
10. Choose one of the two ways. For the second one, TikTok wants you to decide who can see the videos, whether people may comment or reuse them, and whether they advertise something.

The app keeps the sign-in fresh by itself. TikTok ends it after a year, and the app reminds you two weeks before.

## What gets posted

| | |
| --- | --- |
| Video | one MP4, up to 50 MB, with 23 to 60 pictures a second |
| Text | up to 2,200 characters. For the inbox, TikTok does not take the text along, so the post has a **Copy text** button |
| Settings | who can see it, a moment as the cover, comments and more, only for posts that go straight to your profile. See [what each network gets](platforms.md) |
| Not possible | Pictures and plain text |

**After posting from the inbox.** Press **I posted it** at the post. The app then finds the video on your profile by itself, as soon as everyone can see it, and reads its numbers.

**Changing and deleting** happen in the TikTok app. TikTok offers neither to programs.

**Numbers.** Views, likes, comments and shares, only for videos that everyone can see. For the account: followers, following, likes and videos.

## When something goes wrong

| The app says | What to do |
| --- | --- |
| TikTok did not give the right to post | Sign in again and leave every switch on. If TikTok did not ask about posting, `video.upload` and `video.publish` are missing under Scopes |
| Five videos already wait | Post or delete the waiting ones in the TikTok app, or try again tomorrow |
| TikTok has not checked your app | Make your TikTok account private and choose “Only you”, or choose the inbox |
| TikTok no longer accepts the saved sign-in | **Channels, Connect again** |

## Sources

[Rules for apps that post](https://developers.tiktok.com/docs/en/content-sharing-guidelines), [direct posting](https://developers.tiktok.com/docs/en/content-posting-api-reference-direct-post), [posting to the inbox](https://developers.tiktok.com/docs/en/content-posting-api-reference-upload-video), [sandbox](https://developers.tiktok.com/docs/en/add-a-sandbox), [reading videos](https://developers.tiktok.com/docs/en/tiktok-api-v2-video-query)
