"""Save a copy of the live FurFeel database and its uploaded files on this computer.

    python supabase/backup_live.py

It only reads from the live project. It asks for two secrets from the Supabase website
and never shows or stores them:
  database password   can be reset there if nobody knows it
  secret key          on the API keys page, starts with sb_secret_

A backup holds owners' private data. Never copy one into this repository: it is public.
"""

import getpass
import json
import os
import pathlib
import subprocess
import sys
import urllib.parse
import urllib.request
import zipfile
from datetime import datetime

PROJECT = "kkbumkjvltlrggfefnkp"
FILES_URL = f"https://{PROJECT}.supabase.co/storage/v1/object/"
DATABASE = ["-h", f"db.{PROJECT}.supabase.co", "-p", "5432", "-U", "postgres", "-d", "postgres", "-w"]
SCHEMAS = ["public", "auth", "storage", "supabase_migrations"]
POSTGRES = pathlib.Path(r"C:\Program Files\PostgreSQL\17\bin")
BACKUPS = pathlib.Path.home() / "FurFeel backups"  # not Documents: OneDrive would upload it


def ask(what):
    typed = getpass.getpass(f"{what} (stays hidden): ")
    value = "".join(filter(str.isprintable, typed)).strip()  # pasting can add invisible characters
    print(f"  {len(value)} characters received")
    return value


def main():
    env = os.environ | {
        "PGPASSWORD": ask("Database password"),
        "PGSSLMODE": "require",
        "PGCLIENTENCODING": "UTF8",
    }
    while subprocess.run([POSTGRES / "psql.exe", *DATABASE, "-c", r"\q"], env=env).returncode:
        print("That did not work. The reason is in the message above. After two wrong passwords\n"
              "in a row, Supabase blocks this computer from the database for 30 minutes.")
        env["PGPASSWORD"] = ask("Database password again, or Ctrl+C to stop")
    folder = BACKUPS / f"{datetime.now():%Y-%m-%d %H%M%S} unfinished"
    folder.mkdir(parents=True)

    print("Saving the database...")
    only = [arg for name in SCHEMAS for arg in ("-n", name)]
    dump = [POSTGRES / "pg_dump.exe", *DATABASE, *only, "-Fc", "-f", folder / "database.dump"]
    if subprocess.run(dump, env=env).returncode:
        sys.exit("The database was NOT saved. The reason is in the message above.")
    query = """select coalesce(json_agg(json_build_object(
        'path', bucket_id || '/' || name, 'size', (metadata->>'size')::bigint)), '[]') from storage.objects"""
    listing = subprocess.run([POSTGRES / "psql.exe", *DATABASE, "-XAtc", query],
                             env=env, check=True, capture_output=True, encoding="utf8")
    files = json.loads(listing.stdout)
    print("The database is saved.")

    key = ask(f"Secret key for the {len(files)} uploaded files, or press Enter to skip them")
    failed = []
    if key:
        headers = {"User-Agent": "backup-script", "apikey": key}
        if key.startswith("eyJ"):  # the older service_role key has to be sent this way too
            headers["Authorization"] = f"Bearer {key}"
        with zipfile.ZipFile(folder / "files.zip", "w") as archive:
            for number, file in enumerate(files, 1):
                print(f"\rSaving file {number} of {len(files)}...", end="", flush=True)
                url = FILES_URL + urllib.parse.quote(file["path"])
                try:
                    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=120) as reply:
                        data = reply.read()
                    if file["size"] not in (None, len(data)):
                        raise ValueError(f"got {len(data)} bytes instead of {file['size']}")
                    archive.writestr(file["path"], data)
                except Exception as error:  # one bad file must not cost us the others
                    failed.append(f"  {file['path']}: {error}")
        print()
    if failed:
        print(*failed, sep="\n")
        sys.exit(f"{len(failed)} of {len(files)} files were NOT saved. If it is most of them, check the secret key.")

    done = folder.with_name(folder.name.removesuffix(" unfinished") + ("" if key else " database only"))
    folder.rename(done)
    print(f"Done. The backup is in {done}")


if __name__ == "__main__":
    main()
