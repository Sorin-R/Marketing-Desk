/** What the settings say about each editor: how to get a key, and what is sent there. */
import type { ReactNode } from "react";
import { EDITORS, type EditorId } from "../shared/editor.ts";

export interface EditorGuide { needs: string; steps: (address: ReactNode) => ReactNode[]; sent: ReactNode[]; usage: string; whenRemoved: string; otherAddress: string }

export const GUIDES: Record<EditorId, EditorGuide> = {
  qboboo: {
    needs: "You need a free account and a key of your own. That takes about five minutes:",
    steps: (address) => [
      <>Open <a href={EDITORS.qboboo.dashboard} target="_blank" rel="noreferrer">the dashboard of Qboboo</a> and fill in <strong>Create your account</strong>.</>,
      <>As <strong>Website origin</strong>, enter exactly this address: {address}</>,
      <>Under <strong>API keys</strong>, press <strong>New key</strong>, then <strong>Create key</strong>. Copy it right away, because it is shown only once.</>,
      <>Paste it here.</>,
    ],
    sent: [
      "The photo or video that you open in the editor. Videos are finished on the computers of Qboboo.",
      "Drafts, with their original files, until you delete them. Finished videos are kept there for about a day.",
      "Qboboo calls its editor a test version and asks for material that is not confidential. So do not edit anything private there.",
      "Your posts, contacts, channels and other keys are not sent. Qboboo knows this business only by a random number.",
      "When you open the editor, this page loads a small program from Qboboo that shows it. It is not loaded at any other time.",
    ],
    usage: "Photos do not count as finished videos. All plans of Qboboo are free, and you choose a larger one in its dashboard, under Subscription.",
    whenRemoved: "Your drafts stay at Qboboo, and are here again when you connect the same account.",
    otherAddress: "An account works with one address only. For this address, make another free account and put its key here.",
  },
};
