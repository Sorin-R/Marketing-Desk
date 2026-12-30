# The app on a server

On your computer, planned posts go out only while the computer is on. On a server they go out day and night, and you can open the app on your phone.

To approve posts on your phone you need no server. See [phone.md](phone.md).

A server (VPS) is a small rented computer in a data centre. You pay for it every month, and nobody but you uses it.

## What you need

| | |
|---|---|
| **A server** | Linux, best with Ubuntu 24.04, at least 2 GB of memory and 20 GB of space. Choose an empty one without a ready-made website on it |
| **A web address** | For example `desk.your-website.com`. If you already have a website, this costs nothing extra |
| **The app for servers** | The file `marketing-desk-VERSION-server.tar.gz` from the page [Releases](../../../releases) |

After you rent the server, its company shows you a **number** such as `203.0.113.7` and a **password** for the user `root`.

## 1. Give the server its address

Open the page of the company where you bought your web address, and look for **DNS**. Add a record:

| Type | Name | Value |
|---|---|---|
| `A` | `desk` | the number of your server |

Leave everything else there as it is, because your website and your email need it. It can take an hour until the new address works.

## 2. Copy the app to the server

On Windows, open **PowerShell** in the folder with the file. Replace `203.0.113.7` by your number and `VERSION` by the one in the file name:

```powershell
scp marketing-desk-VERSION-server.tar.gz root@203.0.113.7:
```

The first time, it asks whether you trust the server: type `yes`. Then enter the password. You do not see it while you type.

## 3. Install it

Sign in to the server:

```powershell
ssh root@203.0.113.7
```

There, copy these lines one after another:

```sh
mkdir -p marketing-desk
tar xzf marketing-desk-*-server.tar.gz -C marketing-desk --strip-components=1
cd marketing-desk
sh deploy/install.sh
```

It asks for your address, and for a yes before it installs Docker. After a few minutes it shows a **setup code**.

## 4. Create your login there

Open `https://desk.your-website.com`, type the setup code, and choose a name and a password. The encrypted connection (https) is set up by itself.

If the page does not open, the company of your server may have a firewall. Allow the ports 80 and 443 there.

## 5. Move everything

1. On the **server** open **Settings → Your computer** and press **Show a code**.
2. On your **computer** open **Settings → Your server**. Type the address and the code.
3. Type your password and press **Move everything**.

You can go on working while the pictures are copied. Then the app stops for a moment, copies the rest, and the server takes over. It tries out every channel at once and says if one does not work from there.

### What to know

- **All your businesses move together**, each with its own channels, posts and contacts.
- **Only one works at a time.** The copy on your computer rests, so nothing goes out twice. If the connection breaks at the last step, the computer waits until the server has said whether it took over.
- **Keys travel locked.** Passwords and keys are encrypted with a key that belongs to this one move, inside the encrypted connection. Your login does not travel: each side has its own.
- **Tools** move too. Tools that you had installed on the server before come along with their data.
- **AI on your computer**, for example with Ollama, cannot be reached from the server. Add another model there.
- **The photo and video editor** must be connected again, because each of its keys works with one web address only. [The photo and video editor](editor.md) explains it at the end.
- **The sign-up form** for your emails works only while the app runs on the server. On your computer, nobody could open it.
- **Links to stop emails** work from the server, because it has a web address. Letters from a computer cannot have them.
- A post that you deleted a channel from before the move cannot be joined with that channel again when you connect it anew.

## Bring everything back

Open the app on your computer and press **Bring everything back**. The server stops first, then your computer goes on with whatever happened in between, and then the server deletes its copy. Keep the server for a few more weeks if you sent emails from it, because the links in them lead there. Your computer asks it every hour who pressed one.

If you have a new computer: install the app, connect the server in **Settings → Your server**, and press **Bring everything here**.

If the server is gone for good, open the app on your computer, then **My server is gone for good**. The old copy does not know what happened since the move, so publishing stays stopped until you have looked through your planned posts.

## Update the app on the server

Update the server **before** your computer. Open the app on the server, then **Settings**, **Updates**, and press **Update and restart**. The app keeps working while the server prepares the new version, which can take ten minutes on a small one. It needs about 1.5 GB of free space.

The app itself cannot change your server. It leaves a question in the folder `updates`, and a small helper of the server, `deploy/update.sh`, does the rest. `deploy/install.sh` sets it up. To see what it did, enter `journalctl -u marketing-desk-update`. To remove it, enter `systemctl disable --now marketing-desk-update.path` and delete the file `updates/said/ready`.

### By hand

You need this once to get the button, if your server has version 0.1.1 or older. Copy the new file there as in step 2, then:

```sh
tar xzf marketing-desk-*-server.tar.gz -C marketing-desk --strip-components=1
cd marketing-desk
sh deploy/install.sh
```

Delete the file of the old version first, if both are there: `rm marketing-desk-OLD-server.tar.gz`. Your data and your address stay.

## Make a backup

```sh
cd marketing-desk
docker compose stop app
docker compose cp app:/data ./backup
docker compose start app
```

The folder contains the key to all your passwords, so keep it private.
