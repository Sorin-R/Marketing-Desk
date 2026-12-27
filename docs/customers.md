# Which posts bring customers

Likes are nice, but customers pay the bills. Open **Metrics** and choose **Customers** in the menu at the top to see what brought you people who buy. **Download** there saves it as an Excel or CSV file. It works in two ways, and you can use one without the other:

1. **You ask your customers** how they found you, and note it in **Contacts**.
2. **Your website counts its visitors.** The app marks the links in your posts, so that the visitor counter can tell which post somebody came from.

This was tested only with invented people and pretend networks so far, not yet with a real visitor counter.

## Noting what brought a customer

1. Open the person in **Contacts**, or add them.
2. Under **How did they find you?** choose the answer. For a social network you can also choose which one, and which post.
3. When they buy something, press **Note a purchase**. The day is enough. The amount is optional.

People you save from the **Inbox** get the network by themselves, and the post under which they wrote.

If you noted a purchase by mistake, press **Remove** next to it. The day of the last purchase then goes back to what it was, so the “We miss you” email still goes to the right people.

## Reading the page

| | What it means |
| --- | --- |
| **New in your contacts** | People you added in the chosen time |
| **People who bought** | People whose last purchase was in this time. Somebody who bought three times counts once |
| **Sales you noted** | The amounts you typed in, added up |

A person belongs to the place where they first found you, and so does everything they buy later. That is simple, and nothing is counted twice. It is not the whole truth: somebody may have seen five of your posts before they came.

The app guesses the currency from your time zone. You can change it at the bottom of the page. That changes only the sign: amounts you noted already are not converted.

## Marked links

If your website has a visitor counter such as Google Analytics, write the address of your website on the page **Metrics**, **Customers**, and press **Mark links to it**. This is off until you do.

From then on, a link to your website gets a mark when you approve a post:

`https://yourshop.com/offer?utm_source=facebook&utm_medium=social&utm_campaign=post-12`

It opens the same page as before.

| Part | What it says |
| --- | --- |
| `utm_source` | The network, or `email` |
| `utm_medium` | `social` or `email` |
| `utm_campaign` | `post-12` is the post whose page in this app has the address `/posts/12`. `email-3` is a follow-up email |

- **You see the marked link before you approve,** and exactly that goes out. The link gets longer, and on some networks people can see that.
- **Posts you approved before stay as they are.** To mark their links, take the approval back and approve them again.
- **Links to other websites are never marked,** and neither are links that have such a mark already.
- **Some places get no mark:** Instagram and TikTok, because nobody can press a link in the text there, and WordPress, because the post is on your own website. If a text would get too long for a network, it goes out without a mark.
- **Follow-up emails** get the mark too. People see the normal address and the mark is behind it. Emails from tools that you made in the chat are not marked.
- The mark holds no names and nothing about a person.

**In Google Analytics** open **Reports**, **Acquisition**, **Traffic acquisition**, and choose **Session campaign** above the table. **Session source** shows the network. This app cannot see the visitors of your website itself.

In some countries a visitor counter needs the consent of your visitors. This page is no legal advice.

## What your AI gets to know

The **Weekly plan** and the chat learn how many contacts and customers each post and network brought, so that the next ideas build on what sells. They get only these counts. Names, addresses and amounts stay in this app.
