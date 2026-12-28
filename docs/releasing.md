# Publish a version

For the people who look after the project.

## A new version

1. Choose the number. Small repairs: `0.1.1`. New features: `0.2.0`.
2. Write it into `package.json`, `package-lock.json` (`npm install --package-lock-only`) and `src/shared/app.ts`.
3. Write into [CHANGELOG.md](../CHANGELOG.md) what changes for the people who use the app.
4. Run `npm run check` and look at `npm run demo`.
5. Send it to GitHub and wait until the page **Actions** shows green.
6. Make the tag, with the same number:

   ```sh
   git tag v0.1.1
   git push origin v0.1.1
   ```

7. After about ten minutes there is a **draft** on the page **Releases**, with the package for Windows, the one for servers, and a list of checksums. Download the Windows package once and start it.
8. Put the lines from the change list into the text, and press **Publish release**. From this moment, every installed app offers this version to its owner and shows this text. The names of the files must stay as they are, because the update looks for them.

## Settings of the repository

Set these once, on the page **Settings** of the repository:

| In the list on the left | What |
| --- | --- |
| **General** | Under **Social preview**, press **Edit** and upload [card.png](pictures/card.png) from `docs/pictures` |
| **Advanced Security**, below “Security and quality” | Press **Enable** beside **Private vulnerability reporting**, **Dependabot alerts**, **Secret Protection** and **Push protection**. Without the first one, nobody can report a weakness privately |
| **Rulesets**, below “Code, planning, and automation” | **New branch ruleset** for `main`: block force pushes and deleting. When more people work on the project, also ask for a pull request and a green check |
| **Actions**, **General** | Under **Workflow permissions**, choose read only. Under **Approval for running fork pull request workflows from contributors**, choose the strictest setting |

On the page **Issues**, open **Labels** and add `tried for real` and `network`. The report forms use them.

On the front page, press the gear beside **About** and add a sentence and topics, for example `marketing`, `social-media`, `ai`, `self-hosted`, `scheduler`, `ollama`.

## Pictures and video in the README

They show the business of `npm run demo`, in a window of 1440 by 900 points. Everything in them is invented. Never use pictures of a real business.

A README on GitHub does not play a video from the repository, so its picture is a link to `docs/video/marketing-desk.mp4`. Keep that file below 10 MB: everybody who copies the repository gets it, and old versions stay in the history.
