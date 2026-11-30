FROM node:24-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --ignore-scripts
COPY web/ ./
RUN npm run build

FROM golang:1.27-alpine AS build
WORKDIR /src
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
COPY --from=web /web/dist ./internal/api/web-dist
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /donelog ./cmd/server

FROM scratch
COPY --from=build /donelog /donelog
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
ENV DONELOG_DB=/data/donelog.db ADDR=:8080 TZ=Africa/Cairo
VOLUME ["/data"]
EXPOSE 8080
ENTRYPOINT ["/donelog"]
