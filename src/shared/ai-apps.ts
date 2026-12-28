/** Other AI apps, such as Claude or ChatGPT on this computer, that may read one business. */
export interface AiAppsView {
  keys: { id: number; name: string; createdAt: number; usedAt: number | null; /** How the app calls itself. */ app: string | null }[];
  /** Where they find the app. */
  address: string;
  /** For apps that start a program instead of opening an address. null: this copy runs on a server. */
  program: { command: string; file: string } | null;
  /** What they can see, in the words of the owner. */
  sees: string[];
}
export const MOST_AI_KEYS = 10;
/** The name under which the other apps know this one. */
export const MCP_NAME = "marketing-desk";
