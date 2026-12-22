# Tidehold, built

This branch is written by CI and holds one commit: the game as built from `main`, the small server that
serves it (`server/`), and the `Dockerfile` that puts the two in a container. Nothing here is edited by
hand; every push to `main` that passes its tests replaces it.

**Do not delete this branch.** A site that serves the game builds its image from here each time it
deploys, and a deploy that cannot find the branch fails.

A server builds the image straight from this branch, without npm:

```
docker build -t tidehold https://github.com/JFriberg/castle-story.git#deploy
docker run --rm -p 8080:8080 tidehold
```

The source, and how a site serves the game from a folder, are on `main`: see "Deploying" in its README.
