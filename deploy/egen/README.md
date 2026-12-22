# Frappe HR for EGEN: build, deploy, embed, directory

Everything here builds **from this tree**: Frappe and ERPNext come from git, Frappe HR is this repository (uncommitted
changes included), all compiled in the image build. Nothing is pulled from `frappe/erpnext` images; only public base
images (Python, nginx, MariaDB, Redis) are used.

| Part | Where | Role |
| --- | --- | --- |
| image | `deploy/egen/Dockerfile` target `backend` | one image for every role: gunicorn, nginx edge, websocket, workers, scheduler (the compose file picks the command). The build fails if the nginx configuration is invalid |
| compose | `deploy/egen/docker-compose.yml` | MariaDB, Redis x2, one-shot `configurator` and `create-site`, `backend`, `websocket`, `queue-short/long`, `scheduler`, `frontend` (nginx, the only published service, on loopback by default) |
| CI | `.github/workflows/egen-images.yml` | runs the three test files, builds the image on every change, publishes `ghcr.io/<owner>/egen-hrms-rh` (`sha-…`, `latest`) from the default branch |

Structure and system packages follow frappe_docker's `images/custom/Containerfile` and compose files (MIT). The nginx
template and entrypoint are copies of theirs with two EGEN additions, kept small so they can be re-synced.

## Build and run

```bash
cd deploy/egen
cp .env.example .env     # set DB_PASSWORD and ADMIN_PASSWORD (openssl rand -hex 24)
docker compose up -d --build
```

The first build is long (Frappe, ERPNext, Frappe HR and their front-ends are compiled). `create-site` then creates the
site `SITE_NAME` with ERPNext and Frappe HR; follow it with `docker compose logs -f create-site`. Open
`http://localhost:8090`, sign in as `Administrator` with `ADMIN_PASSWORD`, and finish the setup wizard (company,
country, language: choose French there).

Build the image alone from the repository root: `docker build -f deploy/egen/Dockerfile -t egen-hrms-rh .`

**Versions.** This tree is Frappe HR `17.0.0-dev` (branch `develop`), which needs Frappe and ERPNext `develop`
(Python 3.14, Node 24). `FRAPPE_BRANCH` and `ERPNEXT_BRANCH` (build args, `.env`) select them. `develop` moves every day:
for a stable line, move this fork, Frappe and ERPNext together to the same release branch (for example `version-16`,
with `PYTHON_VERSION=3.14` or whatever that branch requires), and do not mix lines.

## Embedding in the EGEN Core (iframe)

Off by default: with both variables empty, Frappe HR keeps refusing to be framed.

| Variable | Role |
| --- | --- |
| `EGEN_FRAME_ANCESTORS` | Shell origin(s) allowed to frame the app. Space or comma separated. The Core is `http://egen.com` (and `http://esm.egen.com`). |
| `EGEN_PUBLIC_URL` | Public URL of this app (`http://rh.egen.com`). Published as `/egen-config.json`; also the site's `host_name`. |
| `EGEN_PLAIN_HTTP_DOMAINS` | Domains (and subdomains) where plain http is accepted in the two values above. Default `egen.com`; https is always accepted, and so is http on localhost. |

An origin is a bare `scheme://host[:port]`: a path, credentials, or a look-alike host (`notegen.com`,
`egen.com.evil.org`) is refused and logged at start.

