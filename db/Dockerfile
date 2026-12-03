FROM postgres:16-alpine
COPY db/init-db.sh /docker-entrypoint-initdb.d/10-samcos-roles.sh
RUN chmod 0555 /docker-entrypoint-initdb.d/10-samcos-roles.sh
