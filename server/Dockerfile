FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY ./ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /donelog ./cmd/server

FROM scratch
COPY --from=build /donelog /donelog
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
ENV DONELOG_DB=/data/donelog.db ADDR=:8080 TZ=Africa/Cairo
VOLUME ["/data"]
EXPOSE 8080
ENTRYPOINT ["/donelog"]