The desk sends no anti-framing header itself: nginx does (`X-Frame-Options: SAMEORIGIN`). With embedding on, the edge
replaces it by `Content-Security-Policy: frame-ancestors 'self' <origins>`, publishes the allowed origins
(`/egen-host-origins.json`) and the declaration (`/egen-config.json`). The desk and the login page then connect to the
Core through the embed SDK (`hrms/public/js/egen/`), only when they run inside an iframe, and ask for **navigation**
only: the Core's address bar and the desk's show the same page (Frappe's router works on the History API). Language,
theme and notifications stay Frappe's own; users sign in to Frappe, not through the Core.

Web forms published by Frappe set their own `frame-ancestors`; the browser applies both policies, so a public web form
is framable by the Core only if it also lists the Core in its "Allowed embedding domains".

**Domain and routing.** The platform lives on `egen.com`: the Core is `egen.com` (and `esm.egen.com`), this app is
`rh.egen.com`. The compose file joins the external network `gateway-network` (create it once with
`docker network create gateway-network`; Traefik is on it) and carries the Traefik labels for `APP_HOST`. For a browser
that does not resolve `*.egen.com` yet, map it in the hosts file to the Traefik host. Plain http is what runs today; when
TLS ends at Traefik, switch the URLs above to https and set `TRUST_UPSTREAM_FORWARDED_PROTO=on`.

**Cookies.** Inside an iframe, a cross-site cookie is dropped by browsers, and Frappe's session cookie (`sid`) is
`SameSite=Lax`. `rh.egen.com` and `egen.com` share the registrable domain, so the session holds in the frame. Keep every
EGEN app on a subdomain of the Core's domain.

In the Core's `external-apps.json` (`embed` array) the app is approved at `http://rh.egen.com`, then
`yarn external:sync` and a Shell restart.

## Directory: OpenLDAP and Keycloak, without duplicating people

The directory owns **identity** (login, e-mail, groups); Frappe HR owns **employment** (contract, position, pay, leave).
Two sign-in paths exist in Frappe; use either, or both.

**Keycloak (OIDC)**: *Integrations > Social Login Key > New*, provider `Keycloak` (built in). Fill `provider_name`,
`client_id`, `client_secret`, and `base_url` = `https://<keycloak>/realms/<realm>`. The endpoints and
`user_id_property = preferred_username` are pre-filled. In Keycloak, create a confidential client whose valid redirect
URI is `<EGEN_PUBLIC_URL>/api/method/frappe.integrations.oauth2_logins.login_via_keycloak`. Frappe matches users by
e-mail: if it reports an unverified e-mail, have Keycloak send `email_verified: true` (or set
`trust_email_without_verified_claim` on the key, knowing that you then trust the directory's e-mails).

**LDAP (direct to OpenLDAP, or to the directory Keycloak federates)**: *Integrations > LDAP Settings*. Fields:
`ldap_server_url`, `base_dn` and `password` (the bind account), `ldap_search_string` (for example `(uid={0})`),
`ldap_username_field`, `ldap_email_field`, the name fields, `ldap_group_field` and `ldap_groups` (directory group to
Frappe role), `ldap_search_path_user` / `ldap_search_path_group`, and `ssl_tls_mode` (use TLS).
Set `do_not_create_new_user` if only accounts created on purpose may sign in.

**An LDAP or Keycloak sign-in creates a Frappe *User*, not an *Employee*.** Link the two with a stable key
(`employeeNumber` or `uid`, stored in the Employee's `user_id` / `employee_number`), and create or update Employee
records from the directory with a sync (an n8n workflow calling Frappe's REST API, or midPoint when you need joiner /
mover / leaver rules). Keep the HR system the source of truth for the employment lifecycle and the directory for the
identity: neither side re-types the other's data.

### EGEN deployment (configured on the `hrms.localhost` site, kept in its database)

- **Keycloak client `hrms`** (realm `egen`, confidential): redirect URI
  `<EGEN_PUBLIC_URL>/api/method/frappe.integrations.oauth2_logins.login_via_keycloak`, no PKCE (Frappe/rauth does not
  do it — do not set `pkce.code.challenge.method` on the client).
- **Social Login Key `keycloak`**: provider preset `Keycloak`, `base_url` =
  `http://auth.egen.com/authentification/realms/egen`, `client_id`/`client_secret` of the client, `sign_ups = Allow`,
  `trust_email_without_verified_claim = 1`.
- **`email_verified`**: Keycloak emits `false` for LDAP users and Frappe refuses the login on an explicit `false`.
  Fixed at the source: a `hardcoded-attribute-mapper` named `email-verified-true` (`user.model.attribute =
  emailVerified`, `attribute.value = true`) on **both** LDAP federation providers of the realm. jdoe was also set
  `emailVerified = true` once via the admin API.
- **LDAP Settings** (direct OpenLDAP): `ldap_server_url = ldap://192.168.1.77:1389` (published port; the backend
  cannot resolve the `openldap` hostname), `base_dn` = the **bind DN** `cn=admin,dc=civitas,dc=ga` (Frappe reuses this
  field as the bind DN — the search bases are the `ldap_search_path_*` fields), `password` = the OpenLDAP admin
  password, `ldap_search_string = (uid={0})`, fields `uid`/`mail`/`givenName`/`sn`, search path
  `ou=users,dc=civitas,dc=ga`, `default_user_type = System User`, `default_role = Desk User` (a System User needs a
  desk-access role or Frappe demotes it), `do_not_create_new_user = 0`.
- **System Settings**: `allow_login_using_user_name = 1` so the login form accepts `jdoe` as well as the e-mail.
- **`hrms/auth.py` + `on_social_login` hook** (this fork): on a Keycloak login it sets `username =
  preferred_username`, `user_type = System User`, role `Desk User`, links an unlinked `Employee` by e-mail
  (`personal_email`/`company_email`) and then adds `Employee Self Service` + `Employee` — ERPNext strips those two
  roles on every User save while no Employee is linked (`validate_employee_role`), so they are only kept for actual
  employees. Non-employee SSO users keep `Desk User` only.
- Both paths converge on the same User: matching is by e-mail (`john.doe@civitas.ga`), so an SSO login and an LDAP
  form login land on the same account.

These settings live in the site database (`sites` volume), not in `extra.env`: recreating the stack keeps them;
recreating the **site** (`create-site` on an empty `sites` volume) loses them — re-run the steps above.

## Keeping up with upstream

```bash
git remote add upstream https://github.com/frappe/hrms.git   # once
git fetch upstream
git merge upstream/develop    # or the release branch you follow; re-run the checks below
```

Our changes stay small and isolated: `deploy/egen/`, `.github/workflows/egen-images.yml`,
`hrms/public/js/egen/`, `hrms/auth.py` + the `on_social_login` line in `hrms/hooks.py`, `app_include_js` /
`web_include_js` in `hrms/hooks.py`, one dependency (`@egen-civitas/esm-embed-client`) in `package.json` and
`yarn.lock`. You now own security fixes for this fork: follow the Frappe and Frappe HR security advisories.

## Licence

Frappe HR is GPL-3.0 (`license.txt`, `hrms/hooks.py`). Giving a modified copy to a client (an image, a source archive)
obliges you to give that client the corresponding source of your modifications under the same licence; running it for
your own organisation does not. ERPNext and Frappe are GPL-3.0 and MIT respectively. Keep the licence files in the image
and the upstream notices intact.

## Checks

```bash
node deploy/egen/check-dockerignore.mjs                          # every file the build needs reaches the context
node --test deploy/egen/resources/egen-embed.test.mjs            # edge embedding script
node --test hrms/public/js/egen/egen_integration.test.mjs        # desk integration
```
