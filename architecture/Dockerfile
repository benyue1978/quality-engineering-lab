FROM node:24.21.0-trixie-slim

WORKDIR /app
RUN apt-get update \
    && apt-get install --yes --no-install-recommends ca-certificates curl openjdk-21-jre-headless \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global pnpm@10.34.9

COPY architecture/alloy-tool.json ./architecture/
ENV ALLOY_JAR=/opt/alloy/alloy.jar
RUN mkdir -p /opt/alloy \
    && curl --fail --silent --show-error --location --max-time 120 \
        "$(node -p 'require("./architecture/alloy-tool.json").url')" --output "$ALLOY_JAR" \
    && printf '%s  %s\n' "$(node -p 'require("./architecture/alloy-tool.json").sha256')" "$ALLOY_JAR" | sha256sum --check --strict

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY frontend/package.json frontend/
COPY backend/package.json backend/
COPY database/package.json database/
COPY testing/package.json testing/
RUN pnpm install --frozen-lockfile

COPY .github/workflows/ci.yml .github/workflows/
COPY scripts/ scripts/
COPY architecture/ architecture/
COPY frontend/ frontend/
COPY backend/ backend/
COPY database/ database/
COPY testing/ testing/
RUN mkdir -p artifacts/architecture && chown node:node artifacts/architecture
USER node
CMD ["pnpm", "test:architecture"]
