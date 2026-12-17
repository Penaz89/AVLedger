FROM --platform=$BUILDPLATFORM golang:1.25-alpine3.21 AS builder

ARG TARGETOS=linux
ARG TARGETARCH

WORKDIR /app

# Download dependencies first for better layer caching
COPY go.mod go.sum ./
RUN go mod download

# Copy source code and embedded web assets
COPY . .

# Static reproducible pure-Go binary cross-compiled natively on the build host (CGO_ENABLED=0)
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build -trimpath -ldflags="-s -w" -o avledger .

# Minimal hardened runtime image
FROM alpine:3.21

RUN apk add --no-cache tzdata ca-certificates \
 && addgroup -g 10001 -S avledger \
 && adduser -u 10001 -S -G avledger -H -s /sbin/nologin avledger \
 && mkdir -p /app/data /app/data/backups /app/data/attachments \
 && chown -R 10001:10001 /app

WORKDIR /app

COPY --from=builder --chown=10001:10001 /app/avledger /app/avledger
RUN chmod 0555 /app/avledger

EXPOSE 8080

# Run strictly as unprivileged non-root user (compatible with read_only & cap_drop: ALL)
USER 10001:10001

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1

ENTRYPOINT ["./avledger"]
