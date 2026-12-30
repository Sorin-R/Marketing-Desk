/** People who comment often. Shared by the server and the web interface. */

/** So many days back the app counts, because the Inbox keeps comments for as long. */
export const REGULAR_DAYS = 90;
/** Somebody is a regular with so many comments, under so many different posts. */
export const REGULAR_COMMENTS = 3;
export const REGULAR_POSTS = 2;

export interface Regular {
  network: string;
  networkName: string;
  author: string;
  /** The network gives every person a name of their own. Without it, two people with the same name count as one. */
  sure: boolean;
  comments: number;
  posts: number;
  lastLocal: string;
  /** What they wrote last. */
  last: { text: string; post: string; url: string | null };
  /** The newest conversation in which they have the last word, so that an answer reaches them. null: there is none. */
  talk: number | null;
  /** They were unhappy the last time. A thank-you would be the wrong answer. */
  unhappy: boolean;
  /** Their last comment waits in the Inbox. */
  waiting: boolean;
  contact: { id: number; name: string; sure: boolean } | null;
  /** When the owner thanked them, on the business's clock. null: not in the last 90 days. */
  thankedLocal: string | null;
}
export interface RegularsView { list: Regular[]; /** Those the owner took off the list. */ hidden: number; /** People who wrote at least once in this time. */ people: number; /** At least one channel can be read. */ channels: boolean; hasAi: boolean }
export interface ThankYou { text: string; verify: string[]; cost: number | null }
