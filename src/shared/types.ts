/** Shapes shared by the server and the web interface. */
import type { Attached } from "./attach.ts";
import type { Hint, Options } from "./options.ts";
import type { Look, Quality } from "./pictures.ts";
import type { PostNumbers } from "./results.ts";

export type Effort = "auto" | "low" | "medium" | "high" | "maximum";
export const EFFORTS: Effort[] = ["auto", "low", "medium", "high", "maximum"];

export interface ProviderInfo {
  id: string;
  name: string;
  group: string;
  baseUrl: string;
  /** False for programs on the user's own computer. */
  needsKey: boolean;
  keyUrl?: string;
  note?: string;
  /** The user has to fill in part of the address. */
  editUrl?: boolean;
  /** The user can sign in on the provider's own page. plan: a subscription pays. key: the page gives an API key. */
  signIn?: "plan" | "key";
}

/** A subscription that pays for the answers. */
export interface AiAccount { id: number; who: string; signedIn: boolean }
export interface AiSignInView {
  stage: "waiting" | "done" | "failed";
  error?: string;
  /** What the user has to bring back by hand, because their browser runs on another device. */
  paste: "address" | "code" | null;
  account?: AiAccount;
  /** The first sign-in with this account. */
  first?: boolean;
  /** Last four characters of the key. */
  hint?: string;
}

export interface ModelInfo {
  id: string;
  name: string;
  /** Effort levels the model accepts. Missing when the provider does not say. */
  efforts?: Effort[];
  priceIn?: number;
  priceOut?: number;
  /** Unix time in seconds. Newer models come first in the list. */
  created?: number;
}

export interface Capabilities {
  /** The provider's own word for the chosen effort. null means: leave the setting out. */
  effortWire?: string | null;
  tools?: boolean;
  json?: boolean;
  vision?: boolean;
}

export type CheckId = "key" | "model" | "answer" | "effort" | "tools" | "data";
export interface CheckResult {
  id: CheckId;
  status: "pass" | "warn" | "fail" | "skip";
  message: string;
}
export interface TestReport {
  at: number;
  ok: boolean;
  checks: CheckResult[];
  summary: string;
}

export interface BusinessView { id: string; name: string; /** Posts that wait for the owner's approval. */ waiting: number; /** Channels that need attention, and posts that did not go out. */ problems: number }
/** What one business used this month. null: businesses that are deleted. */
export interface Usage { business: string | null; cost: number; tokens: number }

export interface Connection {
  id: number;
  /** Its models can open PDF files. */
  readsPdf: boolean;
  provider: string;
  label: string;
  baseUrl: string;
  /** Last four characters only. The full key never leaves the server. */
  keyHint: string | null;
  /** A subscription pays for this model, not an API key. */
  account: AiAccount | null;
  model: string;
  effort: Effort;
  monthlyLimit: number | null;
  priceIn: number | null;
  priceOut: number | null;
  backupId: number | null;
  capabilities: Capabilities;
  lastTest: TestReport | null;
  spentThisMonth: number;
  tokensThisMonth: number;
}

/** A draft that was made from what the owner said in the browser. */
export interface SpokenPost { postId: number; /** What the owner should know about it. */ notes: string[] }
export interface Brain {
  name: string;
  website: string;
  summary: string;
  products: { name: string; description: string; price: string; url: string }[];
  audience: string;
  tone: string;
  avoid: string;
  facts: string[];
  languages: string[];
  countries: string[];
  colors: string[];
  logo: string;
  contact: string;
}

export const EMPTY_BRAIN: Brain = {
  name: "", website: "", summary: "", products: [], audience: "", tone: "", avoid: "", facts: [],
  languages: [], countries: [], colors: [], logo: "", contact: "",
};

export interface ConnectorField {
  key: string;
  label: string;
  type: "text" | "secret" | "url" | "number" | "textarea" | "checkbox" | "select";
  /** For a select. Nothing is chosen in advance unless `value` says so. */
  options?: { value: string; label: string }[];
  /** Asked only when another field has this value. */
  when?: [key: string, value: string];
  required?: boolean;
  placeholder?: string;
  help?: string;
  value?: string;
}

