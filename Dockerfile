# Tidehold as one small container: the built game and the relay for shared play, on port 8080.
#
# The game is built before the image is, so the image build is a copy and never runs npm:
#
#   npm run build
#   docker build -t tidehold .
#   docker run --rm -p 8080:8080 tidehold        ->  http://localhost:8080/
#
# The `deploy` branch of the repository holds exactly what this file copies, built by CI from main,
# so a server can build the image straight from that branch (see "Deploying" in the README).
FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=8080

WORKDIR /app
COPY server/serve.mjs server/relay.mjs server/ws.mjs ./server/
COPY dist ./dist

# Nothing is written at run time, so the container can run read-only, as an ordinary user.
USER node
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1

# The heap is held under the 256 MB a deployment gives the container; see MAX_ROOMS and MAX_LOG_MIB in serve.mjs.
CMD ["node", "--max-old-space-size=192", "server/serve.mjs"]
