# syntax=docker/dockerfile:1.7
#
# Frappe HR (this repository) built from source for the EGEN platform: Frappe, ERPNext and Frappe HR all come from git
# and are compiled here, on the public Python / Node / nginx base images. Nothing is pulled from frappe/erpnext images.
# One image, several roles (backend, nginx edge, websocket, workers, scheduler): the compose file chooses the command.
#
#   docker build -f deploy/egen/Dockerfile -t egen-hrms-rh .
#
# Structure and system packages follow frappe_docker's images/custom/Containerfile (MIT); the nginx files are ours
# (deploy/egen/resources) and add the EGEN embedding.
#
# Versions: this tree is Frappe HR 17.0.0-dev (develop), which needs Frappe and ERPNext `develop` (Python 3.14, Node 24).
# Move all three to the same release branch (e.g. version-16) together when you want a stable line.
ARG PYTHON_VERSION=3.14
ARG DEBIAN_BASE=trixie

# ---------------------------------------------------------------- base
FROM python:${PYTHON_VERSION}-slim-${DEBIAN_BASE} AS base

COPY deploy/egen/resources/nginx-template.conf /templates/nginx/frappe.conf.template
COPY deploy/egen/resources/nginx-entrypoint.sh /usr/local/bin/nginx-entrypoint.sh
COPY deploy/egen/resources/egen-embed.sh /usr/local/bin/egen-embed.sh
COPY deploy/egen/resources/sso/ /usr/share/egen/sso/
COPY deploy/egen/resources/egen-guard.sh /usr/local/bin/egen-guard.sh
ENV EGEN_CORE_ROUTE=rh \
    EGEN_GUARD_DEFAULT_EXCLUDE="/jobs /job_application /job-application /api/ /printview" \
    EGEN_GUARD_OUT=/usr/share/nginx/egen/egen-guard.js
COPY deploy/egen/resources/egen-config.json.template /usr/share/egen/egen-config.json.template

ARG INSTALL_WKHTMLTOPDF=true
ARG WKHTMLTOPDF_VERSION=0.12.6.1-3
ARG WKHTMLTOPDF_DISTRO=bookworm
ARG INSTALL_CHROMIUM=true

ARG NODE_VERSION=24
ENV NVM_DIR=/home/frappe/.nvm
ENV NVM_SYMLINK_CURRENT=true
ENV PATH=${NVM_DIR}/current/bin/:${PATH}

