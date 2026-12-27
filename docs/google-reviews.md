# Connect your Google Business Profile

The app shows these steps in **Channels**, next to Google Business Profile. This page has them in one place, with the reasons.

This brings your **Google reviews** into the Inbox, where you answer them. It also publishes posts on your profile in Google Search and Maps. It is free. Google looks at each request first, and writes that this takes up to 14 days.

The names below are from Google's documentation of December 2026. This connection was built from that documentation and tested with a pretend Google. It has not been tried with a real business profile yet.

## What you need first

- A **Google Business Profile** that is verified and at least 60 days old, with the address of your website in it.
- The **Google account** that is an owner or a manager of this profile.

## Steps

1. **Get two keys.** If you connected YouTube here with the same Google account, use that project and its keys again. Otherwise open the [Personal mode](https://console.cloud.google.com/auth/overview/personal) of Google with the account of your business profile, name the project, choose **Desktop app**, leave the box **Use this client for an AI-powered agent** empty if there is one, read and tick Google's terms, and press **Continue**. Copy the **Client ID** and the **Client secret** before you close that window: Google shows the whole secret only this once.
2. **Ask for permission.** On the [page of your project](https://console.cloud.google.com/home/dashboard), copy the **project number**. It has only digits, and it is not the project ID. Open [Google's form](https://support.google.com/business/contact/api_default), choose **Application for Basic API Access**, and fill it in. The email address has to be an owner or a manager of the profile. The form asks whether the profile has been verified for 60 days: if not, wait with the form until then. To the question whether your project is on a list of allowed projects already, the answer is **No**. Then wait for Google's email.
3. **Switch on three services,** after Google has said yes. Google shows the first one only then.
   - [Google My Business API](https://console.cloud.google.com/apis/library/mybusiness.googleapis.com): reviews and posts
   - [My Business Account Management API](https://console.cloud.google.com/apis/library/mybusinessaccountmanagement.googleapis.com): which profiles your account looks after
   - [My Business Business Information API](https://console.cloud.google.com/apis/library/mybusinessbusinessinformation.googleapis.com): the name of the business and its places
4. **Sign in.** Copy the two keys into the guide, press **Go on**, sign in at Google, and choose the business. For a second place, press **Connect** once more.

**How to see whether Google has said yes.** In your project at Google, look at the quotas of these services. 0 requests a minute means not yet, 300 means yes.

## Reviews in the Inbox

- The app reads the reviews of the last 12 months every 15 minutes while it is running, at most 200. When you connect, those of the last 90 days wait for an answer. Older ones stand under **Done**.
- **You answer, never the app.** Your AI can suggest an answer. The app sends only what you send yourself.
- **Each review has one answer.** If you write a new one, it takes the place of the old one.
- **Google looks at each answer** before people see it. Google writes that this usually takes up to 10 minutes, and sometimes up to 30 days. If Google refuses one, the review waits again, and the Inbox shows the reason that Google gives, for example advertising or personal details.
- If somebody changes a review after your answer, it waits again.
- Google lets programs keep reviews for 30 days without looking again. If the app cannot reach Google for that long, it deletes them. They come back when it can read them again.

An answer can have up to 1,000 characters.

## What gets posted

| | |
| --- | --- |
| Text | up to 1,500 characters. The first link also becomes a **Learn more** button |
| Pictures | one, JPG or PNG, up to 5 MB. Google takes it only from a web address, so a **Facebook Page** has to be connected too. The app puts the picture there first, where nobody sees it |
| Kind of post | news, an event with dates, or an offer with dates, voucher code and conditions |
| Button | learn more, book, order, buy, sign up, call, or none |
| Not possible | videos |

Google may remove posts with a phone number, an email address or the name of a social profile in the text.

**Changing and deleting later.** Both work from here. The picture stays when you change the text.

**Numbers.** Google gives programs no numbers for single posts.

## When something goes wrong

| The app says | What to do |
| --- | --- |
| Google has not given your project permission yet | Step 2. Wait for Google's email. If it said yes already, check that the project number in the form was the one of this project |
| … is not switched on in your Google project | Step 3. Then wait a few minutes |
| This Google account looks after no business profile | Sign in with the account that you use at [business.google.com](https://business.google.com/) |
| Google does not show the reviews of this business to the app | The profile has to be verified. Do that at business.google.com |
| Google does not allow this | The account needs to be an owner or a manager of the profile |
| Google no longer accepts the saved sign-in | **Channels, Connect again** |

## Sources

[What Google asks for first](https://developers.google.com/my-business/content/prereqs), [reviews](https://developers.google.com/my-business/content/review-data), [answers](https://developers.google.com/my-business/reference/rest/v4/accounts.locations.reviews/updateReply), [posts](https://developers.google.com/my-business/content/posts-data), [rules for programs](https://developers.google.com/my-business/content/policies), [how Google checks answers](https://support.google.com/business/answer/3474050), [rules for posts](https://support.google.com/business/answer/7213077), [Personal mode](https://support.google.com/cloud/answer/15544987)
