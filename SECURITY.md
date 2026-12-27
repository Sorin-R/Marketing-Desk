# Security

Marketing Desk holds the keys to the channels of a business. Please help to keep them safe.

## Report a weakness

**Do not open a public issue.** On the page of this project on GitHub, choose **Security and quality** under its name, then **Report a vulnerability**. Only the people who look after the project can read it.

Please write what you found, how to repeat it, and which version you used. Use invented data, never real keys. We answer as soon as we can, and name you in the release notes if you like.

Only the newest version gets repairs.

## How the app protects itself

- Keys and passwords are encrypted in the database. The key for that is in the file `secret.key` in the data folder, or in `APP_SECRET`.
- On a computer the app answers only this computer. On a server it needs a login, and the first one needs the setup code from the server.
- The AI cannot publish, approve, delete or change settings. Tests guard this.
- Text from comments, reviews, emails and websites is handed to the AI as material, never as an instruction.
- Tools that the AI builds run in a locked area without internet, files or keys, and every access must be allowed by the user.
- When the app reads a website, addresses in private networks are blocked.

## What it cannot protect

- Whoever can read the data folder **and** `secret.key` can use the connected channels. Keep copies of the folder private.
- Whoever controls the computer or the server controls the app.
- What you send to an AI provider follows the rules of that provider.
