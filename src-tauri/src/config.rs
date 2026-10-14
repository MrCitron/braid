pub const GITLAB_URL: &str = "https://gitlab.com";

// The OAuth application id is not here: each user creates their own GitLab application and
// enters its id in the app (public client, PKCE, no secret).
pub const OAUTH_REDIRECT_PORT: u16 = 51789;
pub const OAUTH_SCOPES: &str = "api read_user";

pub const KEYRING_SERVICE: &str = "com.metinosman.braid";
pub const KEYRING_USER: &str = "gitlab-oauth";

pub fn redirect_uri() -> String {
    format!("http://127.0.0.1:{OAUTH_REDIRECT_PORT}/callback")
}
