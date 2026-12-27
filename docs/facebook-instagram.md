# Connect Facebook and Instagram

The app shows these steps in **Channels, Facebook Page, Connect**. This page has them in one place, with the reasons.

Meta lets programs post only through an “app” that is registered with Meta. Secret keys cannot be part of open-source code, so every business makes a free app of its own. It serves only your own Pages and accounts, and for that Meta asks for no App Review.

Meta changes its screens now and then. The names below are from Meta's documentation of December 2026.

## 1. Your Page and your Instagram account

- You need a **Facebook Page** that you manage. A personal profile is not enough.
- For Instagram you need a **Business or Creator account** that is **linked to that Page**.

## 2. Create the Meta app

1. Open [Create an app](https://developers.facebook.com/apps/creation/) and sign in with the account that manages the Page.
2. Enter a name and your email address. Meta does not allow its own names in it.
3. Tick **Manage everything on your Page** and, for Instagram, **Manage messaging and content on Instagram**.
4. Under Business, choose **I don't want to connect a business portfolio yet**.
5. Finish, and press **Go to dashboard**.

## 3. Switch on the permissions

1. Dashboard, **Customize the Manage everything on your Page use case**: add `pages_manage_posts` and `pages_read_engagement`.
2. Dashboard, **Customize the Manage messaging and content on Instagram use case**: choose **API setup with Facebook Login**, then **Add all required permissions**. An app can have only one of the two setups, and this one is needed.
3. For the Metrics page, also add `read_insights` and `pages_read_user_content` to the first one and `instagram_manage_insights` to the second. The page Competitors needs that one too. Posting works without them.
4. To delete Instagram posts from the app, also add `instagram_manage_contents` to the second one. Deleting and changing Facebook posts needs nothing extra.
5. For the Inbox, also add `pages_manage_engagement` to the first one (answering) and `instagram_manage_comments` to the second (reading and answering). Reading comments on Facebook uses `pages_read_engagement` and `pages_read_user_content` from above.

## 4. Publish the app

As long as the Meta app is not published, only people with a role in it can see its posts.

Under **App settings, Basic**, Meta wants an icon (512 to 1024 pixels), the address of your privacy page, an address with instructions for deleting data, and a category. Then open **Publish** in the menu and press **Publish**.

## 5. Copy the keys

1. **App settings, Basic**: App ID and App secret.
2. [Graph API Explorer](https://developers.facebook.com/tools/explorer/): choose your app and the user token, and add `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `business_management`, `instagram_basic` and `instagram_content_publish`. For metrics, add `read_insights`, `pages_read_user_content` and `instagram_manage_insights`. To delete Instagram posts, add `instagram_manage_contents`. For the Inbox, add `pages_manage_engagement` and `instagram_manage_comments`.
3. Press **Generate Access Token**, tick your Page and Instagram account, and copy the token.
4. Enter all three in the app and press **Find my Pages**.

The app secret and this token are used once and are not saved. The app keeps one key for each Page, encrypted. Meta gives it no end date, but it stops working when you change your Facebook password, lose your role on the Page, or remove the Meta app. The app then offers **Connect again**.

## What gets posted

| | Facebook Page | Instagram |
| --- | --- | --- |
| Text | up to 63,206 characters, with a preview of the first link | up to 2,200 characters and 30 hashtags, only together with a picture or video |
| Pictures | up to 10, JPG, PNG or GIF, 10 MB each | up to 20, JPG, 8 MB each, between 4:5 and 1.91:1 |
| Video | one MP4, on its own, up to 50 MB, as a normal video or a reel | MP4 up to 50 MB, alone as a reel or together with pictures |
| Story | one picture or video, without the text | the same |

Covers, collaborators, tagged people, the place and more are in the tab of the channel. See [what each network gets](platforms.md).

If a picture does not fit, the post editor offers **Make it fit**. This happens in your browser and costs nothing.

**How pictures reach Instagram.** Instagram accepts pictures only as public web addresses, which a home computer does not have. The app uploads the picture to your Facebook Page without publishing it, and Instagram fetches it from there. Facebook deletes such hidden pictures after about 24 hours.

**Pictures made with AI.** Instagram is told when a picture was made with AI and may show a label.

**Changing and deleting later.** Facebook lets an app change only the posts that it made itself. Instagram lets no app change a text, so there you do it yourself in the Instagram app. A key made before you added `instagram_manage_contents` cannot delete on Instagram: make a new one and press **Connect again**, in the window that says so or under **Channels**. For videos on a Facebook Page, Meta describes changing and deleting only briefly, so check the first one on Facebook.

**Comments in the Inbox.** The app reads the comments under the posts of your Page and your Instagram account, also under posts that you made elsewhere. Your answer appears in the name of the Page or the account. Instagram puts every answer under the first comment of a conversation, so the app begins it with the name of the person you answer. This app limits an answer to 2,000 characters on Facebook and 300 on Instagram, to be on the safe side. On 25 December 2026 one comment under a post of a real Page was read and answered this way. Instagram was tried only against a stand-in so far.

## When something goes wrong

| The app says | What to do |
| --- | --- |
| Meta found no Page for this key | Generate the token again and tick your Page in Facebook's window |
| Permissions are missing | Add them in the Graph API Explorer and generate a new token |
| Meta no longer accepts the saved key | Channels, **Connect again** |
| The post is online, but customers do not see it | The Meta app is not published: step 4 |
| To see views, connect again with the permission read_insights | Add the permission in the Graph API Explorer, generate a new token, and connect the same Page again |
| The key needs more permissions (in the Inbox) | A key keeps the permissions it was made with. Add the missing ones (step 3), generate a new token with all permissions of step 5, and connect the same Page again |
| Facebook shares views only for Pages with at least 100 likes | This is Facebook's rule. Likes, comments and shares are counted all the same |
| Instagram does not let this account post right now | Instagram reports the account as restricted, inactive or waiting for a confirmation. Sign in to the Instagram app with this account and do what it asks. In the app's menu, **Account Status** shows any restrictions. Then press **Try again** on the post |
| Your Meta app asks for an extra signature | App settings, Advanced: switch off **Require app secret** |
