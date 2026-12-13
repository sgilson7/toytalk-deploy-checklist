#!/usr/bin/env python3
"""Fingerprint a ToyTalk database (and MinIO volume) so two states can be compared.

    fingerprint.py --context CTX --container botbuilder-postgres --db botbuilder_db \
        [--minio-volume VOL] -o out.json

For every table in `public`: its columns (name and type, in order), its row count,
and an md5 over the md5 of every row's text, sorted, so the physical order of rows
doesn't matter but any changed, added or removed row does. Then every sequence's
last value, the alembic version, the extensions, and with --minio-volume the SHA-256
of every file under the volume's buckets (MinIO's own .minio.sys is left out: it
rewrites usage files as it runs).

It only reads: psql runs in a read-only transaction. It talks to Docker through
--context, and refuses a context whose daemon isn't named the same (the rehearsal
VM's daemon is colima-rehearsal; the default VM's is colima).
"""
import argparse
import json
import subprocess
import sys

RO = "SET default_transaction_read_only = on; "


def docker(ctx, *args, stdin=None):
    r = subprocess.run(["docker", "--context", ctx, *args], input=stdin,
                       capture_output=True, text=True)
    if r.returncode:
        sys.exit(f"fingerprint: docker {' '.join(args[:3])} failed: {r.stderr.strip()[:300]}")
    return r.stdout


def check_daemon(ctx, allow):
    name = docker(ctx, "info", "--format", "{{.Name}}").strip()
    if name != ctx and name not in allow:
        sys.exit(f"fingerprint: context {ctx}'s daemon is {name!r}; refusing")


def sql(ctx, container, db, query):
    out = docker(ctx, "exec", "-i", container, "sh", "-c",
                 'PGPASSWORD="$POSTGRES_PASSWORD" exec "$@"', "pg", "psql", "-U", "botbuilder", "-d", db,
                 "-X", "-q", "-At", "-F", "\t", "-v", "ON_ERROR_STOP=1", stdin=RO + query)
    return [line.split("\t") for line in out.splitlines() if line]


def ident(name):
    return '"' + name.replace('"', '""') + '"'


def database(ctx, container, db):
    cols = sql(ctx, container, db, """
        SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod)
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
        ORDER BY c.relname, a.attnum;""")
    tables = {}
    for t, col, typ in cols:
        tables.setdefault(t, {"columns": []})["columns"].append(f"{col} {typ}")
    for t in sorted(tables):
        n, h = sql(ctx, container, db,
                   f"SELECT count(*), coalesce(md5(string_agg(h, '' ORDER BY h)), '') "
                   f"FROM (SELECT md5(x::text) AS h FROM public.{ident(t)} x) s;")[0]
        tables[t].update(rows=int(n), hash=h)
    seqs = {name: value for name, value in sql(ctx, container, db, """
        SELECT sequencename, coalesce(last_value::text, 'unused')
        FROM pg_sequences WHERE schemaname = 'public' ORDER BY 1;""")}
    alembic = [r[0] for r in sql(ctx, container, db, """
        SELECT version_num FROM alembic_version ORDER BY 1;""")] if "alembic_version" in tables else []
    exts = sorted(f"{a} {b}" for a, b in sql(ctx, container, db,
                                              "SELECT extname, extversion FROM pg_extension;"))
    return {"tables": tables, "sequences": seqs, "alembic": alembic, "extensions": exts}


def minio(ctx, volume):
    out = docker(ctx, "run", "--rm", "--network", "none", "-v", f"{volume}:/d:ro", "alpine:3",
                 "sh", "-c", "cd /d && find . -path ./.minio.sys -prune -o -type f -print0 "
                             "| xargs -0 -r sha256sum")
    files = {}
    for line in out.splitlines():
        h, path = line.split(None, 1)
        files[path.removeprefix("./")] = h
    return {"files": files, "count": len(files)}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--context", required=True)
    ap.add_argument("--container", default="botbuilder-postgres")
    ap.add_argument("--db", default="botbuilder_db")
    ap.add_argument("--minio-volume")
    ap.add_argument("--allow-daemon", action="append", default=[],
                    help="another daemon name to accept (the tool tests use this)")
    ap.add_argument("-o", "--out", required=True)
    a = ap.parse_args(argv)
    check_daemon(a.context, a.allow_daemon)
    fp = {"db": database(a.context, a.container, a.db)}
    if a.minio_volume:
        fp["minio"] = minio(a.context, a.minio_volume)
    with open(a.out, "w") as f:
        json.dump(fp, f, indent=1, sort_keys=True)
    t = fp["db"]["tables"]
    print(f"fingerprint: {len(t)} tables, {sum(v['rows'] for v in t.values())} rows, "
          f"{len(fp['db']['sequences'])} sequences, alembic {fp['db']['alembic']}"
          + (f", {fp['minio']['count']} MinIO files" if "minio" in fp else "") + f" -> {a.out}")


if __name__ == "__main__":
    main()
