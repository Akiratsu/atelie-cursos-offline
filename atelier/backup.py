"""Portable archive of the SQLite catalog and referenced local files."""
import argparse
import os
import shutil
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path, PurePosixPath
from zipfile import ZIP_STORED, ZipFile

DEFAULT_DATA = Path(os.environ.get("ATELIER_DATA", Path(__file__).parent / "dados"))
COLUMNS = (("formations","cover"),("formations","mobile_cover"),("trails","cover"),("courses","cover"),
           ("courses","horizontal_cover"),("courses","copilot_video"),("modules","cover"),
           ("modules","copilot_video"),("lessons","video"),("resources","path"),("platform_resources","file_path"))


def backup(data, output):
    if output.exists():
        raise FileExistsError(output)
    with tempfile.TemporaryDirectory() as temporary:
        snapshot = Path(temporary) / "biblioteca.sqlite"
        with closing(sqlite3.connect((data / snapshot.name).resolve().as_uri()+"?mode=ro",uri=True)) as source:
            with closing(sqlite3.connect(snapshot)) as copied:
                source.backup(copied)
        try:
            with ZipFile(output,"x",compression=ZIP_STORED) as archive, closing(sqlite3.connect(snapshot)) as db:
                files = {}
                for table,column in COLUMNS:
                    if column not in {row[1] for row in db.execute(f"PRAGMA table_info({table})")}:
                        continue
                    for identifier, path in db.execute(f"SELECT id,{column} FROM {table} WHERE {column}<>''").fetchall():
                        original = Path(path).resolve()
                        if not original.is_file():
                            raise FileNotFoundError(original)
                        if original not in files:
                            name = f"arquivos/{len(files)+1:06d}{original.suffix}"
                            archive.write(original,name)
                            files[original] = name
                        db.execute(f"UPDATE {table} SET {column}=? WHERE id=?",(files[original],identifier))
                db.execute("DELETE FROM connection_reads")
                db.execute("DELETE FROM connection_courses")
                db.execute("DELETE FROM connections")
                if db.execute(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='platform_settings'"
                ).fetchone():
                    db.execute(
                        "DELETE FROM platform_settings WHERE key IN ("
                        "'image_api_key', 'openrouter_api_key', "
                        "'google_translate_api_key', 'openai_api_key', 'deepseek_api_key'"
                        ")"
                    )
                db.commit()
                archive.write(snapshot,snapshot.name)
        except BaseException:
            output.unlink(missing_ok=True)
            raise


def restore(archive_path, destination):
    if destination.exists():
        raise FileExistsError(destination)
    destination = destination.resolve()
    destination.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as temporary:
        staged = Path(temporary) / "acervo"
        staged.mkdir()
        with ZipFile(archive_path) as archive:
            names = archive.namelist()
            if names.count("biblioteca.sqlite") != 1 or len(set(names)) != len(names):
                raise ValueError("Arquivo de backup inválido.")
            for name in names:
                relative = PurePosixPath(name)
                if name != "biblioteca.sqlite" and (
                    len(relative.parts) != 2 or relative.parts[0] != "arquivos"
                    or relative.name in {".",".."} or "\\" in name or ":" in name
                ):
                    raise ValueError("Caminho inválido no backup.")
                target = staged.joinpath(*relative.parts)
                target.parent.mkdir(parents=True,exist_ok=True)
                with archive.open(name) as source, target.open("xb") as output:
                    shutil.copyfileobj(source,output)
        with closing(sqlite3.connect(staged / "biblioteca.sqlite")) as db, db:
            if db.execute("PRAGMA integrity_check").fetchone() != ("ok",):
                raise ValueError("Banco do backup inválido.")
            for table,column in COLUMNS:
                if column not in {row[1] for row in db.execute(f"PRAGMA table_info({table})")}:
                    continue
                for identifier,path in db.execute(f"SELECT id,{column} FROM {table} WHERE {column}<>''").fetchall():
                    if path not in names or not path.startswith("arquivos/"):
                        raise ValueError("O backup contém referências incompletas.")
                    db.execute(f"UPDATE {table} SET {column}=? WHERE id=?",(str(destination / path),identifier))
        staged.rename(destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command",required=True)
    export = commands.add_parser("exportar")
    export.add_argument("arquivo",type=Path)
    export.add_argument("--dados",type=Path,default=DEFAULT_DATA)
    load = commands.add_parser("restaurar")
    load.add_argument("arquivo",type=Path)
    load.add_argument("destino",type=Path)
    options = parser.parse_args()
    if options.command == "exportar":
        backup(options.dados,options.arquivo)
    else:
        restore(options.arquivo,options.destino)
