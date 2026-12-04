"""SQLite migrations for the local library."""


def migrate(db):
    with db:
        db.execute("BEGIN IMMEDIATE")
        for statement in (
            "CREATE TABLE IF NOT EXISTS formations(id INTEGER PRIMARY KEY, title TEXT UNIQUE NOT NULL)",
            "CREATE TABLE IF NOT EXISTS trails(id INTEGER PRIMARY KEY, formation INTEGER NOT NULL REFERENCES formations, title TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, UNIQUE(formation,title))",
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
        ):
            db.execute(statement)
        for table, columns in {
            "trails": {"cover": "TEXT NOT NULL DEFAULT ''"},
            "users": {"active": "INTEGER NOT NULL DEFAULT 1", "auth_epoch": "INTEGER NOT NULL DEFAULT 0"},
            "modules": {"copilot": "TEXT NOT NULL DEFAULT ''"},
            "formations": {"cover": "TEXT NOT NULL DEFAULT ''", "mobile_cover": "TEXT NOT NULL DEFAULT ''",
                           "cover_alt": "TEXT NOT NULL DEFAULT ''"},
            "courses": {"trail_id": "INTEGER REFERENCES trails", "position": "INTEGER NOT NULL DEFAULT 0",
                        "cover": "TEXT NOT NULL DEFAULT ''", "cover_alt": "TEXT NOT NULL DEFAULT ''",
                        "horizontal_cover": "TEXT NOT NULL DEFAULT ''",
                        "cover_focus": "TEXT NOT NULL DEFAULT 'center'", "direct": "INTEGER NOT NULL DEFAULT 0"},
            "lessons": {"module_id": "INTEGER REFERENCES modules", "position": "INTEGER NOT NULL DEFAULT 0",
                        "duration": "REAL NOT NULL DEFAULT 0", "visual_text": "TEXT NOT NULL DEFAULT ''",
                        "description": "TEXT NOT NULL DEFAULT ''"},
        }.items():
            existing = {row[1] for row in db.execute(f"PRAGMA table_info({table})")}
            for name, declaration in columns.items():
                if name not in existing:
                    db.execute(f"ALTER TABLE {table} ADD COLUMN {name} {declaration}")
                    if name == "position":
                        db.execute(f"UPDATE {table} SET position=id")
        db.execute("INSERT OR IGNORE INTO formations(title) VALUES('Minha biblioteca')")
        formation = db.execute("SELECT id FROM formations WHERE title='Minha biblioteca'").fetchone()[0]
        # Existing installations granted all students access to the old catalog.
        db.execute("""INSERT OR IGNORE INTO enrollments SELECT u.id,c.id FROM users u CROSS JOIN courses c
                      WHERE u.role='aluno' AND c.trail_id IS NULL""")
        for course, label in db.execute("SELECT id,trail FROM courses WHERE trail_id IS NULL").fetchall():
            trail = named_group(db, "trails", "formation", formation, label or "Sem trilha")
            db.execute("UPDATE courses SET trail_id=? WHERE id=?", (trail, course))
        for lesson, course, label in db.execute("SELECT id,course,section FROM lessons WHERE module_id IS NULL ORDER BY id").fetchall():
            module = named_group(db, "modules", "course", course, label or "Aulas")
            db.execute("UPDATE lessons SET module_id=? WHERE id=?", (module, lesson))


def named_group(db, table, parent_column, parent, title):
    db.execute(f"""INSERT OR IGNORE INTO {table}({parent_column},title,position)
                  SELECT ?,?,COALESCE(MAX(position),0)+1 FROM {table} WHERE {parent_column}=?""",
               (parent, title, parent))
    return db.execute(f"SELECT id FROM {table} WHERE {parent_column}=? AND title=?", (parent, title)).fetchone()[0]
