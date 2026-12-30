/** The form with which people ask for the newsletter. Shared by the server and the web interface. */

/** The link in the email works for so many days. After that, everything about this person is deleted. */
export const LINK_DAYS = 7;
/** So many emails go out in 24 hours at most, whoever fills in the form. */
export const MOST_LETTERS = 200;

/** Every word that people see. The name of the business stands in them, so each language works. */
export interface FormWords {
  heading: string;
  text: string;
  emailLabel: string;
  nameLabel: string;
  /** What people say yes to. It is kept with each contact as proof. */
  consent: string;
  privacyLabel: string;
  button: string;
  thanksHeading: string;
  thanksText: string;
  subject: string;
  letter: string;
  letterFoot: string;
  confirmHeading: string;
  confirmButton: string;
  doneHeading: string;
  doneText: string;
  oldText: string;
  wrongText: string;
}
export type FormWord = keyof FormWords;
/** The longest text for each. Those above 200 letters are written in a large field. */
export const WORD_LENGTH: Record<FormWord, number> = {
  heading: 100, text: 500, emailLabel: 60, nameLabel: 60, consent: 220, privacyLabel: 60, button: 40, thanksHeading: 100, thanksText: 400, subject: 100, letter: 800, letterFoot: 400,
  confirmHeading: 100, confirmButton: 60, doneHeading: 100, doneText: 400, oldText: 300, wrongText: 200,
};
export const FORM_WORDS = Object.keys(WORD_LENGTH) as FormWord[];

export const firstWords = (business: string): FormWords => {
  const b = business.trim() || "us";
  return {
    heading: `News from ${b}`, text: "Get our news and offers by email.", emailLabel: "Your email address", nameLabel: "Your first name (if you like)",
    consent: `Yes, I would like to get news and offers from ${b} by email. I can stop at any time.`, privacyLabel: "How we handle your data", button: "Sign up",
    thanksHeading: "One more step", thanksText: "We sent you an email. Open it and press the link, so that we know the address is yours. If nothing comes, look in the spam folder.",
    subject: `Please confirm: news from ${b}`, letter: `Hello,\n\nsomebody signed up for the news from ${b} with this email address. If that was you, please confirm it with this link:`,
    letterFoot: `If it was not you, you need to do nothing. You then get no more emails, and your address is deleted after ${LINK_DAYS} days.`,
    confirmHeading: `Get the news from ${b}?`, confirmButton: "Yes, sign me up", doneHeading: "You are on the list", doneText: "Thank you. You can stop at any time with the link in each email.",
    oldText: "This link no longer works. Please fill in the form once more.", wrongText: "Please check the email address.",
  };
};

export interface FormInput {
  words: FormWords;
  /** The language of the words, for browsers and screen readers, such as "en". */
  lang: string;
  color: string;
  /** The address of the privacy page. Empty: none. */
  privacy: string;
  askName: boolean;
  /** New people go into this group. */
  group: string;
}
export interface SignUpView {
  form: FormInput;
  on: boolean;
  /** This copy has an address on the internet that others can open. */
  online: boolean;
  hasMail: boolean;
  hasAi: boolean;
  link: string | null;
  code: string | null;
  /** People who pressed the link in the last 90 days, and those who have not pressed it yet. */
  confirmed: number;
  waiting: number;
  /** Emails that did not arrive in the last days. */
  failed: number;
  problem: string | null;
  /** Suggestions from the business profile. */
  languages: string[];
}
export interface WrittenForm { words: FormWords; lang: string; verify: string[]; cost: number | null }
