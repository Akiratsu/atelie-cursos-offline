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


def select_admin(roots):
    if not roots:
        raise ValueError("Nenhum administrador cadastrado. Use a opção 3 para criar.")
    for index,(name,active) in enumerate(roots,1):
        print(f"  {index}. {name} ({'ativo' if active else 'inativo'})")
    choice = input("Número da conta (Enter para cancelar): ").strip()
    if not choice:
        return None
    if not choice.isdecimal() or not 1 <= int(choice) <= len(roots):
        raise ValueError("Selecione um número da lista.")
    return roots[int(choice)-1][0]


def menu(db):
    while True:
        roots = db.execute("SELECT name,active FROM users WHERE role='root' ORDER BY name").fetchall()
        print("\n1. Listar administradores\n2. Redefinir senha\n3. Criar administrador\n4. Alterar nome de login\n0. Sair")
        action = input("Opção: ").strip()
        if action == "0":
            return
        try:
            if action == "1":
                for name,active in roots:
                    print(f"  {name} — {'ativo' if active else 'inativo'}")
                if not roots:
                    print("Nenhum administrador cadastrado.")
            elif action in {"2","4"}:
                name = select_admin(roots)
                if name is None:
                    continue
                if action == "2":
                    print(f"Conta selecionada: {name}")
                    update_admin(db,action,name,new_password())
                    print("Senha redefinida. Sessões e conexões de IA anteriores foram revogadas.")
                else:
                    replacement = input("Novo nome de login (Enter para cancelar): ").strip()
                    if not replacement:
                        continue
                    with db:
                        db.execute("UPDATE users SET name=? WHERE name=? AND role='root'",(replacement,name))
                    print(f"Nome de login atualizado para {replacement}.")
            elif action == "3":
                name = input("Nome do administrador (Enter para cancelar): ").strip()
                if not name:
                    continue
                update_admin(db,action,name,new_password())
                print("Administrador criado.")
            else:
                print("Opção inválida.")
        except sqlite3.IntegrityError:
            print("Já existe uma conta com esse nome.")
        except (sqlite3.Error,ValueError,GetPassWarning) as error:
            print(f"Não foi possível concluir: {error}")
        input("Pressione Enter para voltar ao menu.")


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
            menu(db)
    except (EOFError,KeyboardInterrupt,GetPassWarning):
        print("\nOperação cancelada. Use um terminal interativo para digitar a senha.")
        return 1
    except (sqlite3.Error,ValueError) as error:
        print(f"Não foi possível concluir: {error}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
