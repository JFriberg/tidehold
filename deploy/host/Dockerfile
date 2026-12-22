# The two programs a site runs to keep its games up to date by itself, on the stock Node image: fetch.mjs, which
# fetches the games' published branches, and run.sh, which runs a game's server from what was fetched. The site's
# list of games goes in with them.
#
# A site builds this from its own copy of this folder (see deploy/compose.yml). Nothing of a game's is in it, and
# nothing of a game's is ever built: a game arrives as files, into the folder below.
FROM node:22-alpine

# Which list to copy in; CI has one of its own.
ARG LIST=games.txt
COPY fetch.mjs run.sh /host/
COPY ${LIST} /host/games.txt

# Where the games are kept. A volume that is mounted here while still empty takes this folder's owner, which is what
# lets fetch.mjs write to it as an ordinary user.
RUN mkdir /live && chown node:node /live

USER node
