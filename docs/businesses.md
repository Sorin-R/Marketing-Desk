# Several businesses

One app can look after as many businesses as you like. The menu at the top left shows whose data is on the screen. There you switch, or press **Add a business**. On a phone it is at the top of every page.

All businesses work at the same time. While you look at one, the planned posts of the others still go out. A dot in the menu tells you that another business needs you, for example because a post waits for your approval.

## What belongs to one business only

- The Business page with name, website, logo and colours
- Channels, with their logins and keys
- Posts, calendar, weekly plan and pictures
- Inbox, contacts, emails, sales, and the list of people who get no email
- Metrics, competitors, chats, tools and activity
- Settings such as time zone, the check of facts, and **Stop publishing**
- Your phone: each business needs a Telegram bot of its own, so you always see whose post you approve
- The photo and video editor: each business has its own key and its own drafts. You may paste the same key in several businesses

A new business starts empty. Nothing is copied into it.

## What all businesses share

- **AI models**, with their keys and monthly limits. **Settings → AI models** shows how much each business used this month.
- **Your login**
- **Your server**, if you have one. **Move everything** moves all businesses together.

## Delete a business

Open its **Business** page and go to the end. The app shows what is deleted and asks for your password. The other businesses do not change. Posts that are already published stay online, so delete them on the **Posts** page first if they should go. This cannot be undone.

## Where the data is

Each business has its own folder with its own database and pictures. So a mistake in one place cannot show or publish something of another business.

| In your data folder | What it is |
|---|---|
| `shared.db` | Your login, your AI models, and the list of businesses |
| `businesses/…` | One folder for each business you added |
| `app.db` and `media` | The first business, if you used the app before it knew several |
| `secret.key` | Opens all saved keys and passwords |

Always back up the whole folder. The parts belong together.

If you used an older version, its data becomes your first business at the first start. An older version of the app cannot open the folder afterwards, so make a copy of it before you update.
