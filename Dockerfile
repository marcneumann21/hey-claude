FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends jq procps tini ca-certificates \
 && rm -rf /var/lib/apt/lists/*

RUN npm install -g @anthropic-ai/claude-code && npm cache clean --force

COPY . /opt/hey-claude
RUN cd /opt/hey-claude/core/alexa && npm ci --omit=dev

COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh \
 && mkdir -p /data && chown node:node /data

USER node
ENV HEY_CLAUDE_ROOT=/data/app
ENTRYPOINT ["tini", "-g", "--", "/usr/local/bin/entrypoint.sh"]
CMD ["run"]
