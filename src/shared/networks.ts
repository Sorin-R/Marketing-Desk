/**
 * Every network in NETWORKS.md. A test keeps the two in step.
 *
 * grade: A open API, B needs approval, C paid, D no posting API.
 * compose: the page where a person writes a new post. {text} and {title} are filled in when the site allows it.
 */
export type Grade = "A" | "B" | "C" | "D";

/** In the order in which the app lists them: the heading, and the word beside one network. */
export const TYPES = {
  social: ["Social networks", "Social network"],
  video: ["Video", "Video"],
  pictures: ["Pictures and design", "Pictures"],
  music: ["Music and audio", "Music"],
  blog: ["Blogs and articles", "Blog"],
  forum: ["Forums and communities", "Community"],
  chat: ["Messaging", "Messaging"],
  work: ["Work and business", "Work"],
  local: ["Local business and events", "Local"],
  shop: ["Shops and small ads", "Shop"],
  direct: ["Email, SMS and push", "Direct"],
  tool: ["Made by your tools", "Tool"],
} as const;
export type NetworkType = keyof typeof TYPES;

/** What a business sends there. */
export const USES = { posts: "Posts", messages: "Messages", ads: "Products and ads" } as const;
export type Use = keyof typeof USES;

/** What a network is made for. It may take other things too. */
export const BEST = { text: "Short texts", articles: "Long articles", pictures: "Pictures", video: "Video", sound: "Music and sound" } as const;
export type Best = keyof typeof BEST;

/** Holds for every network of the type, unless its own line says something else. */
const USUAL: Record<NetworkType, [uses: string, best: string]> = {
  social: ["posts", "text pictures video"],
  video: ["posts", "video"],
  pictures: ["posts", "pictures"],
  music: ["posts", "sound"],
  blog: ["posts", "articles"],
  forum: ["posts", "text"],
  chat: ["messages", "text pictures"],
  work: ["posts", "text"],
  local: ["posts", "text pictures"],
  shop: ["ads", "text pictures"],
  direct: ["messages", "text"],
  tool: ["posts", "text"],
};

export const WORLDWIDE = "Worldwide";
export const ALL_TOPICS = "All topics";

export interface Network {
  id: string;
  name: string;
  /** Where it is mainly used, not where its company sits. */
  country: string;
  type: NetworkType;
  /** What people talk about there, in a few words. */
  theme: string;
  uses: Use[];
  best: Best[];
  grade: Grade;
  wave: 1 | 2 | 3;
  compose?: string;
  /** Usual text limit, used as a warning only. */
  limit?: number;
  /** Local rules on sanctions may apply, so the user has to switch it on. */
  restricted?: boolean;
  /** Takes product listings or replies, not posts. Not offered in the post editor. */
  notPosts?: boolean;
}

type Row = [id: string, name: string, type: NetworkType, theme: string, grade: Grade, wave: 1 | 2 | 3, compose?: string, extra?: Partial<Omit<Network, "uses" | "best">> & { uses?: string; best?: string }];

const group = (country: string, rows: Row[]): Network[] =>
  rows.map(([id, name, type, theme, grade, wave, compose, { uses = USUAL[type][0], best = USUAL[type][1], ...extra } = {}]) => ({ id, name, country, type, theme, uses: uses.split(" ") as Use[], best: best.split(" ") as Best[], grade, wave, ...(compose && { compose }), ...extra }));

const np = { notPosts: true };
const rs = { restricted: true };

