# Contacts and follow-up emails

**Contacts** is a simple list of your customers. The app remembers who agreed to get emails, and it writes to nobody else.

On 25 December 2026 two emails went out through a real mail account: one with **Send a test to me** and one to a single contact. Both arrived in the inbox. **Welcome**, **We miss you**, larger groups and sending without asking were tested only with invented people and a pretend mail server.

## Adding people

| Way | What happens |
| --- | --- |
| **Add a person** | You type in what you know. A name, an email address or a phone number is enough |
| **Add from a file** | You choose a CSV file from Excel, Google Sheets, your till or your online shop. The app shows what it understood before it saves anything |
| **Save as contact** in the Inbox | The person who wrote a comment is saved with their name on that network and the comment. There is no email address yet, so the app cannot write to them |
| **Sign-up form** on your server | People type in their address themselves and confirm it by email |

**From a file.** In Excel choose **Save as** and the type CSV, in Google Sheets **File**, **Download**, **CSV**. One file can have up to 20,000 people and 1.8 MB. People whose email address is in your contacts already are not added twice: the app fills in what was empty, adds the groups, and keeps the later purchase. What you wrote by hand stays.

**The same person?** On Instagram and Threads a name belongs to one person, so the app recognises them. On Facebook two people can have the same name, so the app asks you.

**How did they find you?** Note it at the person, and **Metrics** shows which posts bring customers. [Which posts bring customers](customers.md) explains it.

## Regulars

The tab **Regulars** shows people who wrote at least three comments under two or more of your posts in the last 90 days. The app counts them by itself, without AI. Reviews on Google and advertising do not count.

- **Say thank you** answers their last comment, so everybody can read it. Your AI can suggest the words. It sees the comments, but not the name. Nothing goes out before you press **Send it**.
- **I did it already** notes a thank-you that you said in the shop or in another way. After 90 days, the note is gone.
- **Save as contact** puts the person into the group “Regulars”. That is no permission for emails.
- **Take off the list** is for people who should not stand there.

Facebook tells only the name, so two people with the same name count as one. If a network does not say who wrote, the app cannot count.

## The sign-up form

People sign up for your emails by themselves, on your website or with a link. It needs three things: the app on a server with a web address (https), the mail account of your business in **Channels**, and your postal address there.

1. Open **Contacts**, **Sign-up form**, and look at the words. Your AI can write them in another language.
2. Add the address of your privacy page. In many countries it must stand on such a form.
3. Press **Open the form**. Copy the link for your profiles, or the code for your website.

**What happens then:**

1. Somebody types in their address and presses the button.
2. They get one email with a link. The page says the same to everybody, so nobody can find out who is on your list.
3. Behind the link they press **one more button**. Only then they are in your contacts, in the group that you chose. Mail programs that open links by themselves confirm nothing.
4. If your welcome email is switched on, it is due for them like for everybody who joins.

With each person, the app keeps the sentence they agreed to and both times, so that you can prove it later. It does not keep internet addresses. Whoever does not confirm within seven days is deleted. Somebody who once wanted no more emails and now signs up and confirms gets them again.

**Against misuse:** one address gets at most one such email a day and three in a week. One connection can send ten forms in an hour, and the app sends at most 200 of these emails a day. They count separately from your other emails.

**Close the form** takes it off the web. The link and the code stay the same when you open it again.

## Permission

| | What it means |
| --- | --- |
| **May get emails** | You said that this person agreed, and how. The app keeps the day |
| **No permission yet** | The app does not write to this person |
| **Wants no emails** | This person asked for no more. That counts more than any earlier yes, it stays when you add the person from a file again, and it stays when you delete the contact |

Tick “agreed” only if it is true. In many countries it is forbidden to send advertising to people who did not agree, and you may have to prove how they did. This page is no legal advice.

A yes belongs to one email address. If you change the address, the yes counts from that day, and the app asks you to say how the person agreed.

## Follow-up emails

| Email | Who gets it |
| --- | --- |
| **Welcome** | People who joined your list, at once or some days later. People from a file are left out, unless you say that they joined just now |
| **We miss you** | People whose last purchase was some time ago, for example 60 days. Each person gets it once, and again only after another purchase. Press **Note a purchase** at a person, or bring the days in from a file |
| **One email to a group** | Everybody who agreed, or one group, one time |

1. Write the email, or let your AI write it. `{{name}}` becomes the name of each person. If the app knows no name, it leaves it out cleanly.
2. Save it. Nothing is sent yet.
3. When somebody is due, the page **Home** tells you. You see who gets the email and exactly what the first person gets. You can leave people out.
4. Press **Send to … people** and confirm. If the list or the text changed in the meantime, the app shows it to you again instead of sending.

**Send a test to me** sends the email to your own address.

**Without asking you.** You can allow a welcome or a “we miss you” email to go out by itself. This is off until you switch it on. The app then sends it only between 8:00 and 20:00, and only the text that you approved. If you change it, or if more than 20 people are due at once, the app asks you again.

**Stopping.** **Stop sending** keeps back everything that has not left yet. **Stop all publishing** at the top holds emails too. If somebody takes back their yes, gets another address or is deleted while an email waits, it is not sent.

## What you need for sending

Connect the mail account of your business in **Channels**, **Email**. You can leave the recipients there empty. The app sends slowly and at most 300 emails in 24 hours. You can change that number at the bottom of the page, if your mail provider allows more.

Every email ends with your postal address and a way to stop:

- **On your own computer** it says: reply with “unsubscribe”. When you get such a reply, open the person and press **Wants no more emails**.
- **On a server with a web address** it has a link. Who presses it gets no more emails from this app.

## Where the data is

Contacts stay in the database of this app. Your AI never gets names, addresses or notes. When it writes an email, it gets your business profile, the name of the group and your wish. **Download all contacts** gives you everything as a file. **Delete** removes a person, and their name and address also disappear from the list of sent emails. Two things are kept: a wish for no more emails, and on a server the address behind the link to stop, so that this link goes on working.

## If something does not work

| What you see | What to do |
| --- | --- |
| This is an Excel file | Save it as CSV first |
| Strange letters in the names | Save the file as “CSV UTF-8” |
| No mail account can send the email (sign-up form) | Connect the mail account in **Channels** again. The people wait, and get their email afterwards |
| Nobody can get this yet | Nobody in this group agreed to emails, or the email address is missing |
| Your emails are held up | The mail account has a problem, and the page says which. The app tries again by itself |
| The mail server refused this address | The address is wrong or no longer exists. Correct it at the person, and they can get the email again |
| Perhaps sent | The connection broke while sending. The app does not send it again, so that nobody gets it twice |
