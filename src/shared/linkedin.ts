/** The permissions to tick when making a key for a personal profile. The first two say whose profile it is. */
export const LINKEDIN_SCOPES = ["openid", "profile", "w_member_social"];
/** The same for a company page. LinkedIn gives these only to apps that it has checked. */
export const LINKEDIN_PAGE_SCOPES = ["rw_organization_admin", "w_organization_social", "r_organization_social"];
/** LinkedIn gives no key that renews itself, except to a few partners. */
export const LINKEDIN_KEY_DAYS = 60;
