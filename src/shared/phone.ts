/** What the app writes to the owner's phone. */
export interface Tell {
  /** Posts that wait for a yes, with buttons. */
  ask: boolean;
  /** A post that did not go out, or a channel that stopped working. */
  problems: boolean;
  /** Posts that are online now. These come without a sound. */
  online: boolean;
  /** A text, a voice note or a photo that the owner sends becomes a draft. */
  ideas: boolean;
}

export interface PhoneView {
  /** The name of the owner's bot in Telegram, without the @. */
  bot: string | null;
  /** The only person who may approve there. */
  person: { name: string; since: number } | null;
  /** Shown until the owner sends it to the bot. */
  code: { code: string; until: number; link: string } | null;
  problem: string | null;
  tell: Tell;
  /** Why no idea can become a post yet, and whether voice notes are understood. */
  ideas: { missing: string | null; voice: boolean };
}
