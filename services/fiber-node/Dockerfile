ARG FIBER_IMAGE=nervos/fiber:0.10.1
FROM ${FIBER_IMAGE}

# Install openssl only so entrypoint.sh can generate a fresh testnet key
# on first boot when FIBER_CKB_PRIVATE_KEY is not provided.
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*

COPY config.testnet.yml /etc/fiber/config.testnet.yml
COPY entrypoint.sh /usr/local/bin/fiber-entrypoint.sh
RUN chmod +x /usr/local/bin/fiber-entrypoint.sh

WORKDIR /fiber
ENV FIBER_HOME=/fiber

EXPOSE 8227 8228
VOLUME ["/fiber"]

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/fiber-entrypoint.sh"]
CMD ["fnn"]
