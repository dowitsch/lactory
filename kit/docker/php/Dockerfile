# App image: PHP 8.4 (FPM + Nginx) with Node for Vite/Wayfinder.
FROM node:24-bookworm-slim AS node

FROM serversideup/php:8.4-fpm-nginx-bookworm

USER root

ARG USER_ID=1000
ARG GROUP_ID=1000

# librsvg2-bin → rsvg-convert: SVG→PNG for PWA icons (dev image only; `make svg-png`).
RUN install-php-extensions intl bcmath pcntl pdo_pgsql pgsql redis exif gd \
    && apt-get update \
    && apt-get install -y --no-install-recommends postgresql-client git unzip librsvg2-bin \
    && rm -rf /var/lib/apt/lists/*

# Node + npm from the official image (Vite dev server + wayfinder need PHP and Node together).
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -s /usr/local/lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx

# Match host uid/gid so bind-mounted files stay owned by you.
RUN docker-php-serversideup-set-id www-data ${USER_ID}:${GROUP_ID} \
    && docker-php-serversideup-set-file-permissions --owner ${USER_ID}:${GROUP_ID} --service nginx \
    && mkdir -p /var/www/html/node_modules \
    && chown www-data:www-data /var/www/html/node_modules

USER www-data
