# Network list

Every network the app should support, sorted by country and by type, with its theme, and graded by how posting can work.

| Grade | Meaning | What the user experiences |
|---|---|---|
| **A** | Open official API | Connect with your own account or token, then posts go out automatically |
| **B** | Official API with approval | Automatic, but the platform must first approve the app, the account or the business |
| **C** | Official API that costs money | Automatic, billed by the platform |
| **D** | No usable posting API | Assisted posting: the app prepares text and media and opens the network, and you press Publish |

**How sure this is.** Rows marked ✔ were checked online on 23 December 2026 (sources at the end). All other grades come from general knowledge and must be confirmed in the platform's own documentation before its connector is built. Platforms change these rules often. "API not checked yet" means that the network was added on 24 December 2026 and is used by hand until somebody looks for an official way to post. It says nothing about whether there is one.

**Wave** is the build order: 1 = first release, 2 = big networks, 3 = regional and specialist. Grade D networks all arrive together in wave 1, because assisted posting is one feature that serves all of them.

**In the app** you can also filter by what you send (posts, messages, products and ads) and by what a network is best for (short texts, long articles, pictures, video, music and sound). "Best for" is a judgement from general knowledge. A network may take other things too.

## Worldwide

### Social networks

| Network | Theme | Grade | Wave | Notes |
|---|---|---|---|---|
| Facebook Pages | All topics | B | 2 | Review is needed to serve other people's pages |
| Facebook Groups | All topics | D ✔ | 1 | Meta removed the Groups API in April 2024 |
| Instagram | Lifestyle | B ✔ | 2 | Business and Creator accounts. Your own account needs only standard access. Pictures must sit at a public web address, so the app hands them over through your Facebook Page |
| Instagram (personal) | Lifestyle | D | 1 | No posting API for personal accounts |
| Threads | All topics | B ✔ | 2 | 500 characters, 250 posts per 24 hours. Your own profile needs no review. Pictures must sit at a public web address, so the app hands them over through your Facebook Page |
| X | All topics | C ✔ | 2 | $0.015 per post, $0.20 per post containing a link. Built, not yet tried with a real account |
| Snapchat (Public Profile) | Entertainment | B | 3 | Appears to need allowlisting |
| Lemon8 | Lifestyle | D | 1 | |
| BeReal | Lifestyle | D | 1 | |
| Tumblr | Fandom and hobbies | A | 2 | |
| Truth Social | News and politics | D | 1 | |
| Gab | News and politics | D | 1 | |
| Gettr | News and politics | D | 1 | |
| Minds | All topics | D | 1 | |
| MeWe | All topics | B | 3 | |
| Bluesky | All topics | A | 1 | |
| Mastodon | All topics | A | 1 | One connector covers thousands of servers |
| Friendica | All topics | A | 3 | |
| Misskey, Sharkey and Misskey.io | All topics | A | 3 | Large in Japan |
| Nostr | All topics | A | 2 | |
| Farcaster | Crypto and Web3 | C | 3 | |
| Vero | All topics | D | 1 | API not checked yet |
| UpScrolled | All topics | D | 1 | API not checked yet |
| SpaceHey | All topics | D | 1 | Profiles, blogs and bulletins in the old Myspace style. API not checked yet |
| 9GAG | Humour | D | 1 | Funny pictures and videos. API not checked yet |
| Parler | News and politics | D | 1 | API not checked yet |
| Diaspora | All topics | D | 1 | Many servers. The link opens one of them. API not checked yet |
| Steam Community | Games | D | 1 | Game makers post news on the page of their game. API not checked yet |
| Strava | Sports and fitness | D | 1 | Businesses can open a club. API not checked yet |
| Letterboxd | Film and TV | D | 1 | Reviews and lists. API not checked yet |
| AniList | Anime and manga | D | 1 | Reviews, forum and short posts. API not checked yet |
| Goodreads | Books and writing | D | 1 | Reviews and groups. Authors have their own pages. API not checked yet |
| Roblox | Games | D | 1 | Many users are children, so strict rules apply to adverts. API not checked yet |

### Video