RUN useradd -u 1000 -g 0 -d /home/frappe -ms /bin/bash frappe \
    && apt-get update \
    && apt-get install --no-install-recommends -y \
    ca-certificates curl git nginx gettext-base file \
    # weasyprint dependencies
    libpango-1.0-0 libharfbuzz0b libpangoft2-1.0-0 libpangocairo-1.0-0 \
    # backups
    restic gpg \
    # MariaDB / Postgres clients
    mariadb-client less libpq-dev postgresql-client \
    # healthcheck and MIME types
    wait-for-it jq media-types \
    && . /etc/os-release \
    && if [ "$VERSION_CODENAME" = "trixie" ]; then \
        apt-get install --no-install-recommends -y tzdata-legacy; \
    fi \
    # NodeJS
    && mkdir -p ${NVM_DIR} \
    && curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.6/install.sh | bash \
    && . ${NVM_DIR}/nvm.sh \
    && nvm install ${NODE_VERSION} \
    && nvm use ${NODE_VERSION} \
    # Node.js 25+ no longer bundles Corepack; keep Yarn installed separately.
    && if ! command -v corepack >/dev/null 2>&1; then \
        npm install -g corepack@0.36.0 \
        && corepack disable yarn; \
    fi \
    && npm install -g yarn \
    && corepack enable pnpm \
    && nvm alias default ${NODE_VERSION} \
    && rm -rf ${NVM_DIR}/.cache \
    # wkhtmltopdf with patched qt
    && if [ "$INSTALL_WKHTMLTOPDF" != "false" ]; then \
        if [ "$(uname -m)" = "aarch64" ]; then export ARCH=arm64; fi \
        && if [ "$(uname -m)" = "x86_64" ]; then export ARCH=amd64; fi \
        && downloaded_file=wkhtmltox_${WKHTMLTOPDF_VERSION}.${WKHTMLTOPDF_DISTRO}_${ARCH}.deb \
        && curl -fsSLO https://github.com/wkhtmltopdf/packaging/releases/download/$WKHTMLTOPDF_VERSION/$downloaded_file \
        && apt-get install -y "./$downloaded_file" \
        && rm "$downloaded_file"; \
    fi \
    # Chromium (PDF rendering)
    && if [ "$INSTALL_CHROMIUM" != "false" ]; then \
        DEBIAN_FRONTEND=noninteractive apt-get install --no-install-recommends -y chromium-headless-shell; \
    fi \
    && rm -rf /var/lib/apt/lists/* \
    && rm -fr /etc/nginx/sites-enabled/default \
    && mkdir -p /etc/nginx/snippets /usr/share/nginx/egen \
    && pip3 install frappe-bench \
    # Non-root nginx, logs to stdout
    && sed -i '/user www-data/d' /etc/nginx/nginx.conf \
    && ln -sf /dev/stdout /var/log/nginx/access.log && ln -sf /dev/stderr /var/log/nginx/error.log \
    && touch /run/nginx.pid \
    # Arbitrary UID compatibility (GID 0 and group-writable); the EGEN files are rewritten at each start
    && chgrp -R 0 /home/frappe /etc/nginx /var/log/nginx /var/lib/nginx /run /usr/share/nginx/egen \
    && chmod -R g=u /home/frappe /etc/nginx /var/log/nginx /var/lib/nginx /run /usr/share/nginx/egen \
    && chmod 755 /usr/local/bin/nginx-entrypoint.sh /usr/local/bin/egen-embed.sh \
    && chmod 644 /templates/nginx/frappe.conf.template /usr/share/egen/egen-config.json.template

# ---------------------------------------------------------------- builder
FROM base AS builder

RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install --no-install-recommends -y \
    wget libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev libpq-dev libffi-dev liblcms2-dev \
    libldap2-dev libmariadb-dev libsasl2-dev libtiff-dev libwebp-dev pkg-config redis-tools rlwrap tk8.6-dev cron \
    gcc build-essential libbz2-dev \
    && rm -rf /var/lib/apt/lists/*

USER frappe

ARG FRAPPE_PATH=https://github.com/frappe/frappe
ARG FRAPPE_BRANCH=develop
ARG ERPNEXT_PATH=https://github.com/frappe/erpnext
ARG ERPNEXT_BRANCH=develop
ARG CACHE_BUST=""

# This tree is the Frappe HR that gets built, uncommitted changes included: bench installs apps from a git repository,
# so the build context is committed to a throwaway one (the context's own .git is never sent, see the .dockerignore).
COPY --chown=frappe:0 . /tmp/hrms
RUN cd /tmp/hrms \
 && git init -q -b develop \
 && git add -A \
 && git -c user.name=egen-build -c user.email=build@localhost commit -q -m "build input" \
 && printf '[{"url":"%s","branch":"%s"},{"url":"file:///tmp/hrms","branch":"develop"}]' \
      "$ERPNEXT_PATH" "$ERPNEXT_BRANCH" > /tmp/apps.json

# Order matters: ERPNext first (Frappe HR requires it), then this tree.
RUN : "${CACHE_BUST}" \
 && bench init \
      --apps_path=/tmp/apps.json \
      --frappe-branch=${FRAPPE_BRANCH} \
      --frappe-path=${FRAPPE_PATH} \
      --no-procfile \
      --no-backups \
      --skip-redis-config-generation \
      --verbose \
      /home/frappe/frappe-bench \
 && cd /home/frappe/frappe-bench \
 && echo "{}" > sites/common_site_config.json \
 && find apps -mindepth 1 -path "*/.git" | xargs rm -fr \
 && rm -rf /tmp/hrms /tmp/apps.json \
 && chmod -R g=u /home/frappe/frappe-bench

# ---------------------------------------------------------------- backend (the image to run)
FROM base AS backend

USER frappe

COPY --from=builder --chown=frappe:0 /home/frappe/frappe-bench /home/frappe/frappe-bench

WORKDIR /home/frappe/frappe-bench

# Keep the COPY destination group-writable and move assets to image-layer storage
RUN chmod g=u /home/frappe/frappe-bench \
 && cp -r /home/frappe/frappe-bench/sites/assets /home/frappe/frappe-bench/assets \
 && rm -rf /home/frappe/frappe-bench/sites/assets

VOLUME [ \
  "/home/frappe/frappe-bench/sites", \
  "/home/frappe/frappe-bench/logs" \
]

USER root
# Links the image's built assets into the mounted sites volume at start
COPY deploy/egen/resources/main-entrypoint.sh /usr/local/bin/entrypoint.sh
COPY deploy/egen/resources/start.sh /usr/local/bin/start.sh
RUN chmod 755 /usr/local/bin/entrypoint.sh /usr/local/bin/start.sh \
 # The build fails here, not at first start, if the nginx configuration is not valid (embedding on, then off).
 && EGEN_NGINX_CHECK=1 EGEN_FRAME_ANCESTORS="https://core.example.org http://localhost:8080" EGEN_PUBLIC_URL="https://rh.example.org" \
    FRAPPE_SITE_NAME_HEADER=site.example.org /usr/local/bin/nginx-entrypoint.sh \
 && EGEN_NGINX_CHECK=1 FRAPPE_SITE_NAME_HEADER=site.example.org /usr/local/bin/nginx-entrypoint.sh \
 && rm -f /usr/share/nginx/egen/* /etc/nginx/conf.d/frappe.conf \
 && chgrp -R 0 /etc/nginx /usr/share/nginx/egen && chmod -R g=u /etc/nginx /usr/share/nginx/egen

USER frappe
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["start.sh"]

LABEL org.opencontainers.image.title="egen-hrms-rh" \
      org.opencontainers.image.source="https://github.com/amourgit/egen-hrms-rh" \
      org.opencontainers.image.licenses="GPL-3.0-or-later"
