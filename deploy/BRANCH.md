# Tidehold, built

This branch is written by CI and holds one commit: the game as built from `main` (`dist/`), the small server
that serves it (`server/`), and a `Dockerfile` for whoever wants the two in a container. Nothing here is edited
by hand; every push to `main` that passes its tests replaces it. `dist/version.json` says which commit of `main`
this one was built from.

**Do not delete this branch, and do not push to it by hand.** A site that serves the game fetches its files from
here, looking once a minute: what is on this branch is what such a site serves, a minute or two after it lands.

To run it, with Node 20 or newer and nothing to install:

```
node server/serve.mjs
```

Or as a container:

```
docker build -t tidehold https://github.com/JFriberg/tidehold.git#deploy
docker run --rm -p 8080:8080 tidehold
```

The source, and how a site fetches and serves the game by itself, are on `main`: see "Deploying" in its README.