| Network | Theme | Grade | Wave | Notes |
|---|---|---|---|---|
| YouTube (video and Shorts) | Entertainment | B ✔ | 2 | Only videos. 100 uploads a day. Since November 2026, no audit is needed for public videos. Built, one video sent to a real channel and deleted again |
| YouTube community posts | Entertainment | D | 1 | |
| TikTok | Entertainment | B ✔ | 2 | Only videos, into the owner's inbox. Straight onto the profile: private posts only until audited, and TikTok turns down apps for own accounts. Built, not yet tried with a real account |
| Clapper | Entertainment | D | 1 | |
| PeerTube | Entertainment | A | 3 | |
| Vimeo | Film and TV | A | 3 | |
| Dailymotion | Entertainment | A | 3 | |
| Twitch | Games | A | 3 | Chat announcements and stream details |
| Kick | Games | A | 3 | Chat messages |
| Rumble | News and politics | D | 1 | |
| Odysee | Entertainment | D | 1 | |
| Likee | Entertainment | D | 1 | Posting happens in the phone app. API not checked yet |
| Loops | Entertainment | D | 1 | Open network for short videos. API not checked yet |
| Skylight Social | Entertainment | D | 1 | Short videos for Bluesky accounts, in the phone app. API not checked yet |
| Newgrounds | Games | D | 1 | Animations, games, art and music. Some content is for adults. API not checked yet |

### Pictures and design

| Network | Theme | Grade | Wave | Notes |
|---|---|---|---|---|
| Pinterest | Lifestyle | B ✔ | 2 | Trial access first, with pins that only the owner sees, then standard access. Built, not yet tried with a real account |
| Pixelfed | Photography | A | 1 | Works through the Mastodon connector |
| Flickr | Photography | A | 3 | |
| DeviantArt | Art and design | A | 3 | |
| Dribbble | Art and design | B | 3 | |
| Behance | Art and design | D | 1 | |
| Cara | Art and design | D | 1 | For artists. Check its rules before posting AI pictures. API not checked yet |
| Are.na | Art and design | D | 1 | API not checked yet |
| YouPic | Photography | D | 1 | Photography. API not checked yet |
| ClickASnap | Photography | D | 1 | Photography. API not checked yet |
| Picsart | Art and design | D | 1 | API not checked yet |
| VSCO | Photography | D | 1 | API not checked yet |
| 500px | Photography | D | 1 | API not checked yet |

### Music and audio

| Network | Theme | Grade | Wave | Notes |
|---|---|---|---|---|
| SoundCloud | Music and audio | B | 3 | |
| Podcast apps (Spotify, Apple and others) | Music and audio | A | 3 | One RSS feed reaches them all |
| BandLab | Music and audio | D | 1 | API not checked yet |

### Blogs and articles

| Network | Theme | Grade | Wave | Notes |
|---|---|---|---|---|
| Hive and Steemit | Crypto and Web3 | A | 3 | |
| WordPress | Your own website | A | 1 | |
| Ghost | Your own website | A | 2 | |
| Blogger | All topics | A | 3 | |
| Webflow | Your own website | A | 3 | |
| Shopify blog | Your own website | A | 2 | |
| Dev.to | Technology | A | 2 | |
| Hashnode | Technology | A | 3 | |
| Medium | Books and writing | D ✔ | 1 | Medium no longer issues new API tokens |
| Substack | Books and writing | D | 1 | |
| Wattpad | Books and writing | D | 1 | Stories in chapters. API not checked yet |

### Forums and communities

| Network | Theme | Grade | Wave | Notes |
|---|---|---|---|---|
| Reddit | All topics | D ✔ | 1 | New API requests closed 31 October 2026 and access is reported to end in March 2027 |
| Quora | Knowledge and questions | D | 1 | |
| Lemmy | All topics | A | 2 | |
| Whop | Creators and courses | A | 3 | |
| Skool | Creators and courses | D | 1 | |
| Circle | Creators and courses | B | 3 | Depends on the community's plan |
| Patreon | Creators and courses | D | 1 | |
| Ko-fi | Creators and courses | D | 1 | |
| Product Hunt | Startups | D | 1 | |
| Hacker News | Technology | D | 1 | |
| Indie Hackers | Startups | D | 1 | |
| Trust Cafe | All topics | D | 1 | API not checked yet |
| Hackaday.io | Technology | D | 1 | Hardware projects. API not checked yet |
| Hackster | Technology | D | 1 | Hardware projects. API not checked yet |
| Hylo | Good causes | D | 1 | Groups with a shared purpose. API not checked yet |
| Stack Overflow | Technology | D | 1 | Programming questions only. Adverts are removed. API not checked yet |
| GitHub | Technology | D | 1 | Software projects and their discussions. API not checked yet |
| Kaggle | Technology | D | 1 | Data science. API not checked yet |
| Fandom | Fandom and hobbies | D | 1 | Wikis about films, series and games. API not checked yet |
| MyAnimeList | Anime and manga | D | 1 | Reviews, blogs, clubs and forum. API not checked yet |
| Chess.com | Chess | D | 1 | Blogs, clubs and forum. API not checked yet |
| Lichess | Chess | D | 1 | Blogs, studies and forum. API not checked yet |
| Nexus Mods | Games | D | 1 | Extensions for games. API not checked yet |
| CurseForge | Games | D | 1 | Extensions for games. API not checked yet |
| Ravelry | Knitting and crochet | D | 1 | Patterns, projects and groups. API not checked yet |