export interface Limits {
  text: number;
  /** Shorter limit that applies when the post has media. */
  textWithMedia?: number;
  /** How the network counts: Bluesky counts visible characters, Threads counts an emoji by its bytes, X counts an emoji or a Chinese character as two, others count UTF-16 units. */
  count?: "graphemes" | "units" | "emojiBytes" | "weighted";
  /** Networks such as Mastodon count every link as a fixed length. */
  linkLength?: number;
  media: number;
  mediaTypes: string[];
  mediaSize: number;
  /** When videos may be larger than pictures. */
  videoSize?: number;
  /** A video cannot share a post with other files. */
  videoAlone?: boolean;
  /** The same for a moving picture. */
  gifAlone?: boolean;
  /** Width divided by height: the narrowest and the widest picture. */
  ratio?: [number, number];
  /** Width times height of the largest picture. */
  pixels?: number;
  hashtags?: number;
  /** Different web addresses in one text. */
  links?: number;
  /** Why this account takes no pictures or videos right now, and what the user can do about it. */
  noMedia?: string;
  needsMedia?: boolean;
  needsTitle?: boolean;
  /** The longest title. Networks without this and without `needsTitle` show no title. */
  title?: number;
  /** Signs that the network takes neither in the title nor in the text. */
  without?: string;
  /** What the owner should know at the moment of approving, for example who will see it. */
  approve?: string;
}

export interface ConnectorInfo {
  network: string;
  name: string;
  description: string;
  fields: ConnectorField[];
  guide: string[];
  limits: Limits;
  /** Networks that need more than a form open their own guide. */
  wizard?: Wizard;
  /** The user signs in on the network's own page. This is the address to which the network sends them back. */
  back?: string;
}
export type Wizard = "meta" | "threads" | "linkedin" | "signin";

/** How far a sign-in on a network's own page is. */
export interface SignInView {
  ticket: string;
  stage: "waiting" | "asking" | "done" | "failed";
  /** asking: whose account it is, and what only the user can decide. */
  who?: string;
  fields?: ConnectorField[];
  account?: Account;
  error?: string;
}

/** A Facebook Page that Meta says the user manages. The keys stay on the server. */
export interface MetaPage {
  id: string;
  name: string;
  /** The user's role on the Page allows posting. */
  canPost: boolean;
  instagram: { id: string; name: string } | null;
  /** Which of the two are connected here already. Connecting again renews the key. */
  connected: ("facebook" | "instagram")[];
}
export interface MetaFound {
  ticket: string;
  pages: MetaPage[];
  /** Permissions that the key lacks. */
  missing: string[];
}
export interface MetaConnected {
  accounts: Account[];
  problems: string[];
}

export interface Account {
  id: number;
  network: string;
  label: string;
  status: "ok" | "error";
  lastError: string | null;
  /** What does not work although the account does, for example because the key lacks a permission. */
  note: string | null;
  limits: Limits;
  /** What the owner usually chooses for posts here, see shared/options.ts. */
  usual: Options;
  /** Settings that do not work with the saved key, and what the owner can do about it. */
  cannot: Record<string, string>;
}

export interface MediaItem {
  id: number;
  name: string;
  mime: string;
  size: number;
  alt: string;
  /** In pixels. null for files added before the app looked at this. */
  width: number | null;
  height: number | null;
  /** How long a video is. null for pictures, and for videos added before the app looked at this. */
  seconds: number | null;
  /** Made by an AI in the picture studio. */
  ai: boolean;
  /** A video that an AI made as a whole. */
  shot?: true;
  /** A slide of a picture series, which can be opened again. */
  series?: true;
  /** The same picture in other shapes. Every network gets the one that suits it. */
  versions: MediaItem[];
}
/** A photo or a video that the owner added. */
export interface Upload extends MediaItem {
  createdAt: number;
  /** How many posts use it. */
  posts: number;
}

export interface PictureModel {
  id: string;
  note: string;
  /** Dollars for one picture, roughly. */
  qualities: { id: Quality; cost: number }[];
}
/** Which AI makes the pictures. */
export interface PictureSetup {
  connectionId: number;
  label: string;
  model: string;
  quality: Quality;
  qualities: PictureModel["qualities"];
}
/** A picture in the studio, with what is known about how it was made. */
export interface Picture extends MediaItem {
  idea: string;
  words: string;
  look: Look;
  /** Dollars for all shapes together. */
  cost: number;
  createdAt: number;
  /** How many posts use it. */
  posts: number;
}
export type PictureEvent = { type: "picture"; picture: Picture } | { type: "error"; text: string } | { type: "end" };

