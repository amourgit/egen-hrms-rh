import frappe
from frappe.rate_limiter import rate_limit


@frappe.whitelist(allow_guest=True, methods=["POST"])  # nosemgrep: guest-whitelisted-method
@rate_limit(limit=60, seconds=60)
def oauth_providers():
	from frappe.utils.html_utils import get_icon_html
	from frappe.utils.oauth import get_oauth2_authorize_url, get_oauth_keys
	from frappe.utils.password import get_decrypted_password

	out = []
	providers = frappe.get_all(
		"Social Login Key",
		filters={"enable_social_login": 1},
		fields=["name", "client_id", "base_url", "provider_name", "icon"],
		order_by="name",
	)

	for provider in providers:
		client_secret = get_decrypted_password("Social Login Key", provider.name, "client_secret")
		if not client_secret:
			continue

		if provider.client_id and provider.base_url and get_oauth_keys(provider.name):
			out.append(
				{
					"name": provider.name,
					"provider_name": provider.provider_name,
					"auth_url": get_oauth2_authorize_url(provider.name, "/hrms"),
					"icon": provider.icon,
				}
			)

	return out


@frappe.whitelist(allow_guest=True, methods=["GET"])  # nosemgrep: guest-whitelisted-method
@rate_limit(limit=60, seconds=60)
def keycloak_silent_login():
	"""Start the Keycloak OIDC flow with prompt=none (EGEN embed silent SSO)."""
	from frappe.utils import oauth as frappe_oauth

	if "keycloak" not in frappe_oauth.get_oauth2_providers():
		frappe.throw("Keycloak social login is not configured", frappe.DoesNotExistError)

	flow = frappe_oauth.get_oauth2_flow("keycloak")
	auth_url_data = frappe_oauth.get_oauth2_providers()["keycloak"].get("auth_url_data", {})
	state = frappe_oauth.create_oauth_state("/hrms")

	data = {
		"redirect_uri": frappe_oauth.get_redirect_uri("keycloak"),
		"state": state,
	}
	data.update(auth_url_data)
	data["prompt"] = "none"

	frappe.local.response["type"] = "redirect"
	frappe.local.response["location"] = flow.get_authorize_url(**data)


@frappe.whitelist(allow_guest=True, methods=["POST"])  # nosemgrep: guest-whitelisted-method
def backchannel_logout(logout_token: str | None = None):
	"""OpenID Connect Back-Channel Logout: Keycloak ends every session of the signed-out user."""
	import jwt

	key = frappe.get_doc("Social Login Key", "keycloak")
	issuer = (key.base_url or "").rstrip("/")
	try:
		jwks = jwt.PyJWKClient(f"{issuer}/protocol/openid-connect/certs")
		claims = jwt.decode(
			logout_token,
			jwks.get_signing_key_from_jwt(logout_token).key,
			algorithms=["RS256", "ES256", "PS256"],
			audience=key.client_id,
			issuer=issuer,
			options={"require": ["iat", "iss", "aud"]},
		)
	except jwt.PyJWTError:
		frappe.throw("Invalid logout token", frappe.AuthenticationError)

	events = claims.get("events") or {}
	if "http://schemas.openid.net/event/backchannel-logout" not in events or "nonce" in claims:
		frappe.throw("Not a logout token", frappe.AuthenticationError)

	user = claims.get("sub") and frappe.db.get_global(f"egen_oidc_sub:{claims['sub']}")
	if user:
		frappe.sessions.clear_sessions(user=user, force=True)
