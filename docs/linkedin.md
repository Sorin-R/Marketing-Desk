# Connect LinkedIn

The app shows these steps in **Channels**, next to LinkedIn. This page has them in one place, with the reasons.

LinkedIn lets programs post only through an “app” that is registered with LinkedIn. Secret keys cannot be part of open-source code, so every business makes a free app of its own. There are two ways, and they need two different apps:

| | Personal profile | Company page |
| --- | --- | --- |
| Who can have it | Everybody, at once | Registered organisations, after LinkedIn has checked them |
| Posting, changing, deleting | Yes | Yes |
| Views, reactions and other numbers | No, LinkedIn does not share them with this kind of key | Yes |

LinkedIn changes its screens now and then. The names below are from LinkedIn's documentation and help pages of December 2026. This connection was built from that documentation and tested with a pretend LinkedIn. On 24 December 2026 one picture post went to a real personal profile, and the app deleted it there. Company pages, albums, videos and changing a post have not been tried with a real account yet.

## Personal profile

**What you need first**

- Your **LinkedIn profile**.
- A **LinkedIn company page** that you manage. LinkedIn wants every app to belong to one, although you post as yourself. You can create one while you make the app.
- The address of a **privacy policy** and a **square picture**, for example your logo. LinkedIn asks for both.

**1. Create the app**

1. Open [Create an app](https://www.linkedin.com/developers/apps/new).
2. Enter a name. Leave LinkedIn and Microsoft out of it.
3. In the box LinkedIn Page, enter the name or address of your company page. An app stays with its page for good.
4. Enter the address of your privacy policy, upload the picture, and press **Create app**.
5. Confirm that the page is yours: open **Settings**, press **Verify**, **Generate URL** and **Copy URL**, then open that address and approve it. Only a super admin of the page can do that, within 30 days.

**2. Switch on two products**

In your app, open **Products** and request access to both. Nobody has to check them.

| Product | Permissions | What it is for |
| --- | --- | --- |
| Share on LinkedIn | `w_member_social` | Posting, changing, deleting |
| Sign In with LinkedIn using OpenID Connect | `openid`, `profile` | Knowing whose profile it is |

**3. Make the key**

1. Sign in to LinkedIn in your browser with the profile you want to post to.
2. Open the [token generator](https://www.linkedin.com/developers/tools/oauth/token-generator) and choose your app. If it asks for the OAuth flow, take **3-legged**.
3. Tick `openid`, `profile` and `w_member_social`, continue, and allow it.
4. Press **Copy token**, paste it into the app and press **Check and connect**.

## Company page

**What you need first**

- A **registered organisation** with its legal name and address. LinkedIn takes no private persons here.
- A **website** of the organisation with a **privacy policy**.
- An **email address at the organisation**. LinkedIn checks it, and refuses private ones.
- Your **LinkedIn company page**, with you as its super admin.

**Steps**

1. Create an app as described above. Make a new one, also if you have one for your profile: LinkedIn gives this access only to an app that has nothing else. Leave “Linked” and “In” out of its name.
2. In the app, open **Products** and request access to the **Community Management API**.
3. LinkedIn shows a form with questions. Fill it in within 21 days. If LinkedIn asks for more, it writes to your business address, and you have 21 days again. LinkedIn says that a check can take up to 30 working days.
4. When it says yes, make the key with the [token generator](https://www.linkedin.com/developers/tools/oauth/token-generator). Tick `rw_organization_admin`, `w_organization_social` and `r_organization_social`.
5. Paste it into the app. If you manage several pages, also type the name of the one you want.

LinkedIn first gives a trial access: 100 requests a day for each person, for up to 12 months. One post with a picture needs about four. For the full access, LinkedIn wants to see a recording of the app at work.

Until LinkedIn says yes, you can post to the page by hand.

## The key ends after 60 days

LinkedIn gives keys that renew themselves only to a few partners. So the app reminds you on the Home page two weeks before the end. Then make a new key as above, and press **Connect again** under Channels. That takes a minute, and planned posts stay as they are.

## What gets posted

| | |
| --- | --- |
| Text | up to 3,000 characters. Links can be clicked, but LinkedIn makes no preview card for posts from programs |
| Hashtags | work as usual |
| Pictures | up to 20, JPG, PNG or GIF, 10 MB and 36 million pixels each |
| Video | one MP4, from 3 seconds, up to 50 MB, alone in its post, with a cover and English subtitles if you like |
| PDF | one file instead of pictures, up to 50 MB and 300 pages |
| Poll | two to four answers, in a post without files |

**Mentions.** An @name stays plain text.

**Changing later.** Only the text can change. Pictures and videos stay.

**Numbers.** For a company page, the app shows views, viewers, reactions, comments, reposts and clicks of each post, and its followers. For a personal profile, type them in with **Enter the numbers** on the Posts page.

## When something goes wrong

| The app says | What to do |
| --- | --- |
| LinkedIn does not accept this key | Copy all of it again, it is very long. Or make a new one |
| This key may not post | Make a new key and tick `w_member_social`, for a page `w_organization_social`. If you cannot tick it, the product is still missing in your app |
| This key does not say whose profile it is for | Make a new key and tick `openid` and `profile` too |
| This key cannot see your company pages | The key is from the app for your profile, or a permission was not ticked |
| LinkedIn no longer accepts the saved key | It has run out. Make a new one, then **Channels, Connect again** |
| LinkedIn says that the same post is online already | LinkedIn refuses the same post twice. Change the text a little |
| The limited number of requests is used up | The app tries again after midnight (UTC) by itself |

## Sources

[Posts](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api), [Share on LinkedIn](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin), [getting access](https://learn.microsoft.com/en-us/linkedin/shared/authentication/getting-access), [token generator](https://learn.microsoft.com/en-us/linkedin/shared/authentication/developer-portal-tools), [review for company pages](https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review), [confirming an app](https://www.linkedin.com/help/linkedin/answer/a1665329)
