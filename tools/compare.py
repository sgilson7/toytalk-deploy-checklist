#!/usr/bin/env python3
"""Compare two fingerprints from fingerprint.py.

    compare.py BEFORE.json AFTER.json --exact      a restore: everything identical
    compare.py BEFORE.json AFTER.json --deploy     a deploy: no row lost or altered
                                                   in a table the migrations didn't reshape
    add --db-only or --minio-only to compare one half: a scratch restore of the dump
    has no MinIO files, and a MinIO copy has no database

--exact fails on any difference: a table, a column, a row count, a row hash, a
sequence, the alembic version, an extension, a MinIO file.

--deploy is what a migration is allowed to do. A table whose columns are unchanged
must keep every row exactly. A table whose columns changed must keep its row count
(a migration that reshapes rows mustn't drop any). New tables, new sequences, a
new alembic version and extension upgrades are reported, not failed. A table or
MinIO file that disappears fails. A sequence that goes backwards fails.

Exit 0 when the rule holds, 1 with every difference listed when it doesn't.
"""
import json
import sys


def load(path):
    with open(path) as f:
        return json.load(f)


def compare(a, b, mode, part=None):
    bad, notes = [], []
    if part == "minio":
        return compare_minio(a, b, mode, bad, notes)
    ta, tb = a["db"]["tables"], b["db"]["tables"]
    for t in sorted(set(ta) | set(tb)):
        if t not in tb:
            bad.append(f"table {t} is gone ({ta[t]['rows']} rows)")
            continue
        if t not in ta:
            (bad if mode == "exact" else notes).append(f"table {t} is new ({tb[t]['rows']} rows)")
            continue
        if t == "alembic_version" and mode != "exact":
            continue  # a deploy changes it on purpose, and the "alembic" note below reports how
        x, y = ta[t], tb[t]
        reshaped = x["columns"] != y["columns"]
        if reshaped:
            msg = f"table {t}: columns changed"
            (bad if mode == "exact" else notes).append(msg)
        if x["rows"] != y["rows"]:
            bad.append(f"table {t}: {x['rows']} rows before, {y['rows']} after")
        elif x["hash"] != y["hash"] and (mode == "exact" or not reshaped):
            bad.append(f"table {t}: same {x['rows']} rows, but their contents differ")
    sa, sb = a["db"]["sequences"], b["db"]["sequences"]
    for s in sorted(set(sa) | set(sb)):
        va, vb = sa.get(s), sb.get(s)
        if va == vb:
            continue
        if mode == "exact":
            bad.append(f"sequence {s}: {va} before, {vb} after")
        elif vb is None:
            bad.append(f"sequence {s} is gone")
        elif va is None or va == "unused":
            notes.append(f"sequence {s}: new or first used ({vb})")
        elif vb == "unused" or int(vb) < int(va):
            bad.append(f"sequence {s} went backwards: {va} -> {vb}")
        else:
            notes.append(f"sequence {s}: {va} -> {vb}")
    for key in ("alembic", "extensions"):
        if a["db"][key] != b["db"][key]:
            (bad if mode == "exact" else notes).append(f"{key}: {a['db'][key]} -> {b['db'][key]}")
    if part == "db":
        return bad, notes
    return compare_minio(a, b, mode, bad, notes)


def compare_minio(a, b, mode, bad, notes):
    if "minio" in a or "minio" in b:
        fa = a.get("minio", {}).get("files", {})
        fb = b.get("minio", {}).get("files", {})
        if "minio" not in b:
            bad.append("the second fingerprint has no MinIO files to compare")
        for p in sorted(set(fa) | set(fb)):
            if p not in fb:
                bad.append(f"MinIO file {p} is gone")
            elif p not in fa:
                (bad if mode == "exact" else notes).append(f"MinIO file {p} is new")
            elif fa[p] != fb[p]:
                bad.append(f"MinIO file {p} changed")
    return bad, notes


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    modes = [m for m in ("--exact", "--deploy") if m in argv]
    parts = [m[2:-5] for m in ("--db-only", "--minio-only") if m in argv]
    paths = [p for p in argv if not p.startswith("--")]
    if len(modes) != 1 or len(paths) != 2 or len(parts) > 1:
        sys.exit(__doc__)
    bad, notes = compare(load(paths[0]), load(paths[1]), modes[0][2:], parts[0] if parts else None)
    for n in notes:
        print("  note  " + n)
    for b in bad:
        print("  FAIL  " + b)
    t = load(paths[0]).get("db", {}).get("tables", {})
    rows = sum(v["rows"] for v in t.values())
    if bad:
        print(f"compare {modes[0]}: {len(bad)} difference(s)")
        return 1
    print(f"compare {modes[0]}: holds ({len(t)} tables, {rows} rows"
          + (f", {len(load(paths[0]).get('minio', {}).get('files', {}))} MinIO files" if "minio" in load(paths[0]) else "")
          + ")")
    return 0


if __name__ == "__main__":
    sys.exit(main())