### Messaging

| Network | Theme | Grade | Wave | Notes |
|---|---|---|---|---|
| Messenger | All topics | B | 3 | Replies to people who wrote first, not broadcasts |
| WhatsApp Business | All topics | C | 2 | Opt-in contacts, approved templates, paid messages |
| WhatsApp Channels and Status | All topics | D | 1 | |
| Telegram | All topics | A | 1 | Channels and groups |
| Discord | Games | A | 1 | |
| Slack | Business and careers | A | 1 | |
| Microsoft Teams | Business and careers | A | 3 | |
| Viber | All topics | B | 3 | Strong in Eastern Europe and the Philippines |
| Signal | All topics | D | 1 | |
| Threema Broadcast | All topics | C | 3 | Switzerland, Germany, Austria |

### Work and business

| Network | Theme | Grade | Wave | Notes |
|---|---|---|---|---|
| LinkedIn (personal profile) | Business and careers | A ✔ | 2 | 3,000 characters. A free app of your own, without a check, but it must belong to a company page. No results. The key ends after 60 days |
| LinkedIn (company page) | Business and careers | B ✔ | 2 | Vetting needs a business email and a verified organisation. LinkedIn wants an app of its own for this |
| Stage 32 | Film and TV | D | 1 | Film and television. API not checked yet |
| F6S | Startups | D | 1 | Company profiles, offers and funding. API not checked yet |
| ResearchGate | Science and research | D | 1 | Researchers only. API not checked yet |
| Academia.edu | Science and research | D | 1 | Research papers. API not checked yet |

### Local business and events

| Network | Theme | Grade | Wave | Notes |
|---|---|---|---|---|
| Google Business Profile | Finding local businesses | B ✔ | 2 | Google reviews access requests within 14 days |
| Apple Business Connect | Finding local businesses | B | 3 | |
| Bing Places | Finding local businesses | D | 1 | |
| Nextdoor | Neighbourhood and city | B | 3 | |
| Yelp | Finding local businesses | D | 1 | |
| Tripadvisor | Travel | D | 1 | |
| Eventbrite | Events | A | 3 | |
| Meetup | Events | B | 3 | |
| Mobilizon | Events | D | 1 | Events. Many servers. The link opens the French one. API not checked yet |

### Shops and small ads

| Network | Theme | Grade | Wave | Notes |
|---|---|---|---|---|
| Shopify | Shopping | A | 2 | |
| WooCommerce | Shopping | A | 2 | |
| Etsy | Shopping | B | 3 | |
| eBay | Shopping | B | 3 | |
| TikTok Shop | Shopping | B | 3 | |
| OLX (several countries) | Shopping | B | 3 | |
| Facebook Marketplace | Shopping | D | 1 | |
| Craigslist | Shopping | D | 1 | |

### Email, SMS and push

These need no social network and belong to the business itself.

