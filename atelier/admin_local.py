"""Gerencie administradores diretamente no banco local do Ateliê."""
import argparse
import os
import secrets
import sqlite3
from contextlib import closing
from getpass import GetPassWarning, getpass
from pathlib import Path
from warnings import catch_warnings, simplefilter

from werkzeug.security import generate_password_hash


def new_password():
    with catch_warnings():
        simplefilter("error", GetPassWarning)
        password = getpass("Nova senha (pelo menos 8 caracteres): ").strip()
        confirmation = getpass("Repita a senha: ").strip()
    if len(password) < 8 or password != confirmation:
        raise ValueError("Use pelo menos oito caracteres e digite a mesma senha duas vezes.")
    return generate_password_hash(password)


def update_admin(db, action, name, digest):
    epoch = secrets.randbits(62)
    with db:
        if action == "3":
            db.execute("INSERT INTO users(name,password,role,auth_epoch) VALUES(?,?,'root',?)",
                       (name,digest,epoch))
            return
        user = db.execute("SELECT id FROM users WHERE name=? AND role='root'",(name,)).fetchone()
        if not user:
            raise ValueError("Administrador não encontrado.")
        db.execute("UPDATE users SET password=?,auth_epoch=? WHERE id=?",(digest,epoch,user[0]))
        db.execute("UPDATE connections SET revoked=1 WHERE user=?",(user[0],))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    default_data = Path(os.environ.get("ATELIER_DATA",Path(__file__).parent / "dados"))
    parser.add_argument("--dados", type=Path, default=default_data, help="Pasta de dados da instalação")
    args = parser.parse_args()
    path = (args.dados / "biblioteca.sqlite").resolve()
    if not path.is_file():
        print(f"Banco não encontrado em {path}. Se você usa uma cópia de teste, informe a pasta dela com --dados.")
        return 1

    try:
        with closing(sqlite3.connect(path.as_uri()+"?mode=rw",uri=True,timeout=15)) as db:
            print(f"Acervo selecionado: {path}")
            roots = [row[0] for row in db.execute("SELECT name FROM users WHERE role='root' ORDER BY name")]
            print("Administradores: " + (", ".join(roots) or "nenhum cadastrado"))
            print("\n1. Só listar\n2. Redefinir senha de um administrador\n3. Criar outro administrador\n0. Sair")
            action = input("Opção: ").strip()
            if action in {"0","1",""}:
                return 0
            if action not in {"2","3"}:
                raise ValueError("Opção inválida.")
            name = roots[0] if action == "2" and len(roots) == 1 else input("Nome do administrador: ").strip()
            if not name:
                raise ValueError("Informe um nome.")
            print(f"Conta selecionada: {name}")
            update_admin(db,action,name,new_password())
            print("Senha redefinida. Sessões e conexões de IA anteriores foram revogadas."
                  if action == "2" else "Administrador criado.")
    except (EOFError,KeyboardInterrupt,GetPassWarning):
        print("\nOperação cancelada. Use um terminal interativo para digitar a senha.")
        return 1
    except sqlite3.IntegrityError:
        print("Já existe uma conta com esse nome.")
        return 1
    except (sqlite3.Error,ValueError) as error:
        print(f"Não foi possível concluir: {error}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
