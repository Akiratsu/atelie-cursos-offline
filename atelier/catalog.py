"""SQLite migrations for the local library."""

import sqlite3


def migrate(db):
    foreign_keys = db.execute("PRAGMA foreign_keys").fetchone()[0]
    db.execute("PRAGMA foreign_keys=OFF")
    try:
        migrate_catalog(db)
    finally:
        db.execute(f"PRAGMA foreign_keys={foreign_keys}")


def migrate_catalog(db):
    with db:
        db.execute("BEGIN IMMEDIATE")
        for statement in (
            "CREATE TABLE IF NOT EXISTS formations(id INTEGER PRIMARY KEY, title TEXT UNIQUE NOT NULL)",
            "CREATE TABLE IF NOT EXISTS portal_categories(id INTEGER PRIMARY KEY, slug TEXT UNIQUE NOT NULL, label TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, is_system INTEGER NOT NULL DEFAULT 0)",
            "CREATE TABLE IF NOT EXISTS trails(id INTEGER PRIMARY KEY, formation INTEGER NOT NULL REFERENCES formations, title TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0)",
            "CREATE TABLE IF NOT EXISTS formation_trails(formation_id INTEGER NOT NULL REFERENCES formations, trail_id INTEGER NOT NULL REFERENCES trails, position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(formation_id, trail_id))",
            "CREATE TABLE IF NOT EXISTS trail_sections(id INTEGER PRIMARY KEY, trail_id INTEGER NOT NULL REFERENCES trails, title TEXT NOT NULL, position INTEGER NOT NULL)",
            "CREATE TABLE IF NOT EXISTS trail_courses(trail_id INTEGER NOT NULL REFERENCES trails, course_id INTEGER NOT NULL REFERENCES courses, section_id INTEGER REFERENCES trail_sections, position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(trail_id, course_id))",
            "CREATE TABLE IF NOT EXISTS lesson_uploads(course INTEGER NOT NULL REFERENCES courses, token TEXT NOT NULL, lesson INTEGER NOT NULL REFERENCES lessons, PRIMARY KEY(course,token))",
            "CREATE TABLE IF NOT EXISTS modules(id INTEGER PRIMARY KEY, course INTEGER NOT NULL REFERENCES courses, title TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, UNIQUE(course,title))",
            "CREATE TABLE IF NOT EXISTS enrollments(user INTEGER REFERENCES users, course INTEGER REFERENCES courses, PRIMARY KEY(user,course))",
            "CREATE TABLE IF NOT EXISTS agenda(id INTEGER PRIMARY KEY, user INTEGER NOT NULL REFERENCES users, date TEXT NOT NULL, title TEXT NOT NULL)",
            "CREATE TABLE IF NOT EXISTS questions(id INTEGER PRIMARY KEY, user INTEGER NOT NULL REFERENCES users, lesson INTEGER NOT NULL REFERENCES lessons, body TEXT NOT NULL, resolved INTEGER NOT NULL DEFAULT 0)",
            "CREATE TABLE IF NOT EXISTS xp(user INTEGER REFERENCES users, lesson INTEGER REFERENCES lessons, activity TEXT, points INTEGER, PRIMARY KEY(user,lesson,activity))",
            "CREATE TABLE IF NOT EXISTS study_days(user INTEGER NOT NULL REFERENCES users, day TEXT NOT NULL, PRIMARY KEY(user,day))",
            "CREATE TABLE IF NOT EXISTS connections(id INTEGER PRIMARY KEY, user INTEGER NOT NULL REFERENCES users, name TEXT NOT NULL, digest TEXT UNIQUE NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP, last_used TEXT, revoked INTEGER DEFAULT 0)",
            "CREATE TABLE IF NOT EXISTS connection_courses(connection INTEGER REFERENCES connections, course INTEGER REFERENCES courses, PRIMARY KEY(connection,course))",
            "CREATE TABLE IF NOT EXISTS connection_reads(connection INTEGER REFERENCES connections, lesson INTEGER REFERENCES lessons, day TEXT, PRIMARY KEY(connection,lesson,day))",
            "CREATE TABLE IF NOT EXISTS media_jobs(id INTEGER PRIMARY KEY, lesson INTEGER REFERENCES lessons, kind TEXT NOT NULL, status TEXT NOT NULL, detail TEXT DEFAULT '')",
            "CREATE TABLE IF NOT EXISTS platform_resources(id INTEGER PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'link', title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', file_path TEXT NOT NULL DEFAULT '', file_name TEXT NOT NULL DEFAULT '', icon TEXT NOT NULL DEFAULT 'sparkles', show_in_menu INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL DEFAULT 0)",
            "CREATE TABLE IF NOT EXISTS platform_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '')",
        ):
            db.execute(statement)
        for table, columns in {
            "trails": {
                "cover": "TEXT NOT NULL DEFAULT ''",
                "description": "TEXT NOT NULL DEFAULT ''",
                "icon": "TEXT NOT NULL DEFAULT ''",
                "kind": "TEXT NOT NULL DEFAULT 'catalog'",
                "lock_progression": "INTEGER NOT NULL DEFAULT 1",
            },
            "users": {"active": "INTEGER NOT NULL DEFAULT 1", "auth_epoch": "INTEGER NOT NULL DEFAULT 0"},
            "modules": {
                "copilot": "TEXT NOT NULL DEFAULT ''",
                "copilot_subtitle": "TEXT NOT NULL DEFAULT ''",
                "copilot_video": "TEXT NOT NULL DEFAULT ''",
                "cover": "TEXT NOT NULL DEFAULT ''",
                "description": "TEXT NOT NULL DEFAULT ''",
                "topics_json": "TEXT NOT NULL DEFAULT '[]'",
            },
            "formations": {"cover": "TEXT NOT NULL DEFAULT ''", "mobile_cover": "TEXT NOT NULL DEFAULT ''",
                           "cover_alt": "TEXT NOT NULL DEFAULT ''", "description": "TEXT NOT NULL DEFAULT ''",
                           "category": "TEXT NOT NULL DEFAULT 'formacao'", "archived": "INTEGER NOT NULL DEFAULT 0"},
            "courses": {"trail_section_id": "INTEGER REFERENCES trail_sections", "trail_id": "INTEGER REFERENCES trails", "position": "INTEGER NOT NULL DEFAULT 0",
                        "cover": "TEXT NOT NULL DEFAULT ''", "cover_alt": "TEXT NOT NULL DEFAULT ''",
                        "horizontal_cover": "TEXT NOT NULL DEFAULT ''",
                        "cover_focus": "TEXT NOT NULL DEFAULT 'center'", "direct": "INTEGER NOT NULL DEFAULT 0",
                        "display_mode": "TEXT NOT NULL DEFAULT 'auto'",
                        "copilot_subtitle": "TEXT NOT NULL DEFAULT ''",
                        "copilot_video": "TEXT NOT NULL DEFAULT ''",
                        "level": "TEXT NOT NULL DEFAULT ''",
                        "badge": "TEXT NOT NULL DEFAULT ''"},
            "lessons": {"resource_links": "TEXT NOT NULL DEFAULT '[]'", "module_id": "INTEGER REFERENCES modules", "position": "INTEGER NOT NULL DEFAULT 0",
                        "duration": "REAL NOT NULL DEFAULT 0", "visual_text": "TEXT NOT NULL DEFAULT ''",
                        "description": "TEXT NOT NULL DEFAULT ''", "prompts_json": "TEXT NOT NULL DEFAULT '[]'",
                        "topic": "TEXT NOT NULL DEFAULT ''"},
        }.items():
            existing = {row[1] for row in db.execute(f"PRAGMA table_info({table})")}
            for name, declaration in columns.items():
                if name not in existing:
                    db.execute(f"ALTER TABLE {table} ADD COLUMN {name} {declaration}")
                    if name == "position":
                        db.execute(f"UPDATE {table} SET position=id")
        if any(index[3] == "u" for index in db.execute("PRAGMA index_list(trails)")):
            # Rebuild the parent table without renaming the target of existing foreign keys.
            db.execute("""CREATE TABLE trails_new(id INTEGER PRIMARY KEY, formation INTEGER NOT NULL
                       REFERENCES formations, title TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0,
                       cover TEXT NOT NULL DEFAULT '')""")
            db.execute("INSERT INTO trails_new SELECT id,formation,title,position,cover FROM trails")
            db.execute("DROP TABLE trails")
            db.execute("ALTER TABLE trails_new RENAME TO trails")
        db.execute("INSERT OR IGNORE INTO formations(title) VALUES('Minha biblioteca')")
        formation = db.execute("SELECT id FROM formations WHERE title='Minha biblioteca'").fetchone()[0]
        for slug, label, pos in (
            ("formacao", "Formações", 1),
            ("especializacao", "Especializações", 2),
        ):
            db.execute(
                "INSERT OR IGNORE INTO portal_categories(slug, label, position, is_system) VALUES(?, ?, ?, 1)",
                (slug, label, pos),
            )
        # Trilhas are linked content, not an independent portal category.
        db.execute("UPDATE formations SET category='formacao' WHERE category='trilha'")
        db.execute("DELETE FROM portal_categories WHERE slug='trilha'")
        db.execute(
            """INSERT OR IGNORE INTO formation_trails(formation_id, trail_id, position)
               SELECT formation, id, position FROM trails"""
        )
        db.execute(
            """INSERT OR IGNORE INTO trail_courses(trail_id, course_id, section_id, position)
               SELECT trail_id, id, trail_section_id, position FROM courses
               WHERE trail_id IN (SELECT id FROM trails WHERE kind='trilha')"""
        )
        # Existing installations granted all students access to the old catalog.
        db.execute("""INSERT OR IGNORE INTO enrollments SELECT u.id,c.id FROM users u CROSS JOIN courses c
                      WHERE u.role='aluno' AND c.trail_id IS NULL""")
        for course, label in db.execute("SELECT id,trail FROM courses WHERE trail_id IS NULL").fetchall():
            trail = named_group(db, "trails", "formation", formation, label or "Sem trilha")
            db.execute("UPDATE courses SET trail_id=? WHERE id=?", (trail, course))
        for lesson, course, label in db.execute("SELECT id,course,section FROM lessons WHERE module_id IS NULL ORDER BY id").fetchall():
            module = named_group(db, "modules", "course", course, label or "Aulas")
            db.execute("UPDATE lessons SET module_id=? WHERE id=?", (module, lesson))
        if db.execute("PRAGMA foreign_key_check").fetchone():
            raise sqlite3.IntegrityError("Referências inválidas no catálogo.")


def named_group(db, table, parent_column, parent, title):
    db.execute(f"""INSERT INTO {table}({parent_column},title,position)
                  SELECT ?,?,(SELECT COALESCE(MAX(position),0)+1 FROM {table} WHERE {parent_column}=?)
                  WHERE NOT EXISTS (SELECT 1 FROM {table} WHERE {parent_column}=? AND title=?)""",
               (parent, title, parent, parent, title))
    return db.execute(f"""SELECT id FROM {table} WHERE {parent_column}=? AND title=?
                         ORDER BY position,id LIMIT 1""", (parent, title)).fetchone()[0]


def append_group(db, table, parent_column, parent, title):
    cursor = db.execute(f"""INSERT INTO {table}({parent_column},title,position)
                            SELECT ?,?,COALESCE(MAX(position),0)+1 FROM {table}
                            WHERE {parent_column}=?""", (parent, title, parent))
    return cursor.lastrowid
