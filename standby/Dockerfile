# The filler: Postgres 17's own tools, and the repo's restore script as it is.
#   built from the repo root (standby/compose.yml does)
FROM postgres:17
RUN apt-get update -q && apt-get install -y -q --no-install-recommends ca-certificates curl jq python3 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /work && chown postgres:postgres /work
COPY tools/backup/restore-db.sh /app/restore-db.sh
COPY standby/fill.sh standby/after-restore.sql /app/
USER postgres
WORKDIR /work
ENTRYPOINT ["bash", "/app/fill.sh"]
CMD ["run"]