export type PostStatus = "draft" | "review" | "approved" | "finished";
export type TargetStatus =
  | "idle" // waiting for approval
  | "queued" // approved, waiting for its time
  | "sending"
  | "sent"
  | "failed"
  | "unknown" // cut off while sending: it may or may not be online
  | "missed" // the app was off at the planned time
  | "assist" // ready for a person to post
  | "done" // a person posted it
  | "skipped"
  | "removed"; // it was online, and the owner deleted it there

/** Who can change or delete a post that is online: the app, only a person on the network itself, or nobody. */
export interface Way {
  by: "app" | "hand" | "no";
  note?: string;
}

export interface Target {
  id: number;
  network: string;
  networkName: string;
  accountId: number | null;
  accountLabel: string | null;
  assisted: boolean;
  /** Its own title and text. null: the same as the post. */
  title: string | null;
  text: string | null;
  /** Its own pictures or video. null: the same files as the post. Empty: none. */
  media: MediaItem[] | null;
  /** Settings that were chosen for this post on this channel. null: none. */
  options: Options | null;
  /** All settings that count, with the usual ones of the channel. After the approval, exactly what was approved. */
  settled: Options;
  /** The owner's own cover, and the PDF that goes out instead of pictures. */
  cover: MediaItem | null;
  paper: MediaItem | null;
  /** What would look better there, and what the app can put right. */
  hints: Hint[];
  /** The text with marked links, as it goes out or went out. null: no link has a mark. */
  marked: string | null;
  status: TargetStatus;
  remoteUrl: string | null;
  error: string | null;
  sentAt: number | null;
  editedAt: number | null;
  removedAt: number | null;
  /** Only while people can see the post there. */
  online: { edit: Way; remove: Way; media: boolean } | null;
  problems: string[];
  /** How the post did there. */
  result: PostNumbers | null;
  /** The app reads the numbers itself. */
  automatic: boolean;
}

export interface Post {
  id: number;
  title: string;
  campaign: string;
  text: string;
  media: MediaItem[];
  status: PostStatus;
  scheduledAt: number | null;
  /** The same moment on the business's clock, "2026-12-24T09:30". */
  scheduledLocal: string | null;
  author: "user" | "agent";
  targets: Target[];
  updatedAt: number;
}

export interface TargetInput {
  network: string;
  accountId?: number | null;
  text?: string | null;
  /** null: the title of the post. Missing: as it is. */
  title?: string | null;
  /** null: only the usual ones. Missing: as they are. */
  options?: Options | null;
  /** Files for this channel alone. null: those of the post. Missing: as they are. */
  mediaIds?: number[] | null;
}

/** Cards below an answer: posts, tools that were built, and things that wait for a yes. */
export interface ShownCards {
  posts?: number[];
  tools?: string[];
  requests?: number[];
  pictures?: number[];
  videos?: number[];
  /** Suggestions for skills. */
  skills?: number[];
}

export type ChatEvent =
  | { type: "text"; text: string }
  | ({ type: "tool"; id: string; name: string; label: string; state: "running" | "done" | "error" } & ShownCards)
  | { type: "notice"; text: string }
  | { type: "error"; text: string }
  | { type: "end" };

export interface ChatView {
  id: number;
  title: string;
  updatedAt: number;
}
export interface ChatMessageView {
  id: number;
  role: "user" | "assistant";
  text: string;
  tools: ({ name: string; label: string; error: boolean } & ShownCards)[];
  /** What the owner added to the message. */
  attached?: Attached[];
  /** The same text and tools in the order in which they came. Only for answers. */
  steps?: { text: string; tools: ChatMessageView["tools"] }[];
}

/** The second entrance, for other devices in the same Wi-Fi. */
export interface WifiView {
  on: boolean;
  /** What to type on the other device. */
  addresses: string[];
  /** Why no other device can open the app although it is on. */
  problem: string | null;
  /** When another device last reached the app. */
  seen: number | null;
}
