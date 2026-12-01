"""Stand-alone backup: python backup.py [database file] [backup folder]
Makes a safe copy of the database (works while the app is running). Run it from the backend folder."""
import os, sys, sqlite3
from datetime import datetime

db = sys.argv[1] if len(sys.argv) > 1 else os.getenv("FITSENSE_DB_PATH") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "fitsense.db")
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(db)), "backups")
if not os.path.exists(db):
    sys.exit("Database not found: " + db)
os.makedirs(out, exist_ok=True)
dest = os.path.join(out, "fitsense-" + datetime.now().strftime("%Y%m%d-%H%M%S") + ".db")
src, dst = sqlite3.connect(db), sqlite3.connect(dest)
src.backup(dst); dst.close(); src.close()
print("Backup saved:", dest)