export const NETWORKS: Network[] = [
  ...group("Worldwide", [
    ["facebook", "Facebook Pages", "social", "All topics", "B", 2, "https://www.facebook.com/", { limit: 63206 }],
    ["facebook-groups", "Facebook Groups", "social", "All topics", "D", 1, "https://www.facebook.com/groups/feed/", { limit: 63206 }],
    ["instagram", "Instagram", "social", "Lifestyle", "B", 2, "https://www.instagram.com/", { limit: 2200, best: "pictures video" }],
    ["instagram-personal", "Instagram (personal)", "social", "Lifestyle", "D", 1, "https://www.instagram.com/", { limit: 2200, best: "pictures video" }],
    ["threads", "Threads", "social", "All topics", "B", 2, "https://www.threads.com/intent/post?text={text}", { limit: 500 }],
    ["x", "X", "social", "All topics", "C", 2, "https://x.com/intent/post?text={text}", { limit: 280 }],
    ["snapchat", "Snapchat (Public Profile)", "social", "Entertainment", "B", 3, "https://profile.snapchat.com/", { best: "pictures video" }],
    ["lemon8", "Lemon8", "social", "Lifestyle", "D", 1, "https://www.lemon8-app.com/", { best: "pictures video" }],
    ["bereal", "BeReal", "social", "Lifestyle", "D", 1, "https://bereal.com/", { best: "pictures" }],
    ["tumblr", "Tumblr", "social", "Fandom and hobbies", "A", 2, "https://www.tumblr.com/new/text"],
    ["truth-social", "Truth Social", "social", "News and politics", "D", 1, "https://truthsocial.com/", { limit: 1000 }],
    ["gab", "Gab", "social", "News and politics", "D", 1, "https://gab.com/compose"],
    ["gettr", "Gettr", "social", "News and politics", "D", 1, "https://gettr.com/", { limit: 777 }],
    ["minds", "Minds", "social", "All topics", "D", 1, "https://www.minds.com/"],
    ["mewe", "MeWe", "social", "All topics", "B", 3, "https://mewe.com/"],
    ["bluesky", "Bluesky", "social", "All topics", "A", 1, "https://bsky.app/intent/compose?text={text}", { limit: 300 }],
    ["mastodon", "Mastodon", "social", "All topics", "A", 1, "https://mastodon.social/share?text={text}", { limit: 500, best: "text pictures" }],
    ["friendica", "Friendica", "social", "All topics", "A", 3, "https://dir.friendica.social/", { best: "text pictures" }],
    ["misskey", "Misskey, Sharkey and Misskey.io", "social", "All topics", "A", 3, "https://misskey.io/share?text={text}", { limit: 3000, best: "text pictures" }],
    ["nostr", "Nostr", "social", "All topics", "A", 2, "https://primal.net/home", { best: "text pictures" }],
    ["farcaster", "Farcaster", "social", "Crypto and Web3", "C", 3, "https://farcaster.xyz/~/compose?text={text}", { limit: 320, best: "text pictures" }],
    ["vero", "Vero", "social", "All topics", "D", 1, "https://vero.co/", { best: "pictures video" }],
    ["upscrolled", "UpScrolled", "social", "All topics", "D", 1, "https://upscrolled.com/"],
    ["spacehey", "SpaceHey", "social", "All topics", "D", 1, "https://spacehey.com/", { best: "text articles" }],
    ["9gag", "9GAG", "social", "Humour", "D", 1, "https://9gag.com/", { best: "pictures video" }],
    ["parler", "Parler", "social", "News and politics", "D", 1, "https://www.parler.com/"],
    ["diaspora", "Diaspora", "social", "All topics", "D", 1, "https://pod.geraspora.de/", { best: "text pictures" }],
    ["steam", "Steam Community", "social", "Games", "D", 1, "https://steamcommunity.com/", { best: "text pictures" }],
    ["strava", "Strava", "social", "Sports and fitness", "D", 1, "https://www.strava.com/", { best: "text pictures" }],
    ["letterboxd", "Letterboxd", "social", "Film and TV", "D", 1, "https://letterboxd.com/", { best: "text" }],
    ["anilist", "AniList", "social", "Anime and manga", "D", 1, "https://anilist.co/", { best: "text" }],
    ["goodreads", "Goodreads", "social", "Books and writing", "D", 1, "https://www.goodreads.com/", { best: "text" }],
    ["roblox", "Roblox", "social", "Games", "D", 1, "https://www.roblox.com/", { best: "text" }],
    ["youtube", "YouTube (video and Shorts)", "video", "Entertainment", "B", 2, "https://studio.youtube.com/", { limit: 5000 }],
    ["youtube-community", "YouTube community posts", "video", "Entertainment", "D", 1, "https://studio.youtube.com/", { best: "text pictures" }],
    ["tiktok", "TikTok", "video", "Entertainment", "B", 2, "https://www.tiktok.com/tiktokstudio/upload", { limit: 2200 }],
    ["clapper", "Clapper", "video", "Entertainment", "D", 1, "https://clapperapp.com/"],
    ["peertube", "PeerTube", "video", "Entertainment", "A", 3, "https://joinpeertube.org/"],
    ["vimeo", "Vimeo", "video", "Film and TV", "A", 3, "https://vimeo.com/upload"],
    ["dailymotion", "Dailymotion", "video", "Entertainment", "A", 3, "https://www.dailymotion.com/partner"],
    ["twitch", "Twitch", "video", "Games", "A", 3, "https://dashboard.twitch.tv/"],
    ["kick", "Kick", "video", "Games", "A", 3, "https://kick.com/"],
    ["rumble", "Rumble", "video", "News and politics", "D", 1, "https://rumble.com/upload.php"],
    ["odysee", "Odysee", "video", "Entertainment", "D", 1, "https://odysee.com/$/upload"],
    ["likee", "Likee", "video", "Entertainment", "D", 1, "https://likee.video/"],
    ["loops", "Loops", "video", "Entertainment", "D", 1, "https://loops.video/"],
    ["skylight", "Skylight Social", "video", "Entertainment", "D", 1, "https://skylight.social/"],
    ["newgrounds", "Newgrounds", "video", "Games", "D", 1, "https://www.newgrounds.com/", { best: "video pictures sound" }],
    ["pinterest", "Pinterest", "pictures", "Lifestyle", "B", 2, "https://www.pinterest.com/pin-creation-tool/", { limit: 500, best: "pictures video" }],
    ["pixelfed", "Pixelfed", "pictures", "Photography", "A", 1, "https://pixelfed.social/", { limit: 500 }],
    ["flickr", "Flickr", "pictures", "Photography", "A", 3, "https://www.flickr.com/photos/upload/"],
    ["deviantart", "DeviantArt", "pictures", "Art and design", "A", 3, "https://www.deviantart.com/studio"],
    ["dribbble", "Dribbble", "pictures", "Art and design", "B", 3, "https://dribbble.com/uploads/new"],
    ["behance", "Behance", "pictures", "Art and design", "D", 1, "https://www.behance.net/portfolio/editor"],
    ["cara", "Cara", "pictures", "Art and design", "D", 1, "https://cara.app/"],
    ["are-na", "Are.na", "pictures", "Art and design", "D", 1, "https://www.are.na/", { best: "pictures text" }],
    ["youpic", "YouPic", "pictures", "Photography", "D", 1, "https://youpic.com/"],
    ["clickasnap", "ClickASnap", "pictures", "Photography", "D", 1, "https://www.clickasnap.com/"],
    ["picsart", "Picsart", "pictures", "Art and design", "D", 1, "https://picsart.com/"],
    ["vsco", "VSCO", "pictures", "Photography", "D", 1, "https://www.vsco.co/"],
    ["500px", "500px", "pictures", "Photography", "D", 1, "https://500px.com/"],
    ["soundcloud", "SoundCloud", "music", "Music and audio", "B", 3, "https://soundcloud.com/upload"],
    ["podcasts", "Podcast apps (Spotify, Apple and others)", "music", "Music and audio", "A", 3, "https://creators.spotify.com/"],
    ["bandlab", "BandLab", "music", "Music and audio", "D", 1, "https://www.bandlab.com/"],
    ["hive", "Hive and Steemit", "blog", "Crypto and Web3", "A", 3, "https://peakd.com/publish"],
    ["wordpress", "WordPress", "blog", "Your own website", "A", 1, "https://wordpress.com/post"],
    ["ghost", "Ghost", "blog", "Your own website", "A", 2, "https://ghost.org/"],
    ["blogger", "Blogger", "blog", "All topics", "A", 3, "https://www.blogger.com/"],
    ["webflow", "Webflow", "blog", "Your own website", "A", 3, "https://webflow.com/dashboard"],
    ["shopify-blog", "Shopify blog", "blog", "Your own website", "A", 2, "https://admin.shopify.com/"],
    ["devto", "Dev.to", "blog", "Technology", "A", 2, "https://dev.to/new"],
    ["hashnode", "Hashnode", "blog", "Technology", "A", 3, "https://hashnode.com/draft"],
    ["medium", "Medium", "blog", "Books and writing", "D", 1, "https://medium.com/new-story"],
    ["substack", "Substack", "blog", "Books and writing", "D", 1, "https://substack.com/home"],
    ["wattpad", "Wattpad", "blog", "Books and writing", "D", 1, "https://www.wattpad.com/"],
    ["reddit", "Reddit", "forum", "All topics", "D", 1, "https://www.reddit.com/submit?type=TEXT&title={title}&text={text}", { limit: 40000, best: "text pictures video" }],
    ["quora", "Quora", "forum", "Knowledge and questions", "D", 1, "https://www.quora.com/"],
    ["lemmy", "Lemmy", "forum", "All topics", "A", 2, "https://lemmy.world/create_post", { best: "text pictures" }],
    ["whop", "Whop", "forum", "Creators and courses", "A", 3, "https://whop.com/"],
    ["skool", "Skool", "forum", "Creators and courses", "D", 1, "https://www.skool.com/"],
    ["circle", "Circle", "forum", "Creators and courses", "B", 3, "https://app.circle.so/"],
    ["patreon", "Patreon", "forum", "Creators and courses", "D", 1, "https://www.patreon.com/posts/new", { best: "text pictures video sound" }],
    ["kofi", "Ko-fi", "forum", "Creators and courses", "D", 1, "https://ko-fi.com/", { best: "text pictures" }],
    ["product-hunt", "Product Hunt", "forum", "Startups", "D", 1, "https://www.producthunt.com/posts/new", { best: "text pictures" }],
    ["hacker-news", "Hacker News", "forum", "Technology", "D", 1, "https://news.ycombinator.com/submitlink?t={title}", { limit: 80 }],
    ["indie-hackers", "Indie Hackers", "forum", "Startups", "D", 1, "https://www.indiehackers.com/new-post"],
    ["trust-cafe", "Trust Cafe", "forum", "All topics", "D", 1, "https://www.trustcafe.io/"],
    ["hackaday-io", "Hackaday.io", "forum", "Technology", "D", 1, "https://hackaday.io/", { best: "articles pictures" }],
    ["hackster", "Hackster", "forum", "Technology", "D", 1, "https://www.hackster.io/", { best: "articles pictures" }],
    ["hylo", "Hylo", "forum", "Good causes", "D", 1, "https://www.hylo.com/"],
    ["stack-overflow", "Stack Overflow", "forum", "Technology", "D", 1, "https://stackoverflow.com/questions/ask"],
    ["github", "GitHub", "forum", "Technology", "D", 1, "https://github.com/"],
    ["kaggle", "Kaggle", "forum", "Technology", "D", 1, "https://www.kaggle.com/"],
    ["fandom", "Fandom", "forum", "Fandom and hobbies", "D", 1, "https://www.fandom.com/", { best: "articles" }],
    ["myanimelist", "MyAnimeList", "forum", "Anime and manga", "D", 1, "https://myanimelist.net/"],
    ["chess", "Chess.com", "forum", "Chess", "D", 1, "https://www.chess.com/"],
    ["lichess", "Lichess", "forum", "Chess", "D", 1, "https://lichess.org/"],
    ["nexus-mods", "Nexus Mods", "forum", "Games", "D", 1, "https://www.nexusmods.com/", { best: "text pictures" }],
    ["curseforge", "CurseForge", "forum", "Games", "D", 1, "https://www.curseforge.com/", { best: "text pictures" }],
    ["ravelry", "Ravelry", "forum", "Knitting and crochet", "D", 1, "https://www.ravelry.com/", { best: "text pictures" }],
    ["messenger", "Messenger", "chat", "All topics", "B", 3, undefined, np],
    ["whatsapp-business", "WhatsApp Business", "chat", "All topics", "C", 2, "https://web.whatsapp.com/"],
    ["whatsapp-channels", "WhatsApp Channels and Status", "chat", "All topics", "D", 1, "https://web.whatsapp.com/", { uses: "posts", best: "text pictures video" }],
    ["telegram", "Telegram", "chat", "All topics", "A", 1, "https://web.telegram.org/", { limit: 4096, uses: "posts messages", best: "text pictures video" }],
    ["discord", "Discord", "chat", "Games", "A", 1, "https://discord.com/channels/@me", { limit: 2000, uses: "posts messages", best: "text pictures video" }],
    ["slack", "Slack", "chat", "Business and careers", "A", 1, "https://app.slack.com/", { best: "text" }],
    ["teams", "Microsoft Teams", "chat", "Business and careers", "A", 3, "https://teams.microsoft.com/", { best: "text" }],
    ["viber", "Viber", "chat", "All topics", "B", 3, "https://www.viber.com/", { uses: "posts messages" }],
    ["signal", "Signal", "chat", "All topics", "D", 1, "https://signal.org/", { best: "text" }],
    ["threema", "Threema Broadcast", "chat", "All topics", "C", 3, "https://broadcast.threema.ch/"],
    ["linkedin", "LinkedIn (personal profile)", "work", "Business and careers", "A", 2, "https://www.linkedin.com/feed/?shareActive=true&text={text}", { limit: 3000, best: "text articles pictures video" }],
    ["linkedin-page", "LinkedIn (company page)", "work", "Business and careers", "B", 2, "https://www.linkedin.com/feed/", { limit: 3000, best: "text articles pictures video" }],
    ["stage32", "Stage 32", "work", "Film and TV", "D", 1, "https://www.stage32.com/", { best: "text pictures video" }],
    ["f6s", "F6S", "work", "Startups", "D", 1, "https://www.f6s.com/"],
    ["researchgate", "ResearchGate", "work", "Science and research", "D", 1, "https://www.researchgate.net/", { best: "articles" }],
    ["academia", "Academia.edu", "work", "Science and research", "D", 1, "https://www.academia.edu/", { best: "articles" }],
    ["google-business", "Google Business Profile", "local", "Finding local businesses", "B", 2, "https://business.google.com/", { limit: 1500 }],
    ["apple-business", "Apple Business Connect", "local", "Finding local businesses", "B", 3, "https://businessconnect.apple.com/"],
    ["bing-places", "Bing Places", "local", "Finding local businesses", "D", 1, "https://www.bingplaces.com/"],
    ["nextdoor", "Nextdoor", "local", "Neighbourhood and city", "B", 3, "https://nextdoor.com/"],
    ["yelp", "Yelp", "local", "Finding local businesses", "D", 1, "https://biz.yelp.com/"],
    ["tripadvisor", "Tripadvisor", "local", "Travel", "D", 1, "https://www.tripadvisor.com/Owners"],
    ["eventbrite", "Eventbrite", "local", "Events", "A", 3, "https://www.eventbrite.com/create"],
    ["meetup", "Meetup", "local", "Events", "B", 3, "https://www.meetup.com/"],
    ["mobilizon", "Mobilizon", "local", "Events", "D", 1, "https://mobilizon.fr/"],
    ["shopify", "Shopify", "shop", "Shopping", "A", 2, undefined, np],
    ["woocommerce", "WooCommerce", "shop", "Shopping", "A", 2, undefined, np],
    ["etsy", "Etsy", "shop", "Shopping", "B", 3, undefined, np],
    ["ebay", "eBay", "shop", "Shopping", "B", 3, undefined, np],
    ["tiktok-shop", "TikTok Shop", "shop", "Shopping", "B", 3, undefined, np],
    ["olx", "OLX (several countries)", "shop", "Shopping", "B", 3, undefined, np],
    ["facebook-marketplace", "Facebook Marketplace", "shop", "Shopping", "D", 1, "https://www.facebook.com/marketplace/create/item"],
    ["craigslist", "Craigslist", "shop", "Shopping", "D", 1, "https://post.craigslist.org/"],
    ["email", "Email", "direct", "Your own contacts", "A", 1, undefined, { best: "text pictures" }],
    ["email-services", "Email services (Brevo, Mailchimp, Amazon SES, Listmonk and others)", "direct", "Your own contacts", "A", 2, undefined, { ...np, best: "text pictures" }],
    ["sms", "SMS (Twilio, Vonage, Infobip, Africa's Talking)", "direct", "Your own contacts", "C", 3, undefined, np],
    ["web-push", "Web push notifications", "direct", "Your own contacts", "A", 3, undefined, np],
  ]),
  ...group("Africa (several countries)", [
    ["opera-news", "Opera News Hub", "blog", "News and politics", "D", 1, "https://hub.opera.com/"],
    ["ayoba", "Ayoba", "chat", "All topics", "D", 1, "https://www.ayoba.me/"],
  ]),
  ...group("Albania", [
    ["bota-shqiptare", "Bota Shqiptare e Biznesit", "work", "Business and careers", "D", 1, "https://botashqiptarebiznesit.com/postime/krijo", { best: "text pictures" }],
  ]),
  ...group("Azerbaijan", [
    ["soz6", "Sözaltı Sözlük", "forum", "All topics", "D", 1, "https://soz6.com/"],
  ]),
  ...group("Bangladesh", [
    ["imo", "imo (Bangladesh, Pakistan, Gulf)", "chat", "All topics", "D", 1, "https://imo.im/"],
  ]),
  ...group("Brazil", [
    ["bolhaverso", "Bolhaverso", "forum", "All topics", "A", 3, "https://bolha.forum/create_post", { best: "text pictures" }],
  ]),
  ...group("Chile", [
    ["feddit-cl", "Feddit.cl", "forum", "All topics", "A", 3, "https://feddit.cl/create_post", { best: "text pictures" }],
  ]),
  ...group("China", [
    ["weibo", "Weibo", "social", "All topics", "B", 3, "https://weibo.com/", { limit: 2000 }],
    ["xiaohongshu", "Xiaohongshu (RedNote)", "social", "Lifestyle", "D", 1, "https://creator.xiaohongshu.com/", { limit: 1000, best: "pictures video" }],
    ["qzone", "QQ and Qzone", "social", "All topics", "D", 1, "https://qzone.qq.com/"],
    ["douban", "Douban", "social", "Arts and culture", "D", 1, "https://www.douban.com/", { best: "text pictures" }],
    ["wechat-channels", "WeChat Channels and Moments", "video", "Entertainment", "D", 1, "https://channels.weixin.qq.com/"],
    ["douyin", "Douyin", "video", "Entertainment", "B", 3, "https://creator.douyin.com/", { limit: 1000 }],
    ["kuaishou", "Kuaishou", "video", "Entertainment", "B", 3, "https://cp.kuaishou.com/"],
    ["bilibili", "Bilibili", "video", "Anime and manga", "B", 3, "https://member.bilibili.com/"],
    ["youku", "Youku", "video", "Entertainment", "D", 1, "https://www.youku.com/"],
    ["toutiao", "Toutiao", "blog", "News and politics", "B", 3, "https://mp.toutiao.com/"],
    ["baijiahao", "Baijiahao", "blog", "News and politics", "B", 3, "https://baijiahao.baidu.com/"],
    ["csdn-juejin", "CSDN and Juejin", "blog", "Technology", "D", 1, "https://juejin.cn/"],
    ["zhihu", "Zhihu", "forum", "Knowledge and questions", "D", 1, "https://www.zhihu.com/creator", { best: "text articles" }],
    ["tieba", "Baidu Tieba", "forum", "All topics", "D", 1, "https://tieba.baidu.com/", { best: "text pictures" }],
    ["qq-channels", "QQ Channels", "forum", "All topics", "D", 1, "https://pd.qq.com/", { best: "text pictures" }],
    ["wechat", "WeChat Official Accounts", "chat", "All topics", "B", 3, "https://mp.weixin.qq.com/", { uses: "posts messages" }],
    ["china-work", "WeCom, DingTalk and Feishu", "chat", "Business and careers", "A", 3, "https://www.feishu.cn/", { best: "text" }],
    ["maimai", "Maimai", "work", "Business and careers", "D", 1, "https://maimai.cn/"],
    ["dianping", "Dianping", "local", "Finding local businesses", "D", 1, "https://www.dianping.com/"],
  ]),
  ...group("Czech Republic", [
    ["bandzone", "Bandzone", "music", "Music and audio", "D", 1, "https://bandzone.cz/"],
  ]),
  ...group("Finland", [
    ["irc-galleria", "IRC-Galleria", "social", "All topics", "D", 1, "https://irc-galleria.net/", { best: "text pictures" }],
    ["suomi24", "Suomi24", "forum", "All topics", "D", 1, "https://www.suomi24.fi/"],
  ]),
  ...group("France", [
    ["les-rezos", "LesRézos", "social", "All topics", "D", 1, "https://www.lesrezos.fr/fil", { best: "text" }],
    ["panodyssey", "Panodyssey", "blog", "Books and writing", "D", 1, "https://panodyssey.com/"],
    ["communecter", "Communecter", "local", "Neighbourhood and city", "D", 1, "https://www.communecter.org/"],
    ["leboncoin", "Leboncoin", "shop", "Shopping", "D", 1, "https://www.leboncoin.fr/deposer-une-annonce"],
  ]),
  ...group("Germany", [
    ["jodel", "Jodel", "social", "Neighbourhood and city", "D", 1, "https://jodel.com/", { best: "text pictures" }],
    ["feddit-org", "Feddit.org", "forum", "All topics", "A", 3, "https://feddit.org/create_post", { best: "text pictures" }],
    ["xing", "XING (Germany, Austria, Switzerland)", "work", "Business and careers", "D", 1, "https://www.xing.com/", { best: "text articles" }],
    ["nebenan", "nebenan.de", "local", "Neighbourhood and city", "D", 1, "https://nebenan.de/"],
  ]),
  ...group("Hong Kong", [
    ["lihkg", "LIHKG", "forum", "All topics", "D", 1, "https://lihkg.com/"],
  ]),
  ...group("India", [
    ["sharechat", "ShareChat and Moj", "social", "All topics", "D", 1, "https://sharechat.com/", { best: "pictures video" }],
    ["josh", "Josh", "video", "Entertainment", "D", 1, "https://myjosh.in/"],
    ["arattai", "Arattai", "chat", "All topics", "D", 1, "https://www.arattai.in/", { uses: "posts messages" }],
  ]),
  ...group("Indonesia", [
    ["kaskus", "Kaskus", "forum", "All topics", "D", 1, "https://www.kaskus.co.id/"],
  ]),
  ...group("Iran", [
    ["aparat", "Aparat", "video", "Entertainment", "B", 3, "https://www.aparat.com/", rs],
    ["bale", "Bale", "chat", "All topics", "A", 3, "https://web.bale.ai/", { ...rs, uses: "posts messages" }],
    ["eitaa", "Eitaa", "chat", "All topics", "B", 3, "https://web.eitaa.com/", { ...rs, uses: "posts messages" }],
    ["rubika", "Rubika", "chat", "All topics", "B", 3, "https://web.rubika.ir/", { ...rs, uses: "posts messages" }],
  ]),
  ...group("Japan", [
    ["line-voom", "LINE VOOM", "social", "All topics", "D", 1, "https://manager.line.biz/", { best: "pictures video" }],
    ["mixi", "mixi and mixi2", "social", "All topics", "D", 1, "https://mixi.social/", { best: "text pictures" }],
    ["niconico", "Niconico", "video", "Anime and manga", "D", 1, "https://www.nicovideo.jp/"],
    ["pixiv", "Pixiv", "pictures", "Anime and manga", "D", 1, "https://www.pixiv.net/"],
    ["note", "note", "blog", "Books and writing", "D", 1, "https://note.com/"],
    ["ameba", "Ameba", "blog", "Lifestyle", "D", 1, "https://www.ameba.jp/"],
    ["hatena", "Hatena Blog", "blog", "All topics", "A", 3, "https://blog.hatena.ne.jp/"],
    ["qiita", "Qiita", "blog", "Technology", "A", 3, "https://qiita.com/drafts/new"],
    ["zenn", "Zenn", "blog", "Technology", "A", 3, "https://zenn.dev/dashboard"],
    ["line", "LINE Official Account", "chat", "All topics", "A", 2, "https://manager.line.biz/", { limit: 5000 }],
  ]),
  ...group("Latin America (several countries)", [
    ["kwai", "Kwai (Brazil and Latin America)", "video", "Entertainment", "D", 1, "https://www.kwai.com/"],
    ["mercado-libre", "Mercado Libre", "shop", "Shopping", "B", 3, undefined, np],
  ]),
  ...group("Latvia", [
    ["draugiem", "Draugiem.lv", "social", "All topics", "B", 3, "https://www.draugiem.lv/", { best: "text pictures" }],
  ]),
  ...group("Luxembourg", [
    ["monnett", "Monnett", "social", "All topics", "D", 1, "https://monnett.social/"],
  ]),
  ...group("Malaysia", [
    ["daun", "Daun", "social", "All topics", "D", 1, "https://daun.me/"],
    ["lowyat", "Lowyat", "forum", "Technology", "D", 1, "https://forum.lowyat.net/"],
  ]),
  ...group("Nigeria", [
    ["nairaland", "Nairaland", "forum", "All topics", "D", 1, "https://www.nairaland.com/"],
  ]),
  ...group("Peru", [
    ["voz-pe", "VOZ.PE", "social", "All topics", "D", 1, "https://voz.pe/social/", { best: "text pictures" }],
  ]),
  ...group("Poland", [
    ["smaker", "Smaker", "blog", "Recipes", "D", 1, "https://smaker.pl/przepis/dodaj", { best: "articles pictures" }],
    ["wykop", "Wykop", "forum", "All topics", "B", 3, "https://wykop.pl/mikroblog", { best: "text pictures" }],
    ["allegro", "Allegro", "shop", "Shopping", "B", 3, undefined, np],
  ]),
  ...group("Portugal", [
    ["tal-canal", "Tal Canal", "forum", "All topics", "D", 1, "https://talcanal.pt/"],
  ]),
  ...group("Romania", [
    ["emag", "eMAG (Romania, Bulgaria, Hungary)", "shop", "Shopping", "B", 3, undefined, np],
  ]),
  ...group("Russia", [
    ["vk", "VK", "social", "All topics", "A", 2, "https://vk.com/", { ...rs, limit: 15895 }],
    ["ok", "OK.ru", "social", "All topics", "B", 3, "https://ok.ru/", rs],
    ["moi-mir", "My World (Mail.ru)", "social", "All topics", "D", 1, "https://my.mail.ru/", rs],
    ["drive2", "DRIVE2", "social", "Cars", "D", 1, "https://www.drive2.ru/", { ...rs, best: "text pictures" }],
    ["rutube", "Rutube", "video", "Entertainment", "D", 1, "https://studio.rutube.ru/", rs],
    ["yappy", "Yappy", "video", "Entertainment", "D", 1, "https://yappy.media/", rs],
    ["promodj", "PromoDJ", "music", "Music and audio", "D", 1, "https://promodj.com/", rs],
    ["dzen", "Dzen", "blog", "All topics", "D", 1, "https://dzen.ru/profile/editor", rs],
    ["livejournal", "LiveJournal", "blog", "All topics", "A", 3, "https://www.livejournal.com/post", rs],
    ["vcru", "vc.ru", "blog", "Startups", "D", 1, "https://vc.ru/", rs],
    ["habr", "Habr", "blog", "Technology", "D", 1, "https://habr.com/", rs],
    ["mirtesen", "MirTesen", "blog", "News and politics", "D", 1, "https://mirtesen.ru/", rs],
    ["pikabu", "Pikabu", "forum", "Humour", "D", 1, "https://pikabu.ru/add", { ...rs, best: "text pictures" }],
    ["max", "MAX", "chat", "All topics", "B", 3, "https://web.max.ru/", { ...rs, uses: "posts messages" }],
    ["tenchat", "TenChat", "work", "Business and careers", "D", 1, "https://tenchat.ru/", { ...rs, best: "text articles" }],
    ["avito", "Avito", "shop", "Shopping", "B", 3, undefined, { ...np, ...rs }],
  ]),
  ...group("Singapore", [
    ["hardwarezone", "HardwareZone", "forum", "Technology", "D", 1, "https://forums.hardwarezone.com.sg/"],
  ]),
  ...group("South Korea", [
    ["band", "Naver Band", "social", "All topics", "B", 3, "https://band.us/"],
    ["kakaostory", "KakaoStory", "social", "All topics", "D", 1, "https://story.kakao.com/", { best: "text pictures" }],
    ["naver-blog", "Naver Blog", "blog", "All topics", "D", 1, "https://blog.naver.com/"],
    ["tistory", "Tistory", "blog", "All topics", "D", 1, "https://www.tistory.com/"],
    ["brunch", "Brunch", "blog", "Books and writing", "D", 1, "https://brunch.co.kr/write"],
    ["naver-cafe", "Naver Cafe", "forum", "All topics", "B", 3, "https://cafe.naver.com/", { best: "text pictures" }],
    ["kakao-channel", "Kakao Channel", "chat", "All topics", "C", 3, "https://center-pf.kakao.com/", { uses: "posts messages" }],
  ]),
  ...group("Southeast Asia (several countries)", [
    ["shopee", "Shopee (Southeast Asia, Brazil)", "shop", "Shopping", "B", 3, undefined, np],
    ["lazada", "Lazada", "shop", "Shopping", "B", 3, undefined, np],
    ["carousell", "Carousell", "shop", "Shopping", "D", 1, "https://www.carousell.com/sell"],
  ]),
  ...group("Spain", [
    ["xiuxiuejar", "Xiuxiuejar", "social", "All topics", "D", 1, "https://xiuxiuejar.com/", { best: "text pictures" }],
    ["meneame", "Menéame", "forum", "News and politics", "D", 1, "https://www.meneame.net/submit"],
  ]),
  ...group("Sweden", [
    ["flashback", "Flashback", "forum", "All topics", "D", 1, "https://www.flashback.org/"],
  ]),
  ...group("Taiwan", [
    ["plurk", "Plurk", "social", "All topics", "A", 3, "https://www.plurk.com/", { limit: 360, best: "text pictures" }],
    ["pixnet", "Pixnet", "blog", "All topics", "B", 3, "https://www.pixnet.net/"],
    ["vocus", "Vocus", "blog", "Books and writing", "D", 1, "https://vocus.cc/"],
    ["dcard", "Dcard", "forum", "Students", "D", 1, "https://www.dcard.tw/f", { best: "text pictures" }],
    ["ptt", "PTT", "forum", "All topics", "D", 1, "https://www.ptt.cc/"],
    ["bahamut", "Bahamut", "forum", "Games", "D", 1, "https://www.gamer.com.tw/", { best: "text pictures" }],
  ]),
  ...group("Thailand", [
    ["blockdit", "Blockdit", "blog", "All topics", "D", 1, "https://www.blockdit.com/"],
    ["pantip", "Pantip", "forum", "All topics", "D", 1, "https://pantip.com/forum/new_topic"],
  ]),
  ...group("Turkey", [
    ["nsosyal", "NSosyal", "social", "All topics", "D", 1, "https://sosyal.teknofest.app/", { limit: 500, best: "text pictures" }],
    ["eksi", "Ekşi Sözlük", "forum", "All topics", "D", 1, "https://eksisozluk.com/"],
    ["uludag", "Uludağ Sözlük", "forum", "All topics", "D", 1, "https://www.uludagsozluk.com/"],
    ["bip", "BiP", "chat", "All topics", "D", 1, "https://bip.com/"],
    ["trendyol", "Trendyol", "shop", "Shopping", "B", 3, undefined, np],
  ]),
  ...group("United Kingdom", [
    ["the-dots", "The Dots", "work", "Art and design", "D", 1, "https://the-dots.com/", { best: "pictures" }],
    ["gumtree", "Gumtree", "shop", "Shopping", "D", 1, "https://www.gumtree.com/"],
  ]),
  ...group("Vietnam", [
    ["gapo", "Gapo", "social", "All topics", "D", 1, "https://www.gapo.vn/"],
    ["tinhte", "Tinhte", "forum", "Technology", "D", 1, "https://tinhte.vn/"],
    ["zalo", "Zalo Official Account", "chat", "All topics", "B", 3, "https://oa.zalo.me/", { uses: "posts messages" }],
  ]),
];