| Network | Theme | Grade | Wave | Notes |
|---|---|---|---|---|
| Email | Your own contacts | A | 1 | Through any SMTP server |
| Email services (Brevo, Mailchimp, Amazon SES, Listmonk and others) | Your own contacts | A | 2 | |
| SMS (Twilio, Vonage, Infobip, Africa's Talking) | Your own contacts | C | 3 | |
| Web push notifications | Your own contacts | A | 3 | |

## By country

The country is where the network is mainly used, not where its company sits. The networks in Russia and Iran stay switched off by default: businesses must check the sanctions rules that apply to them first.

| Country | Type | Network | Theme | Grade | Wave | Notes |
|---|---|---|---|---|---|---|
| Africa (several countries) | Blogs and articles | Opera News Hub | News and politics | D | 1 | |
| Africa (several countries) | Messaging | Ayoba | All topics | D | 1 | |
| Albania | Work and business | Bota Shqiptare e Biznesit | Business and careers | D | 1 | Businesses post news and offers. API not checked yet |
| Azerbaijan | Forums and communities | Sözaltı Sözlük | All topics | D | 1 | API not checked yet |
| Bangladesh | Messaging | imo (Bangladesh, Pakistan, Gulf) | All topics | D | 1 | |
| Brazil | Forums and communities | Bolhaverso | All topics | A | 3 | Runs on Lemmy. |
| Chile | Forums and communities | Feddit.cl | All topics | A | 3 | Runs on Lemmy. |
| China | Social networks | Weibo | All topics | B | 3 | |
| China | Social networks | Xiaohongshu (RedNote) | Lifestyle | D | 1 | No general posting API found for outside apps |
| China | Social networks | QQ and Qzone | All topics | D | 1 | |
| China | Social networks | Douban | Arts and culture | D | 1 | |
| China | Video | WeChat Channels and Moments | Entertainment | D | 1 | |
| China | Video | Douyin | Entertainment | B | 3 | Publishing permission is gated |
| China | Video | Kuaishou | Entertainment | B | 3 | |
| China | Video | Bilibili | Anime and manga | B | 3 | |
| China | Video | Youku | Entertainment | D | 1 | |
| China | Blogs and articles | Toutiao | News and politics | B | 3 | |
| China | Blogs and articles | Baijiahao | News and politics | B | 3 | |
| China | Blogs and articles | CSDN and Juejin | Technology | D | 1 | Developer audiences |
| China | Forums and communities | Zhihu | Knowledge and questions | D | 1 | |
| China | Forums and communities | Baidu Tieba | All topics | D | 1 | |
| China | Forums and communities | QQ Channels | All topics | D | 1 | Communities for games, anime, music and schools. API not checked yet |
| China | Messaging | WeChat Official Accounts | All topics | B ✔ | 3 | Verified business accounts only since July 2025 |
| China | Messaging | WeCom, DingTalk and Feishu | Business and careers | A | 3 | Group webhooks |
| China | Work and business | Maimai | Business and careers | D | 1 | |
| China | Local business and events | Dianping | Finding local businesses | D | 1 | Restaurants and local shops |
| Czech Republic | Music and audio | Bandzone | Music and audio | D | 1 | Bands, venues and concerts, also in Slovakia. API not checked yet |
| Finland | Social networks | IRC-Galleria | All topics | D | 1 | API not checked yet |
| Finland | Forums and communities | Suomi24 | All topics | D | 1 | |
| France | Social networks | LesRézos | All topics | D | 1 | Small, but in use. API not checked yet |
| France | Blogs and articles | Panodyssey | Books and writing | D | 1 | Also in English. API not checked yet |
| France | Local business and events | Communecter | Neighbourhood and city | D | 1 | Local organisations, projects and events. API not checked yet |
| France | Shops and small ads | Leboncoin | Shopping | D | 1 | |
| Germany | Social networks | Jodel | Neighbourhood and city | D | 1 | Local posts without names, in the phone app. API not checked yet |
| Germany | Forums and communities | Feddit.org | All topics | A | 3 | Runs on Lemmy. German and English. |
| Germany | Work and business | XING (Germany, Austria, Switzerland) | Business and careers | D | 1 | |
| Germany | Local business and events | nebenan.de | Neighbourhood and city | D | 1 | |
| Hong Kong | Forums and communities | LIHKG | All topics | D | 1 | |
| India | Social networks | ShareChat and Moj | All topics | D | 1 | |
| India | Video | Josh | Entertainment | D | 1 | |
| India | Messaging | Arattai | All topics | D | 1 | |
| Indonesia | Forums and communities | Kaskus | All topics | D | 1 | |
| Iran | Video | Aparat | Entertainment | B | 3 | |
| Iran | Messaging | Bale | All topics | A | 3 | |
| Iran | Messaging | Eitaa | All topics | B | 3 | |
| Iran | Messaging | Rubika | All topics | B | 3 | |
| Japan | Social networks | LINE VOOM | All topics | D | 1 | |
| Japan | Social networks | mixi and mixi2 | All topics | D | 1 | |
| Japan | Video | Niconico | Anime and manga | D | 1 | |
| Japan | Pictures and design | Pixiv | Anime and manga | D | 1 | |
| Japan | Blogs and articles | note | Books and writing | D | 1 | |
| Japan | Blogs and articles | Ameba | Lifestyle | D | 1 | |
| Japan | Blogs and articles | Hatena Blog | All topics | A | 3 | |
| Japan | Blogs and articles | Qiita | Technology | A | 3 | |
| Japan | Blogs and articles | Zenn | Technology | A | 3 | Publishes from a GitHub repository |
| Japan | Messaging | LINE Official Account | All topics | A | 2 | Also essential in Thailand and Taiwan. Free monthly message quota |
| Latin America (several countries) | Video | Kwai (Brazil and Latin America) | Entertainment | D | 1 | |
| Latin America (several countries) | Shops and small ads | Mercado Libre | Shopping | B | 3 | |
| Latvia | Social networks | Draugiem.lv | All topics | B | 3 | |
| Luxembourg | Social networks | Monnett | All topics | D | 1 | Used across Europe. Has business accounts. API not checked yet |
| Malaysia | Social networks | Daun | All topics | D | 1 | API not checked yet |
| Malaysia | Forums and communities | Lowyat | Technology | D | 1 | |
| Nigeria | Forums and communities | Nairaland | All topics | D | 1 | |
| Peru | Social networks | VOZ.PE | All topics | D | 1 | New and still small. API not checked yet |
| Poland | Blogs and articles | Smaker | Recipes | D | 1 | Recipes. API not checked yet |
| Poland | Forums and communities | Wykop | All topics | B | 3 | |
| Poland | Shops and small ads | Allegro | Shopping | B | 3 | |
| Portugal | Forums and communities | Tal Canal | All topics | D | 1 | API not checked yet |
| Romania | Shops and small ads | eMAG (Romania, Bulgaria, Hungary) | Shopping | B | 3 | |
| Russia | Social networks | VK | All topics | A | 2 | |
| Russia | Social networks | OK.ru | All topics | B | 3 | |
| Russia | Social networks | My World (Mail.ru) | All topics | D | 1 | API not checked yet |
| Russia | Social networks | DRIVE2 | Cars | D | 1 | Cars. Has business accounts. API not checked yet |
| Russia | Video | Rutube | Entertainment | D | 1 | |
| Russia | Video | Yappy | Entertainment | D | 1 | API not checked yet |
| Russia | Music and audio | PromoDJ | Music and audio | D | 1 | API not checked yet |
| Russia | Blogs and articles | Dzen | All topics | D | 1 | |
| Russia | Blogs and articles | LiveJournal | All topics | A | 3 | |
| Russia | Blogs and articles | vc.ru | Startups | D | 1 | |
| Russia | Blogs and articles | Habr | Technology | D | 1 | |
| Russia | Blogs and articles | MirTesen | News and politics | D | 1 | API not checked yet |
| Russia | Forums and communities | Pikabu | Humour | D | 1 | |
| Russia | Messaging | MAX | All topics | B ✔ | 3 | Bot access only for verified Russian tax residents |
| Russia | Work and business | TenChat | Business and careers | D | 1 | |
| Russia | Shops and small ads | Avito | Shopping | B | 3 | Sanctions warning applies |
| Singapore | Forums and communities | HardwareZone | Technology | D | 1 | |
| South Korea | Social networks | Naver Band | All topics | B | 3 | |
| South Korea | Social networks | KakaoStory | All topics | D | 1 | |
| South Korea | Blogs and articles | Naver Blog | All topics | D ✔ | 1 | Writing API closed in 2020 |
| South Korea | Blogs and articles | Tistory | All topics | D ✔ | 1 | Writing API closed in early 2024 |
| South Korea | Blogs and articles | Brunch | Books and writing | D | 1 | |
| South Korea | Forums and communities | Naver Cafe | All topics | B | 3 | |
| South Korea | Messaging | Kakao Channel | All topics | C | 3 | |
| Southeast Asia (several countries) | Shops and small ads | Shopee (Southeast Asia, Brazil) | Shopping | B | 3 | |
| Southeast Asia (several countries) | Shops and small ads | Lazada | Shopping | B | 3 | |
| Southeast Asia (several countries) | Shops and small ads | Carousell | Shopping | D | 1 | |
| Spain | Social networks | Xiuxiuejar | All topics | D | 1 | In Catalan. API not checked yet |
| Spain | Forums and communities | Menéame | News and politics | D | 1 | |
| Sweden | Forums and communities | Flashback | All topics | D | 1 | |
| Taiwan | Social networks | Plurk | All topics | A | 3 | |
| Taiwan | Blogs and articles | Pixnet | All topics | B | 3 | |
| Taiwan | Blogs and articles | Vocus | Books and writing | D | 1 | |
| Taiwan | Forums and communities | Dcard | Students | D | 1 | |
| Taiwan | Forums and communities | PTT | All topics | D | 1 | |
| Taiwan | Forums and communities | Bahamut | Games | D | 1 | Gaming |
| Thailand | Blogs and articles | Blockdit | All topics | D | 1 | |
| Thailand | Forums and communities | Pantip | All topics | D | 1 | |
| Turkey | Social networks | NSosyal | All topics | D | 1 | May accept the Mastodon connector, to be tested |
| Turkey | Forums and communities | Ekşi Sözlük | All topics | D | 1 | |
| Turkey | Forums and communities | Uludağ Sözlük | All topics | D | 1 | API not checked yet |
| Turkey | Messaging | BiP | All topics | D | 1 | |
| Turkey | Shops and small ads | Trendyol | Shopping | B | 3 | |
| United Kingdom | Work and business | The Dots | Art and design | D | 1 | Creative jobs and projects. API not checked yet |
| United Kingdom | Shops and small ads | Gumtree | Shopping | D | 1 | |
| Vietnam | Social networks | Gapo | All topics | D | 1 | |
| Vietnam | Forums and communities | Tinhte | Technology | D | 1 | |
| Vietnam | Messaging | Zalo Official Account | All topics | B ✔ | 3 | The account must be verified |

## Added on 24 December 2026

45 networks come from a Wikidata export of 877 social networks and 24 from a list of 77 popular platforms, whose other 53 were here already. A network was added when its website worked on that day, was still the network that Wikidata describes, let anybody join and publish something that others can see, and was clearly in use. Newgrounds and Stack Overflow showed only an automatic check for robots, so for these two this rests on general knowledge. Before posting an advert, check the rules of the network: many communities allow only a few or none.

## Networks to leave out

The same check left these out:

- **Closed or gone**: Triller (its address is for sale), Cloob, Renren, Bebo, NK.pl, Lokalisten, Skyrock and many more.
- **The address now shows something else**, sometimes gambling or adult pages: Mamby, Clash, Ukrainians, Whisper, Griffy.
- **Switched off for now**: Wantedly in Japan has paused everything since 13 December 2026 after a break-in. Look again later.
- **No place for posts of a business**: dating, adult content, catalogues where people only rate things, school and family networks, networks for one profession behind a check.
- **Too small or no sign of use**: for example BizzFed, Easybie, Raunde, Pingstr, Xive.
- **Could not be checked**: Blog.is in Iceland, Be Social in Bangladesh, Caxigo in Galicia, Hamz in Uganda.

Koo (India) and Taringa (Argentina) have closed. Automation that imitates a person in a browser is also left out by default, because it breaks most networks' rules and can get a business account banned.

## Sources for the ✔ rows

- Facebook Groups: [Zoho notice](https://help.zoho.com/portal/es/community/topic/the-deprecation-of-facebook-groups-in-social-for-zoho-marketing-plus), [Meta developer forum](https://developers.facebook.com/community/threads/2076398286093257/)
- Instagram: [content publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing), [overview](https://developers.facebook.com/documentation/instagram-platform/overview)
- Threads: [overview](https://developers.facebook.com/documentation/threads/overview)
- X: [official pricing](https://docs.x.com/x-api/getting-started/pricing)
- LinkedIn: [app review](https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review), [increasing access](https://learn.microsoft.com/en-us/linkedin/marketing/increasing-access)
- YouTube: [videos.insert](https://developers.google.com/youtube/v3/docs/videos/insert)
- TikTok: [direct post](https://developers.tiktok.com/doc/content-posting-api-reference-direct-post), [sharing guidelines](https://developers.tiktok.com/doc/content-sharing-guidelines)
- Reddit, news reports only, not Reddit's own post: [TechRepublic](https://www.techrepublic.com/article/news-reddit-rss-public-api-shutdown/), [CPO Magazine](https://www.cpomagazine.com/digital/reddits-2026-api-changes-what-enterprise-data-and-privacy-teams-need-to-know/)
- Medium: [help centre](https://help.medium.com/hc/en-us/articles/213480228)
- Google Business Profile: [prerequisites](https://developers.google.com/my-business/content/prereqs)
- WeChat: [publishing guide](https://developers.weixin.qq.com/doc/subscription/en/guide/product/publish.html)
- Naver Blog: [Newspim report, 2020](https://newspim.com/news/view/20200413000737)
- Tistory, one blog article only: [Brunch](https://brunch.co.kr/@ainote/287)
- Zalo: [Infobip documentation](https://infobip.com/docs/zalo)
- MAX: [Green API guide](https://green-api.com/articles/kak-sozdat-bota-v-max-ot-registratsii-do-pervogo-soobshheniya/)
