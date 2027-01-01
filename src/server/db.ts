import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Db = DatabaseSync;

/** What one business has. Each entry runs once, in order. Never edit a released entry: add a new one. */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;

  CREATE TABLE users (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password TEXT NOT NULL, created_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE llm_connections (
    id INTEGER PRIMARY KEY, provider TEXT NOT NULL, label TEXT NOT NULL, base_url TEXT NOT NULL,
    api_key TEXT, model TEXT NOT NULL, effort TEXT NOT NULL DEFAULT 'auto',
    monthly_limit REAL, price_in REAL, price_out REAL,
    backup_id INTEGER REFERENCES llm_connections(id) ON DELETE SET NULL,
    capabilities TEXT NOT NULL DEFAULT '{}', last_test TEXT, created_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE llm_usage (
    id INTEGER PRIMARY KEY, connection_id INTEGER, model TEXT NOT NULL, purpose TEXT NOT NULL,
    tokens_in INTEGER NOT NULL, tokens_out INTEGER NOT NULL, cost REAL, at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX llm_usage_at ON llm_usage(connection_id, at);

  CREATE TABLE accounts (
    id INTEGER PRIMARY KEY, network TEXT NOT NULL, label TEXT NOT NULL, credentials TEXT NOT NULL,
    meta TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'ok', last_error TEXT,
    created_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE media (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
    sha256 TEXT NOT NULL, file TEXT NOT NULL, alt TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE posts (
    id INTEGER PRIMARY KEY, title TEXT NOT NULL DEFAULT '', campaign TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL DEFAULT '', media TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'draft', scheduled_at INTEGER, author TEXT NOT NULL DEFAULT 'user',
    approved_at INTEGER, approved_hash TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX posts_due ON posts(status, scheduled_at);
  CREATE TABLE post_targets (
    id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    network TEXT NOT NULL, account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    assisted INTEGER NOT NULL DEFAULT 0, text TEXT, status TEXT NOT NULL DEFAULT 'idle',
    attempts INTEGER NOT NULL DEFAULT 0, next_try_at INTEGER, state TEXT NOT NULL DEFAULT '{}',
    remote_id TEXT, remote_url TEXT, error TEXT, sent_at INTEGER
  ) STRICT;
  CREATE INDEX post_targets_post ON post_targets(post_id);

  CREATE TABLE chats (
    id INTEGER PRIMARY KEY, title TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE chat_messages (
    id INTEGER PRIMARY KEY, chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    role TEXT NOT NULL, content TEXT NOT NULL, created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX chat_messages_chat ON chat_messages(chat_id, id);

  CREATE TABLE audit (
    id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL
  ) STRICT;
  `,
  `
  CREATE TABLE tools (
    id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'draft', version INTEGER, draft INTEGER,
    access TEXT NOT NULL DEFAULT '[]', settings TEXT, options TEXT NOT NULL DEFAULT '{}', next_runs TEXT NOT NULL DEFAULT '{}',
    trial_ready INTEGER NOT NULL DEFAULT 0, server_hash TEXT, mail_problem TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE tool_versions (
    tool_id TEXT NOT NULL REFERENCES tools(id) ON DELETE CASCADE, version INTEGER NOT NULL,
    manifest TEXT NOT NULL, code TEXT NOT NULL, tests TEXT NOT NULL, hash TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '', origin TEXT NOT NULL, report TEXT, approved_at INTEGER, created_at INTEGER NOT NULL,
    PRIMARY KEY (tool_id, version)
  ) STRICT;
  CREATE TABLE tool_data (
    tool_id TEXT NOT NULL REFERENCES tools(id) ON DELETE CASCADE, space TEXT NOT NULL, name TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL,
    UNIQUE (tool_id, space, name, id)
  ) STRICT;
  CREATE TABLE tool_requests (
    id INTEGER PRIMARY KEY, tool_id TEXT NOT NULL REFERENCES tools(id) ON DELETE CASCADE, version INTEGER NOT NULL, space TEXT NOT NULL,
    action TEXT NOT NULL, input TEXT NOT NULL, preview TEXT NOT NULL, answers TEXT NOT NULL, seed TEXT NOT NULL, clock INTEGER NOT NULL,
    source TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'waiting', result TEXT, created_at INTEGER NOT NULL, decided_at INTEGER
  ) STRICT;
  CREATE INDEX tool_requests_state ON tool_requests(state);
  CREATE TABLE tool_runs (
    id INTEGER PRIMARY KEY, tool_id TEXT NOT NULL REFERENCES tools(id) ON DELETE CASCADE, at INTEGER NOT NULL,
    action TEXT NOT NULL, source TEXT NOT NULL, status TEXT NOT NULL, message TEXT NOT NULL
  ) STRICT;
  CREATE INDEX tool_runs_tool ON tool_runs(tool_id, id);
  CREATE TABLE tool_mail (
    id INTEGER PRIMARY KEY, tool_id TEXT NOT NULL REFERENCES tools(id) ON DELETE CASCADE, space TEXT NOT NULL, campaign TEXT NOT NULL,
    address TEXT NOT NULL, name TEXT NOT NULL, subject TEXT NOT NULL, text TEXT NOT NULL, token TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'waiting', attempts INTEGER NOT NULL DEFAULT 0, next_try_at INTEGER, error TEXT, created_at INTEGER NOT NULL, sent_at INTEGER,
    UNIQUE (tool_id, space, campaign, address)
  ) STRICT;
  CREATE INDEX tool_mail_status ON tool_mail(status, tool_id);
  CREATE TABLE optouts (address TEXT PRIMARY KEY, at INTEGER NOT NULL, source TEXT NOT NULL) STRICT;
  CREATE TABLE devices (id INTEGER PRIMARY KEY, name TEXT NOT NULL, token TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, seen_at INTEGER) STRICT;
  `,
  `
  ALTER TABLE media ADD COLUMN width INTEGER;
  ALTER TABLE media ADD COLUMN height INTEGER;
  ALTER TABLE media ADD COLUMN version_of INTEGER REFERENCES media(id) ON DELETE CASCADE;
  ALTER TABLE media ADD COLUMN made TEXT;
  CREATE INDEX media_version_of ON media(version_of);
  `,
  `
  CREATE TABLE results (
    target_id INTEGER PRIMARY KEY REFERENCES post_targets(id) ON DELETE CASCADE, numbers TEXT NOT NULL DEFAULT '{}',
    read_at INTEGER, next_at INTEGER, by_hand INTEGER NOT NULL DEFAULT 0, gone INTEGER NOT NULL DEFAULT 0, note TEXT
  ) STRICT;
  `,
  // Like "text", title and media are set only where a channel differs from the post.
  `
  ALTER TABLE post_targets ADD COLUMN title TEXT;
  ALTER TABLE post_targets ADD COLUMN media TEXT;
  ALTER TABLE post_targets ADD COLUMN edited_at INTEGER;
  ALTER TABLE post_targets ADD COLUMN removed_at INTEGER;
  `,
  // One row for each day, so that growth can be seen.
  `
  CREATE TABLE account_numbers (
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, day TEXT NOT NULL,
    numbers TEXT NOT NULL, read_at INTEGER NOT NULL, PRIMARY KEY (account_id, day)
  ) STRICT;
  ALTER TABLE accounts ADD COLUMN numbers_note TEXT;
  `,
  // Which account a post belonged to, kept when that account is disconnected.
  `
  ALTER TABLE post_targets ADD COLUMN sender TEXT;
  `,
  // The weekly plan. An idea stays known when its post is deleted, so that the next plan can learn from it.
  `
  CREATE TABLE plans (id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL, content TEXT NOT NULL, cost REAL) STRICT;
  CREATE TABLE plan_ideas (
    id INTEGER PRIMARY KEY, plan_id INTEGER NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    post_id INTEGER REFERENCES posts(id) ON DELETE SET NULL, dropped INTEGER NOT NULL DEFAULT 0, content TEXT NOT NULL
  ) STRICT;
  CREATE INDEX plan_ideas_plan ON plan_ideas(plan_id);
  CREATE INDEX plan_ideas_post ON plan_ideas(post_id);
  `,
  // The Inbox: what people write under the posts, sorted into conversations. "top" is the network's id of the first comment.
  // A conversation waits when somebody else had the last word (waits) after the owner ticked it off (done_at).
  `
  ALTER TABLE accounts ADD COLUMN scopes TEXT;
  CREATE TABLE inbox_channels (account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, since INTEGER NOT NULL, read_at INTEGER, note TEXT, needs TEXT) STRICT;
  CREATE TABLE comment_posts (
    id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    remote_id TEXT NOT NULL, text TEXT NOT NULL, url TEXT, at INTEGER NOT NULL, count INTEGER, read_count INTEGER, read_at INTEGER,
    UNIQUE (account_id, remote_id)
  ) STRICT;
  CREATE TABLE talks (
    id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES comment_posts(id) ON DELETE CASCADE, top TEXT NOT NULL,
    last_at INTEGER NOT NULL DEFAULT 0, waits INTEGER NOT NULL DEFAULT 0, done_at INTEGER NOT NULL DEFAULT 0,
    kind TEXT, why TEXT NOT NULL DEFAULT '', suggestion TEXT NOT NULL DEFAULT '', judged_at INTEGER NOT NULL DEFAULT 0,
    UNIQUE (post_id, top)
  ) STRICT;
  CREATE TABLE comments (
    id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES comment_posts(id) ON DELETE CASCADE, talk_id INTEGER NOT NULL REFERENCES talks(id) ON DELETE CASCADE,
    remote_id TEXT NOT NULL, author TEXT NOT NULL, own INTEGER NOT NULL, text TEXT NOT NULL, url TEXT, at INTEGER NOT NULL, media INTEGER NOT NULL,
    UNIQUE (post_id, remote_id)
  ) STRICT;
  CREATE INDEX comments_talk ON comments(talk_id);
  CREATE TABLE answers (
    id INTEGER PRIMARY KEY, talk_id INTEGER NOT NULL REFERENCES talks(id) ON DELETE CASCADE, text TEXT NOT NULL,
    status TEXT NOT NULL, state TEXT NOT NULL, error TEXT, created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX answers_talk ON answers(talk_id);
  `,
  // Customers, and the letters to them. A letter keeps its token when the text behind it is deleted, because the link in it must go on working.
  // "about" is the purchase after which a "we miss you" was written, so that the next one can follow only after another purchase.
  `
  CREATE TABLE contacts (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, greeting TEXT NOT NULL, email TEXT UNIQUE, phone TEXT NOT NULL, note TEXT NOT NULL, search TEXT NOT NULL,
    agreed_at INTEGER, agreed_how TEXT NOT NULL DEFAULT '', joined_at INTEGER, last_order TEXT,
    way TEXT NOT NULL, network TEXT, handle TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX contacts_handle ON contacts(network, handle);
  CREATE TABLE contact_groups (
    contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE, name TEXT NOT NULL COLLATE NOCASE, PRIMARY KEY (name, contact_id)
  ) STRICT;
  CREATE INDEX contact_groups_contact ON contact_groups(contact_id);
  CREATE TABLE followups (
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL, subject TEXT NOT NULL, text TEXT NOT NULL, group_name TEXT COLLATE NOCASE, days INTEGER NOT NULL,
    on_at INTEGER, auto INTEGER NOT NULL DEFAULT 0, sent_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE letters (
    id INTEGER PRIMARY KEY, followup_id INTEGER REFERENCES followups(id) ON DELETE SET NULL, contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
    about TEXT NOT NULL, address TEXT NOT NULL, name TEXT NOT NULL, subject TEXT NOT NULL, text TEXT NOT NULL, token TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_try_at INTEGER, error TEXT, created_at INTEGER NOT NULL, sent_at INTEGER,
    UNIQUE (followup_id, contact_id, about)
  ) STRICT;
  CREATE INDEX letters_status ON letters(status, sent_at);
  CREATE INDEX letters_contact ON letters(contact_id);
  ALTER TABLE talks ADD COLUMN contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL;
  `,
  // The links in letters of a tool that was deleted. Whoever presses one must still get no more email.
  `
  CREATE TABLE stop_links (token TEXT PRIMARY KEY, address TEXT NOT NULL) STRICT;
  `,
  // Sales. "marked" is the text with marked links, exactly as it was approved, where it differs from the text.
  // "found_name" says how the post began, and stays when the post is deleted. "before" is the last purchase until then, so that a mistake can be taken back.
  // An amount is in hundredths of the currency.
  `
  ALTER TABLE post_targets ADD COLUMN marked TEXT;
  ALTER TABLE contacts ADD COLUMN found TEXT;
  ALTER TABLE contacts ADD COLUMN found_network TEXT;
  ALTER TABLE contacts ADD COLUMN found_post INTEGER REFERENCES posts(id) ON DELETE SET NULL;
  ALTER TABLE contacts ADD COLUMN found_name TEXT;
  UPDATE contacts SET found = 'channel', found_network = network WHERE network IS NOT NULL;
  CREATE INDEX contacts_found_post ON contacts(found_post);
  CREATE TABLE purchases (
    id INTEGER PRIMARY KEY, contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE, day TEXT NOT NULL, amount INTEGER, before TEXT, created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX purchases_contact ON purchases(contact_id, day);
  `,
  // The owner's phone: one bot in Telegram, and the one person who may press its buttons. Notes are the messages there.
  // "stamp" is the fingerprint of what a message showed, so that only exactly this can be approved.
  `
  CREATE TABLE phone (
    id INTEGER PRIMARY KEY CHECK (id = 1), token TEXT NOT NULL, bot TEXT NOT NULL, chat INTEGER, name TEXT, since INTEGER,
    next_update INTEGER NOT NULL DEFAULT 0, tell TEXT NOT NULL
  ) STRICT;
  CREATE TABLE phone_notes (about TEXT PRIMARY KEY, stamp TEXT NOT NULL, message INTEGER, text TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
  `,
  // What the owner sent to the bot to make a post from it. "voice" and "photos" are Telegram's names of files that are not fetched yet,
  // "media" those that are. "about" is the post they answered to, "post_id" the one that came out, "note" the bot's message about it.
  `
  CREATE TABLE phone_ideas (
    id INTEGER PRIMARY KEY, album TEXT, at INTEGER NOT NULL, seen_at INTEGER NOT NULL, words TEXT NOT NULL, voice TEXT, photos TEXT NOT NULL, media TEXT NOT NULL,
    about INTEGER REFERENCES posts(id) ON DELETE SET NULL, post_id INTEGER REFERENCES posts(id) ON DELETE SET NULL, note INTEGER, known TEXT NOT NULL, status TEXT NOT NULL
  ) STRICT;
  CREATE INDEX phone_ideas_about ON phone_ideas(about);
  CREATE INDEX phone_ideas_post ON phone_ideas(post_id);
  `,
  // 15: what the app noticed about a post before its approval. "stamp" names exactly the text, the time and the business profile that were checked,
  // so that the AI is not paid twice for the same question.
  `
  CREATE TABLE post_checks (
    post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE, stamp TEXT NOT NULL, free TEXT NOT NULL, found TEXT NOT NULL, facts TEXT NOT NULL, note TEXT, at INTEGER NOT NULL
  ) STRICT;
  `,
  // 16: from here on, a business has a database of its own. What all businesses share was copied to the shared one before this runs, see businesses.ts.
  `
  DROP TABLE sessions;
  DROP TABLE users;
  DROP TABLE devices;
  DROP TABLE llm_usage;
  DROP TABLE llm_connections;
  DELETE FROM settings WHERE key IN ('server', 'place');
  UPDATE settings SET value = json_remove(value, '$.roles', '$.pictures') WHERE key = 'app';
  `,
  `
  -- "plan" is what the owner puts together. "media_id" is the finished film, and "stamp" says from which plan and which voices it was made.
  CREATE TABLE videos (
    id INTEGER PRIMARY KEY, title TEXT NOT NULL, plan TEXT NOT NULL,
    media_id INTEGER REFERENCES media(id) ON DELETE SET NULL, stamp TEXT,
    post_id INTEGER REFERENCES posts(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  ) STRICT;
  -- What a voice said costs money, so it is kept. "key" holds the words, the voice and the way it speaks.
  CREATE TABLE sounds (
    id INTEGER PRIMARY KEY, video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE, key TEXT NOT NULL,
    file TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, seconds REAL NOT NULL, differs TEXT, cost REAL NOT NULL, created_at INTEGER NOT NULL,
    UNIQUE (video_id, key)
  ) STRICT;
  `,
  `
  -- How long a video is. NULL for pictures.
  ALTER TABLE media ADD COLUMN seconds REAL;
  `,
  `
  -- The photo and video editor. "key" is encrypted, and NULL when it is not connected. "person" is the name of this business at the editor, which
  -- says nothing about it and never changes, because the drafts there belong to it. "drafts" says with which file here each draft began.
  CREATE TABLE editor (
    id INTEGER PRIMARY KEY CHECK (id = 1), key TEXT, person TEXT NOT NULL, since INTEGER, checked TEXT, drafts TEXT NOT NULL DEFAULT '{}'
  ) STRICT;
  `,
  `
  -- One row for each photo and video editor that was ever connected. "chosen" counts up with every choice. The one with a key and the highest number is in use.
  CREATE TABLE editors (
    id TEXT PRIMARY KEY, key TEXT, person TEXT NOT NULL, since INTEGER, checked TEXT, drafts TEXT NOT NULL DEFAULT '{}', chosen INTEGER NOT NULL
  ) STRICT;
  INSERT INTO editors (id, key, person, since, checked, drafts, chosen) SELECT 'qboboo', key, person, since, checked, drafts, 1 FROM editor;
  DROP TABLE editor;
  `,
  `
  -- An answer that a network does not show to people, and why.
  ALTER TABLE comments ADD COLUMN refused TEXT;
  -- Music that the owner added, to lie under videos.
  CREATE TABLE music (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL, file TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL UNIQUE, seconds REAL NOT NULL, created_at INTEGER NOT NULL
  ) STRICT;
  `,
  `
  -- What a post has on one network only, such as a cover, tags or who can see it. "options" was chosen for this post. "settled" is everything that
  -- counted at the moment of the approval, and it does not change any more. "usual" is what the owner usually wants on a channel.
  ALTER TABLE post_targets ADD COLUMN options TEXT;
  ALTER TABLE post_targets ADD COLUMN settled TEXT;
  ALTER TABLE accounts ADD COLUMN usual TEXT;
  -- Who can see a video is a setting of each post now, and is shown with it.
  UPDATE accounts SET meta = json_remove(meta, '$.limits.approve') WHERE network IN ('youtube', 'tiktok');
  `,
  `
  -- Other businesses, whose public posts and pages the owner wants to see. Everything here comes from outside, and the app can read it again.
  CREATE TABLE competitors (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, site TEXT NOT NULL DEFAULT '', about TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
  ) STRICT;
  -- A channel, a page of their website, or a link to look there. "seen" is the text of a page when the app last looked.
  CREATE TABLE competitor_places (
    id INTEGER PRIMARY KEY, competitor_id INTEGER NOT NULL REFERENCES competitors(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, handle TEXT NOT NULL, url TEXT NOT NULL, followers INTEGER, total INTEGER, seen TEXT,
    read_at INTEGER, next_at INTEGER NOT NULL DEFAULT 0, note TEXT, UNIQUE (competitor_id, kind, handle)
  ) STRICT;
  CREATE TABLE competitor_posts (
    id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL REFERENCES competitor_places(id) ON DELETE CASCADE,
    remote_id TEXT NOT NULL, at INTEGER NOT NULL, text TEXT NOT NULL, url TEXT, form TEXT NOT NULL, numbers TEXT NOT NULL DEFAULT '{}', read_at INTEGER NOT NULL,
    UNIQUE (place_id, remote_id)
  ) STRICT;
  CREATE INDEX competitor_posts_at ON competitor_posts (at);
  CREATE TABLE competitor_days (
    place_id INTEGER NOT NULL REFERENCES competitor_places(id) ON DELETE CASCADE, day TEXT NOT NULL, followers INTEGER NOT NULL, PRIMARY KEY (place_id, day)
  ) STRICT;
  CREATE TABLE competitor_changes (
    id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL REFERENCES competitor_places(id) ON DELETE CASCADE, at INTEGER NOT NULL, gone TEXT NOT NULL, added TEXT NOT NULL
  ) STRICT;
  CREATE TABLE competitor_summaries (id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL, content TEXT NOT NULL, cost REAL) STRICT;
  `,
  `
  -- What the owner added to a message in the chat. "file": its words in "text", or a PDF in "data". "view": a small copy of a picture or video, for the AI to look at.
  -- Without a chat, it was not sent yet. They are kept here and not in the folder of the pictures, so they go with their chat.
  CREATE TABLE chat_files (
    id INTEGER PRIMARY KEY, chat_id INTEGER REFERENCES chats(id) ON DELETE CASCADE, kind TEXT NOT NULL, name TEXT NOT NULL,
    size INTEGER NOT NULL, text TEXT, cut INTEGER NOT NULL DEFAULT 0, data BLOB, created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX chat_files_chat ON chat_files (chat_id);
  -- Instructions of the owner for one kind of job, which the assistant can follow.
  CREATE TABLE skills (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, about TEXT NOT NULL DEFAULT '', text TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  ) STRICT;
  `,
  `
  -- The skills that the owner switched on in a chat, as a list of numbers.
  ALTER TABLE chats ADD COLUMN skills TEXT NOT NULL DEFAULT '[]';
  -- What a skill said before it was changed.
  CREATE TABLE skill_versions (
    id INTEGER PRIMARY KEY, skill_id INTEGER NOT NULL REFERENCES skills(id) ON DELETE CASCADE, name TEXT NOT NULL, about TEXT NOT NULL, text TEXT NOT NULL, until INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX skill_versions_skill ON skill_versions (skill_id);
  -- What the assistant learnt in a chat and suggests as a skill. Without skill_id it is for a new one. "before": the version that was there when the owner saved it.
  CREATE TABLE skill_ideas (
    id INTEGER PRIMARY KEY, chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE, skill_id INTEGER REFERENCES skills(id) ON DELETE SET NULL,
    name TEXT NOT NULL, about TEXT NOT NULL, text TEXT NOT NULL, note TEXT NOT NULL, status TEXT NOT NULL, before INTEGER REFERENCES skill_versions(id) ON DELETE SET NULL, created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX skill_ideas_chat ON skill_ideas (chat_id);
  `,
  `
  -- The prices on the pages of competitors. One line for as long as a price stays the same: "until" is empty for the one of today, and "first" says
  -- that the price was there already when the app looked for the first time, so nobody knows since when.
  CREATE TABLE competitor_prices (
    id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL REFERENCES competitor_places(id) ON DELETE CASCADE, key TEXT NOT NULL, name TEXT NOT NULL,
    amount REAL NOT NULL, currency TEXT NOT NULL, unit TEXT NOT NULL, least INTEGER NOT NULL, was REAL, line TEXT NOT NULL, since INTEGER NOT NULL, until INTEGER, first INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX competitor_prices_place ON competitor_prices (place_id, until);
  CREATE TABLE competitor_offers (
    id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL REFERENCES competitor_places(id) ON DELETE CASCADE, key TEXT NOT NULL, text TEXT NOT NULL,
    starts TEXT, ends TEXT, since INTEGER NOT NULL, until INTEGER, first INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX competitor_offers_place ON competitor_offers (place_id, until);
  -- Which own product the owner wants to see beside theirs. Empty: none. Without a line here, the app looks for a similar name.
  CREATE TABLE competitor_pairs (
    place_id INTEGER NOT NULL REFERENCES competitor_places(id) ON DELETE CASCADE, key TEXT NOT NULL, own TEXT NOT NULL, PRIMARY KEY (place_id, key)
  ) STRICT;
  -- What happened, with its proof. "stamp" keeps the app from telling the same thing twice. "weight": 3 very important, 2 worth knowing, 1 seen, 0 dropped.
  CREATE TABLE competitor_events (
    id INTEGER PRIMARY KEY, competitor_id INTEGER NOT NULL REFERENCES competitors(id) ON DELETE CASCADE, place_id INTEGER REFERENCES competitor_places(id) ON DELETE SET NULL,
    kind TEXT NOT NULL, stamp TEXT NOT NULL, at INTEGER NOT NULL, title TEXT NOT NULL, before TEXT NOT NULL DEFAULT '', after TEXT NOT NULL DEFAULT '', url TEXT,
    weight INTEGER NOT NULL, why TEXT NOT NULL, move TEXT NOT NULL, judged INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'new', topic TEXT, brief TEXT, UNIQUE (competitor_id, stamp)
  ) STRICT;
  CREATE INDEX competitor_events_at ON competitor_events (at);
  -- What a channel says about itself. "priced": the prices of a page were read once, so a new one is really new. "ai": the owner lets the AI read the prices of this page.
  ALTER TABLE competitor_places ADD COLUMN profile TEXT;
  ALTER TABLE competitor_places ADD COLUMN priced INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE competitor_places ADD COLUMN mixed INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE competitor_places ADD COLUMN ai TEXT;
  -- Everybody with a website is watched for new pages from now on.
  INSERT INTO competitor_places (competitor_id, kind, handle, url) SELECT id, 'site', site, site || '/' FROM competitors WHERE site <> '';
  `,
  `
  -- What the owner saw somewhere and added: a screenshot, a leaflet, a newsletter, a video. "about": what the owner said about it. "content": what the AI read.
  -- Without a competitor, the owner is asked whose it is.
  CREATE TABLE competitor_finds (
    id INTEGER PRIMARY KEY, competitor_id INTEGER REFERENCES competitors(id) ON DELETE CASCADE, at INTEGER NOT NULL, name TEXT NOT NULL, form TEXT NOT NULL,
    seconds REAL, state TEXT NOT NULL, problem TEXT, about TEXT NOT NULL, content TEXT, cost REAL
  ) STRICT;
  CREATE INDEX competitor_finds_at ON competitor_finds (at);
  -- "view": a small copy of a picture. "sound", "said", "file": only until the AI has read them.
  CREATE TABLE competitor_find_parts (
    id INTEGER PRIMARY KEY, find_id INTEGER NOT NULL REFERENCES competitor_finds(id) ON DELETE CASCADE, kind TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', text TEXT, data BLOB
  ) STRICT;
  CREATE INDEX competitor_find_parts_find ON competitor_find_parts (find_id);
  ALTER TABLE competitor_prices ADD COLUMN find_id INTEGER REFERENCES competitor_finds(id) ON DELETE CASCADE;
  ALTER TABLE competitor_offers ADD COLUMN find_id INTEGER REFERENCES competitor_finds(id) ON DELETE CASCADE;
  ALTER TABLE competitor_events ADD COLUMN find_id INTEGER REFERENCES competitor_finds(id) ON DELETE CASCADE;
  `,
  `
  -- A page about each competitor. "content": what the AI wrote, every fact with its source. "note": what the owner knows about them.
  CREATE TABLE competitor_cards (
    competitor_id INTEGER PRIMARY KEY REFERENCES competitors(id) ON DELETE CASCADE, at INTEGER NOT NULL, content TEXT NOT NULL, cost REAL
  ) STRICT;
  ALTER TABLE competitors ADD COLUMN note TEXT NOT NULL DEFAULT '';
  ALTER TABLE competitors ADD COLUMN note_at INTEGER;
  `,
  `
  -- What the posts of the trade are about. "own": the owner made or renamed it, so it stays when the AI sorts everything anew.
  CREATE TABLE trade_topics (id INTEGER PRIMARY KEY, name TEXT NOT NULL, own INTEGER NOT NULL DEFAULT 0) STRICT;
  -- "sorted": an AI has looked at it. Without a topic, it fits into none.
  ALTER TABLE competitor_posts ADD COLUMN topic_id INTEGER REFERENCES trade_topics(id) ON DELETE SET NULL;
  ALTER TABLE competitor_posts ADD COLUMN sorted INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX competitor_posts_topic ON competitor_posts (topic_id);
  -- The same for the own posts.
  CREATE TABLE trade_own (post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE, topic_id INTEGER REFERENCES trade_topics(id) ON DELETE SET NULL) STRICT;
  CREATE INDEX trade_own_topic ON trade_own (topic_id);
  -- What the owner wants in the next weekly plan. News about a competitor that is wanted there stays in competitor_events.
  CREATE TABLE plan_wishes (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, topic TEXT NOT NULL, brief TEXT NOT NULL, why TEXT NOT NULL) STRICT;
  `,
  `
  -- What AI assistants answer when customers ask them. "plan": the questions, the models and how often. "cost" is NULL when one price is not known.
  CREATE TABLE asked_runs (
    id INTEGER PRIMARY KEY, at INTEGER NOT NULL, by TEXT NOT NULL CHECK (by IN ('user', 'clock')), plan TEXT NOT NULL, others TEXT NOT NULL DEFAULT '[]', cost REAL, problem TEXT
  ) STRICT;
  -- "question" and "model" are places in the plan of the run.
  CREATE TABLE asked_answers (
    id INTEGER PRIMARY KEY, run_id INTEGER NOT NULL REFERENCES asked_runs(id) ON DELETE CASCADE, question INTEGER NOT NULL, model INTEGER NOT NULL, turn INTEGER NOT NULL,
    text TEXT NOT NULL, sources TEXT NOT NULL, UNIQUE (run_id, question, model, turn)
  ) STRICT;
  `,
  `
  -- Several posts and a letter that answer something a competitor did. "content": the numbers of the posts, and the letter.
  CREATE TABLE competitor_answers (
    id INTEGER PRIMARY KEY, event_id INTEGER REFERENCES competitor_events(id) ON DELETE SET NULL, at INTEGER NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL, cost REAL
  ) STRICT;
  -- Other AI apps that may read this business. "key" is a fingerprint. The key itself is shown once and kept nowhere.
  CREATE TABLE ai_keys (id INTEGER PRIMARY KEY, name TEXT NOT NULL, key TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, used_at INTEGER, app TEXT) STRICT;
  `,
  `
  -- The connection to Meta's ad library. "key" is encrypted, and NULL when it is not connected.
  CREATE TABLE ad_library (id INTEGER PRIMARY KEY CHECK (id = 1), key TEXT, since INTEGER, ends_at INTEGER, problem TEXT, next_at INTEGER NOT NULL DEFAULT 0) STRICT;
  -- The page of a competitor in that library, chosen by the owner.
  CREATE TABLE competitor_ad_pages (
    competitor_id INTEGER PRIMARY KEY REFERENCES competitors(id) ON DELETE CASCADE, page TEXT NOT NULL UNIQUE, name TEXT NOT NULL, read_at INTEGER, next_at INTEGER NOT NULL DEFAULT 0, note TEXT
  ) STRICT;
  -- "ended_at": the day on which the app no longer saw it. "places": the networks, as a list.
  CREATE TABLE competitor_ads (
    id INTEGER PRIMARY KEY, competitor_id INTEGER NOT NULL REFERENCES competitors(id) ON DELETE CASCADE, remote_id TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER,
    title TEXT NOT NULL, text TEXT NOT NULL, places TEXT NOT NULL, UNIQUE (competitor_id, remote_id)
  ) STRICT;
  `,
  `
  -- Who is talked about. "who": the number of a competitor, and 0 for the own business. "words": the names that count, as a list, and NULL for its usual name. "since": when the app began to look.
  CREATE TABLE talk_names (who INTEGER PRIMARY KEY, words TEXT, since INTEGER) STRICT;
  CREATE TABLE talk_feeds (id INTEGER PRIMARY KEY, url TEXT NOT NULL UNIQUE, name TEXT NOT NULL, since INTEGER, read_at INTEGER, next_at INTEGER NOT NULL DEFAULT 0, note TEXT) STRICT;
  -- After a while only the number stays, and what people wrote is emptied. "hidden": it is about somebody else.
  CREATE TABLE talk_mentions (
    id INTEGER PRIMARY KEY, who INTEGER NOT NULL, source TEXT NOT NULL, feed_id INTEGER REFERENCES talk_feeds(id) ON DELETE CASCADE, remote_id TEXT NOT NULL, at INTEGER NOT NULL,
    author TEXT NOT NULL, text TEXT NOT NULL, url TEXT, hidden INTEGER NOT NULL DEFAULT 0, UNIQUE (who, source, remote_id)
  ) STRICT;
  CREATE INDEX talk_mentions_at ON talk_mentions (at);
  `,
  `
  -- The page Ideas. What the own posts teach: "rule" is what to do again. "own": in the words of the owner. "gone": taken out, and kept so that its post is not explained twice.
  CREATE TABLE lessons (
    id INTEGER PRIMARY KEY, at INTEGER NOT NULL, post_id INTEGER REFERENCES posts(id) ON DELETE SET NULL, name TEXT NOT NULL, why TEXT NOT NULL, rule TEXT NOT NULL,
    own INTEGER NOT NULL DEFAULT 0, gone INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX lessons_post ON lessons (post_id);
  -- Old posts that were written new, or that the owner does not want to see again.
  CREATE TABLE reruns (post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE, at INTEGER NOT NULL, new_post INTEGER REFERENCES posts(id) ON DELETE SET NULL, hidden INTEGER NOT NULL DEFAULT 0) STRICT;
  CREATE INDEX reruns_new ON reruns (new_post);
  -- What people ask in the Inbox. "comments": their numbers, as a list. "known": the business profile holds the answer.
  CREATE TABLE questions (
    id INTEGER PRIMARY KEY, at INTEGER NOT NULL, topic TEXT NOT NULL, kind TEXT NOT NULL, people INTEGER NOT NULL, brief TEXT NOT NULL, known INTEGER NOT NULL, comments TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  `,
  `
  -- The own website and the own YouTube, whose news become drafts. "account_id": the YouTube channel. "channels": where the drafts go, empty for the usual ones.
  CREATE TABLE own_sources (
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL, address TEXT NOT NULL UNIQUE, name TEXT NOT NULL, account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
    auto INTEGER NOT NULL DEFAULT 1, channels TEXT NOT NULL DEFAULT '[]', read_at INTEGER, next_at INTEGER NOT NULL DEFAULT 0, problem TEXT
  ) STRICT;
  -- state: old (was there before, or the owner decides), wait, writing, ready, failed, hidden.
  CREATE TABLE own_news (
    id INTEGER PRIMARY KEY, source_id INTEGER NOT NULL REFERENCES own_sources(id) ON DELETE CASCADE, remote_id TEXT NOT NULL, at INTEGER NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL, url TEXT NOT NULL,
    state TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', post_id INTEGER REFERENCES posts(id) ON DELETE SET NULL, UNIQUE (source_id, remote_id)
  ) STRICT;
  CREATE INDEX own_news_post ON own_news (post_id);
  -- What the app counted for one week or month, as it was then. "phone": the bot may tell it. "mail": null, wait, sending, done, or what went wrong.
  CREATE TABLE digests (
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL, from_day TEXT NOT NULL, to_day TEXT NOT NULL, at INTEGER NOT NULL, data TEXT NOT NULL,
    phone INTEGER NOT NULL DEFAULT 0, mail TEXT, tries INTEGER NOT NULL DEFAULT 0, mail_at INTEGER NOT NULL DEFAULT 0, UNIQUE (kind, from_day)
  ) STRICT;
  `,
  `
  -- What is said in a film. "media_id": null when the film stayed on the owner's computer. "heard": so many seconds are written down. "lines": null until all of it is.
  -- No number twice: an open window would take a new film for the deleted one.
  CREATE TABLE films (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, media_id INTEGER UNIQUE REFERENCES media(id) ON DELETE CASCADE, size INTEGER NOT NULL, seconds REAL NOT NULL,
    heard REAL NOT NULL DEFAULT 0, words TEXT NOT NULL DEFAULT '[]', lines TEXT, edited INTEGER NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  ) STRICT;
  -- Parts of it that become short videos. "own": the owner chose or changed it. "media_id": the finished file.
  CREATE TABLE film_clips (
    id INTEGER PRIMARY KEY AUTOINCREMENT, film_id INTEGER NOT NULL REFERENCES films(id) ON DELETE CASCADE, start_at REAL NOT NULL, end_at REAL NOT NULL,
    title TEXT NOT NULL, why TEXT NOT NULL DEFAULT '', own INTEGER NOT NULL DEFAULT 0, media_id INTEGER REFERENCES media(id) ON DELETE SET NULL
  ) STRICT;
  CREATE INDEX film_clips_film ON film_clips (film_id);
  CREATE INDEX film_clips_media ON film_clips (media_id);
  `,
  `
  -- What the owner decided about people who comment often. Who they are is counted anew each time.
  CREATE TABLE regulars (network TEXT NOT NULL, author TEXT NOT NULL, thanked_at INTEGER, hidden INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (network, author)) STRICT;
  -- News websites that the owner chose, and what they wrote in the last days.
  CREATE TABLE trend_sources (id INTEGER PRIMARY KEY, address TEXT NOT NULL UNIQUE, name TEXT NOT NULL, read_at INTEGER, next_at INTEGER NOT NULL DEFAULT 0, problem TEXT) STRICT;
  -- "seen": the AI has looked at it.
  CREATE TABLE trend_news (
    id INTEGER PRIMARY KEY, source_id INTEGER NOT NULL REFERENCES trend_sources(id) ON DELETE CASCADE, remote_id TEXT NOT NULL, at INTEGER NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL, url TEXT NOT NULL,
    seen INTEGER NOT NULL DEFAULT 0, UNIQUE (source_id, remote_id)
  ) STRICT;
  -- News that fit the business. "fits": what works for it and is close to this, in words. "news": the headlines, as a list.
  CREATE TABLE trends (
    id INTEGER PRIMARY KEY, at INTEGER NOT NULL, topic TEXT NOT NULL, why TEXT NOT NULL, fits TEXT NOT NULL, brief TEXT NOT NULL, news TEXT NOT NULL, papers INTEGER NOT NULL, hidden INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  -- People who filled in the newsletter form. They are in the contacts only after they pressed the button behind the link in their email.
  -- state: wait, sending, sent, unknown, failed, done. When it is done, the address is taken out here.
  CREATE TABLE signups (
    id INTEGER PRIMARY KEY, address TEXT NOT NULL, name TEXT NOT NULL, words TEXT NOT NULL, token TEXT NOT NULL UNIQUE, state TEXT NOT NULL, at INTEGER NOT NULL, sent_at INTEGER, done_at INTEGER,
    attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0, error TEXT
  ) STRICT;
  CREATE INDEX signups_address ON signups (address);
  `,
  `
  -- Videos from an AI. state: making, ready, failed, unknown. "job" is its number at the service, "used" its line among the costs of the AI models.
  CREATE TABLE shots (
    id INTEGER PRIMARY KEY, state TEXT NOT NULL, connection_id INTEGER NOT NULL, model TEXT NOT NULL, name TEXT NOT NULL, idea TEXT NOT NULL, shape TEXT NOT NULL, seconds INTEGER NOT NULL, size TEXT NOT NULL,
    photo INTEGER, cost REAL NOT NULL, used INTEGER, job TEXT, next_at INTEGER NOT NULL DEFAULT 0, error TEXT, media_id INTEGER, at INTEGER NOT NULL
  ) STRICT;
  `,
];
/** The last step of the time when the app knew only one business. */
export const ONE_BUSINESS = 15;

/** What all businesses share: the login, the AI models, the connection to a server, and the list of businesses. The same rule applies. */
export const SHARED: string[] = [
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, password TEXT NOT NULL, created_at INTEGER NOT NULL) STRICT;
  CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL) STRICT;
  CREATE TABLE devices (id INTEGER PRIMARY KEY, name TEXT NOT NULL, token TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, seen_at INTEGER) STRICT;
  CREATE TABLE audit (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '{}') STRICT;

  CREATE TABLE llm_connections (
    id INTEGER PRIMARY KEY, provider TEXT NOT NULL, label TEXT NOT NULL, base_url TEXT NOT NULL,
    api_key TEXT, model TEXT NOT NULL, effort TEXT NOT NULL DEFAULT 'auto',
    monthly_limit REAL, price_in REAL, price_out REAL,
    backup_id INTEGER REFERENCES llm_connections(id) ON DELETE SET NULL,
    capabilities TEXT NOT NULL DEFAULT '{}', last_test TEXT, created_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE llm_usage (
    id INTEGER PRIMARY KEY, connection_id INTEGER, model TEXT NOT NULL, purpose TEXT NOT NULL,
    tokens_in INTEGER NOT NULL, tokens_out INTEGER NOT NULL, cost REAL, at INTEGER NOT NULL, business TEXT
  ) STRICT;
  CREATE INDEX llm_usage_at ON llm_usage(connection_id, at);

  -- "id" is random and never used again, so that an old address or a tab that stayed open cannot end up at another business.
  -- "folder" is empty for the business that was there before the app knew several.
  CREATE TABLE businesses (id TEXT PRIMARY KEY, name TEXT NOT NULL, folder TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL) STRICT;
  -- Folders that belong to no business: not ready yet, or not needed any more. Whatever is in this list is deleted.
  CREATE TABLE leftovers (folder TEXT PRIMARY KEY) STRICT;
  -- After everything went back to the computer: the links in letters that were sent from here must go on working.
  CREATE TABLE stop_links (token TEXT PRIMARY KEY, address TEXT NOT NULL, business TEXT NOT NULL) STRICT;
  CREATE TABLE optouts (business TEXT NOT NULL, address TEXT NOT NULL, at INTEGER NOT NULL, source TEXT NOT NULL, PRIMARY KEY (business, address)) STRICT;
  `,
  `
  -- Subscriptions that the owner has signed in to. Several models can use the same one. "client" is the name under which OpenAI knows this sign-in.
  CREATE TABLE ai_accounts (id INTEGER PRIMARY KEY, who TEXT NOT NULL, subject TEXT NOT NULL, client TEXT NOT NULL UNIQUE, keys TEXT, created_at INTEGER NOT NULL) STRICT;
  ALTER TABLE llm_connections ADD COLUMN account_id INTEGER REFERENCES ai_accounts(id) DEFERRABLE INITIALLY DEFERRED;
  `,
];

export function openDb(file: string, steps: string[] = MIGRATIONS): Db {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL;");
  const { user_version: version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  if (version > steps.length) {
    db.close();
    throw new Error("This data was written by a newer version of the app. Please update the app.");
  }
  for (let i = version; i < steps.length; i++) {
    transaction(db, () => {
      db.exec(steps[i]!);
      db.exec(`PRAGMA user_version = ${i + 1}`);
    });
  }
  return db;
}

/** How many steps this file has behind it. */
export function versionOf(file: string): number {
  const db = new DatabaseSync(file);
  try {
    return (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  } finally {
    db.close();
  }
}

/** Deletes a database that nobody has open, with the helpers it has while it is open. */
export function removeDb(file: string): void {
  for (const end of ["", "-wal", "-shm", "-journal"]) fs.rmSync(file + end, { force: true });
}

export function transaction<T>(db: Db, run: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = run();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

type Param = string | number | bigint | null | Uint8Array;

export function all<T>(db: Db, sql: string, ...params: Param[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}

export function one<T>(db: Db, sql: string, ...params: Param[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}

export function run(db: Db, sql: string, ...params: Param[]): { changes: number; id: number } {
  const r = db.prepare(sql).run(...params);
  return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
}
