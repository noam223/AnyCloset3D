# Bake worker image. Not a visitor renderer: one Blender process per export.
# Build from the repo root:
#   docker build -f walkthrough/server/Dockerfile -t anycloset-bake .
#   docker run --rm -p 8790:8790 anycloset-bake
FROM ubuntu:24.04

RUN apt-get update && apt-get install -y --no-install-recommends \
        python3 python3-numpy python3-pip ca-certificates curl xz-utils \
        libegl1 libgl1 libglib2.0-0 libxrender1 libxi6 libxxf86vm1 libxfixes3 libsm6 \
    && pip3 install --break-system-packages zstandard \
    && rm -rf /var/lib/apt/lists/*

# Official blender.org downloads return 403 to some clients; the NLUUG mirror is the same tarball.
RUN curl -fL -o /tmp/blender.tar.xz \
        https://ftp.nluug.nl/pub/graphics/blender/release/Blender4.2/blender-4.2.16-linux-x64.tar.xz \
    && mkdir -p /opt/blender \
    && tar -xf /tmp/blender.tar.xz -C /opt/blender --strip-components=1 \
    && rm /tmp/blender.tar.xz

WORKDIR /opt/anycloset
COPY walkthrough /opt/anycloset/walkthrough

ENV BLENDER=/opt/blender/blender \
    WALK_ROOT=/opt/anycloset/walkthrough \
    WALK_JOBS=/var/walk-jobs \
    WALK_SPP=64 \
    WALK_RES=1024 \
    WALK_FLOOR_RES=2048 \
    PORT=8790

EXPOSE 8790
CMD ["python3", "/opt/anycloset/walkthrough/server/bake_server.py"]
