/** The permissions that the user switches on in their Meta app, and asks for in the key. */
export const META_PERMISSIONS = ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "business_management", "instagram_basic", "instagram_content_publish"];
/** Only for the Metrics page. Posting works without them. */
export const META_RESULTS = ["read_insights", "pages_read_user_content", "instagram_manage_insights"];
/** Only for deleting posts on Instagram from this app. Facebook needs nothing more for that. */
export const META_DELETE = ["instagram_manage_contents"];
/** Only for the Inbox: reading comments and answering them. Facebook also needs pages_read_user_content for it. */
export const META_INBOX = ["pages_manage_engagement", "instagram_manage_comments"];
/** Threads has permissions of its own, in a Meta app of its own. Every key has threads_basic already. */
export const THREADS_POST = "threads_content_publish";
export const THREADS_RESULTS = "threads_manage_insights";
export const THREADS_DELETE = "threads_delete";
/** Only for the Inbox: the first one reads what people answer, the second one answers them. */
export const THREADS_READ = "threads_read_replies";
export const THREADS_REPLY = "threads_manage_replies";
/** What each network cannot do without. business_management only helps with Pages inside a business portfolio. */
export const META_NEEDS = {
  facebook: ["pages_show_list", "pages_read_engagement", "pages_manage_posts"],
  instagram: ["pages_show_list", "pages_read_engagement", "instagram_basic", "instagram_content_publish"],
} as const;
