FROM node:22-alpine AS build
WORKDIR /app
RUN --mount=type=bind,source=frontend,target=/source,readonly \
    --mount=type=tmpfs,target=/root/.npm \
    --mount=type=tmpfs,target=/app/node_modules \
    --mount=type=secret,id=proxy_ca,required=false \
    if [ -f /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    cp -R /source/. . && npm ci && npm run build \
    && chmod -R a+rX dist
FROM nginx:1.28-alpine
COPY nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
