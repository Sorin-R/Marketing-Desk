# Connect Pinterest

The app shows these steps in **Channels**, next to Pinterest. This page has them in one place, with the reasons.

Pinterest lets programs post only through an “app” that is registered with Pinterest. Secret keys cannot be part of open-source code, so every business asks for a free app of its own. Somebody at Pinterest looks at the request, and the answer comes by email. Pinterest does not say how long that takes.

The names below are from Pinterest's documentation of December 2026. This connection was built from that documentation and tested with a pretend Pinterest. It has not been tried with a real account yet.

## At first, only you see the pins

Pinterest starts every app with **Trial access**. Pins and boards that such an app makes are visible only to you. To show them to everyone, ask for **Standard access** afterwards: open **My apps**, press **Upgrade**, and send a short screen video that shows the sign-in and a new pin. Pinterest wants this video also when you are the only user.

## What you need first

- A **Pinterest business account** with a confirmed email address. It is free, and a personal account can become one.
- The address of a **privacy policy** on a website of yours. Pinterest checks that it opens.

## Steps

1. Open [My apps](https://developers.pinterest.com/apps/) and sign in with your business account.
2. Press **Connect app** and fill in the form. The name must not contain “Pinterest”. Describe exactly what you do, for example: a program on my own computer that publishes pins of my business to my own boards, and reads how they do.
3. Ask for trial access and wait for the email.
4. Press **Manage** at your app and open **Configure**. Add the address that the guide shows under **Redirect URIs**. On your own computer, it is `http://localhost:4600/connect/pinterest`.
5. Copy the **App ID** and the **App secret key** into the guide, press **Go on**, and sign in at Pinterest.
6. Choose the board for new pins, or type a name for a new one.

To use a second board, connect Pinterest again and choose the other one. The app keeps the sign-in fresh by itself. If the app was switched off for more than 60 days, sign in again.

## What gets posted

| | |
| --- | --- |
| Pictures | up to 5, JPG or PNG, 10 MB each |
| Video | one MP4, at least 4 seconds, up to 50 MB, alone in its pin |
| Title | up to 100 characters |
| Text | up to 800 characters |
| Link | from the settings of the post. Without one, the first link in the text becomes the link of the pin |
| Board | the one you chose when you connected, or another one for a single post |
| Cover | your own for a video, or its first second |

Pictures that the app made with AI are marked as such.

**Changing later.** The title, the text and the link can change. Pinterest offers this to selected apps only, so it may refuse. Then change the pin on Pinterest.

**Numbers.** Views, reactions, comments, saves and clicks of each pin, and how many of the clicks went to your link. For the account: followers, pins and monthly views.

## When something goes wrong

| The app says | What to do |
| --- | --- |
| Pinterest has a problem on its side, while you connect | Copy the two keys once more. Pinterest gives this answer also when a key is wrong |
| Pinterest still treats your app as a trial | Ask for Standard access, see above |
| The board is no longer on Pinterest | **Channels, Connect again**, and choose another board |
| Pinterest no longer accepts the saved sign-in | **Channels, Connect again** |

## Sources

[Access tiers](https://developers.pinterest.com/docs/key-concepts/access-tiers/), [connecting an app](https://developers.pinterest.com/docs/getting-started/connect-app/), [signing in](https://developers.pinterest.com/docs/getting-started/set-up-authentication-and-authorization/), [creating pins](https://developers.pinterest.com/docs/api/v5/pins-create/)