const byId = new Map(NETWORKS.map((n) => [n.id, n]));
export const network = (id: string): Network | undefined => byId.get(id);

export type SortBy = "country" | "type" | "theme";

/** Groups the networks by one property and sorts each group by the others. Worldwide and All topics come first, then the alphabet. */
export function arrange(list: Network[], by: SortBy): { title: string; list: Network[] }[] {
  const types = Object.keys(TYPES);
  const byType = (a: Network, b: Network) => types.indexOf(a.type) - types.indexOf(b.type);
  const words = (first: string, a: string, b: string) => +(b === first) - +(a === first) || a.localeCompare(b, "en");
  const byCountry = (a: Network, b: Network) => words(WORLDWIDE, a.country, b.country);
  const byTheme = (a: Network, b: Network) => words(ALL_TOPICS, a.theme, b.theme);
  const order = { country: [byCountry, byType], type: [byType, byCountry], theme: [byTheme, byType, byCountry] }[by];
  const sorted = [...list].sort((a, b) => order.reduce((result, compare) => result || compare(a, b), 0));
  return [...Map.groupBy(sorted, (n) => (by === "type" ? TYPES[n.type][0] : n[by]))].map(([title, group]) => ({ title, list: group }));
}

/** The address to open for assisted posting, with the post filled in when the site allows it. */
export function composeUrl(n: Network, post: { text: string; title: string }): string | null {
  if (!n.compose) return null;
  const full = n.compose.replace("{text}", encodeURIComponent(post.text.toWellFormed())).replace("{title}", encodeURIComponent(post.title.toWellFormed()));
  // Very long addresses are refused by browsers and sites. The text is on the clipboard anyway.
  return full.length <= 4000 ? full : n.compose.replace(/[?&](text|title)=\{\w+\}/g, "");
}
