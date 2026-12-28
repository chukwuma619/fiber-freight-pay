# syntax=docker/dockerfile:1.7

ARG FIBER_GIT_URL=https://github.com/chukwuma619/fiber.git
ARG FIBER_GIT_REF=v0.11.0-rc3-jit.6

FROM rust:1.93.0-bookworm AS builder

ARG FIBER_GIT_URL
ARG FIBER_GIT_REF

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        build-essential \
        ca-certificates \
        clang \
        git \
        libclang-dev \
        libssl-dev \
        pkg-config \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /usr/src/fiber
ENV CARGO_TARGET_DIR=/usr/src/fiber/target

RUN git clone --depth 1 --branch "${FIBER_GIT_REF}" "${FIBER_GIT_URL}" /usr/src/fiber

RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/usr/local/cargo/git \
    cargo build --release --locked -p fiber-bin -p fnn-cli

FROM debian:bookworm-slim AS runtime

# Install openssl so entrypoint.sh can generate a fresh testnet key
# on first boot when FIBER_CKB_PRIVATE_KEY is not provided.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates \
        libssl3 \
        libstdc++6 \
        openssl \
        tini \
    && rm -rf /var/lib/apt/lists/*

COPY --from=builder /usr/src/fiber/target/release/fnn /usr/local/bin/fnn
COPY --from=builder /usr/src/fiber/target/release/fnn-cli /usr/local/bin/fnn-cli
COPY --from=builder /usr/src/fiber/config /usr/local/share/fiber/config

COPY config.testnet.yml /etc/fiber/config.testnet.yml
COPY entrypoint.sh /usr/local/bin/fiber-entrypoint.sh
RUN chmod +x /usr/local/bin/fiber-entrypoint.sh

WORKDIR /fiber
ENV FIBER_HOME=/fiber

EXPOSE 8227 8228
VOLUME ["/fiber"]

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/fiber-entrypoint.sh"]
CMD ["fnn"]
